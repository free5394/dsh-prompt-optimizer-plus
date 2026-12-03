/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 三条路由的形状、上限、额度与取消（规格 0003 §3，AC-0003-04..13）。
 */

import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { CONFIG_DEFAULTS } from '../../contracts/config'
import type { Engine, EngineEvent } from '../../src/host/engine'
import type { TemplateSummary } from '../../contracts/routes'
import {
  BODY_LIMIT_BYTES,
  DRAFT_MAX_CHARS,
  MAX_IN_FLIGHT,
  createRoutes,
  parseOptimizeBody,
  type Routes,
} from '../../src/host/routes'

class FakeRes {
  statusCode = 200
  writableEnded = false
  destroyed = false
  chunks: string[] = []
  headers = new Map<string, string>()
  #listeners = new Map<string, (() => void)[]>()

  setHeader(name: string, value: number | string): this {
    this.headers.set(name.toLowerCase(), String(value))
    return this
  }

  getHeader(name: string): string | undefined {
    return this.headers.get(name.toLowerCase())
  }

  write(chunk: string): boolean {
    this.chunks.push(chunk)
    return true
  }

  end(chunk?: string): this {
    if (chunk !== undefined) this.chunks.push(chunk)
    this.writableEnded = true
    this.emit('finish')
    return this
  }

  on(event: string, fn: () => void): this {
    const list = this.#listeners.get(event) ?? []
    list.push(fn)
    this.#listeners.set(event, list)
    return this
  }

  off(event: string, fn: () => void): this {
    this.#listeners.set(event, (this.#listeners.get(event) ?? []).filter((f) => f !== fn))
    return this
  }

  emit(event: string): void {
    for (const fn of this.#listeners.get(event) ?? []) fn()
  }

  lines(): unknown[] {
    return this.chunks
      .join('')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as unknown)
  }
}

interface FakeReqOptions {
  method?: string
  body?: string
  headers?: Record<string, string>
  remoteAddress?: string
}

function makeReq(options: FakeReqOptions = {}): IncomingMessage {
  const stream = Readable.from(options.body ? [Buffer.from(options.body)] : [])
  return Object.assign(stream, {
    method: options.method ?? 'POST',
    url: '/prompt-optimizer-plus/optimize',
    headers: options.headers ?? {},
    socket: { remoteAddress: options.remoteAddress ?? '127.0.0.1' },
  }) as unknown as IncomingMessage
}

function makeRes(): FakeRes {
  return new FakeRes()
}

function asRes(res: FakeRes): ServerResponse {
  return res as unknown as ServerResponse
}

async function* scriptedEvents(events: EngineEvent[], signal?: AbortSignal): AsyncIterable<EngineEvent> {
  for (const event of events) {
    if (signal?.aborted === true) {
      yield { type: 'error', code: 'E_CANCELLED', message: '已取消' }
      return
    }
    yield event
  }
}

function makeEngine(events: EngineEvent[] | ((signal: AbortSignal) => EngineEvent[]) = []): {
  engine: Engine
  templatesCalled: () => number
} {
  let calls = 0
  return {
    engine: {
      listTemplates: () => {
        calls += 1
        const summary: TemplateSummary = {
          id: 'general-optimize',
          family: 'optimize',
          name: { zh: '通用优化', en: 'General' },
          default: true,
        }
        return [summary]
      },
      optimizeStream: (_req: unknown, signal: AbortSignal) =>
        scriptedEvents(typeof events === 'function' ? events(signal) : events, signal),
    },
    templatesCalled: () => calls,
  }
}

const okEvents: EngineEvent[] = [
  { type: 'meta', provider: 'p', model: 'm', route: { source: 'settings' } },
  { type: 'delta', text: '优化后' },
  { type: 'done', elapsedMs: 12 },
]

function makeRoutes(events?: EngineEvent[] | ((signal: AbortSignal) => EngineEvent[])): { routes: Routes; res: FakeRes } {
  const { engine } = makeEngine(events)
  const routes = createRoutes({
    engine,
    readConfig: () => ({ ...CONFIG_DEFAULTS }),
    connection: { requestRejection: () => undefined },
    now: () => 0,
  })
  return { routes, res: makeRes() }
}

function body(payload: unknown): string {
  return JSON.stringify(payload)
}

describe('AC-0003-04 optimize 的 NDJSON 序列', () => {
  it('ready 首帧 → meta → delta → done，媒体类型与缓存头正确', async () => {
    const { routes, res } = makeRoutes(okEvents)
    await routes.optimize(makeReq({ body: body({ draft: '帮我' }) }), asRes(res))

    expect(res.statusCode).toBe(200)
    expect(res.getHeader('content-type')).toBe('application/x-ndjson; charset=utf-8')
    expect(res.getHeader('cache-control')).toBe('no-store')
    expect(res.lines().map((line) => (line as { type: string }).type)).toEqual(['ready', 'meta', 'delta', 'done'])
  })

  it('每行一个 JSON、以换行结尾、不空行', async () => {
    const { routes, res } = makeRoutes(okEvents)
    await routes.optimize(makeReq({ body: body({ draft: 'x' }) }), asRes(res))
    expect(res.chunks.every((chunk) => chunk.endsWith('\n'))).toBe(true)
    expect(res.chunks.some((chunk) => chunk === '\n')).toBe(false)
  })
})

describe('AC-0003-05 首帧前的拒绝', () => {
  it('方法不对返回 405 与 Allow', async () => {
    const { routes, res } = makeRoutes(okEvents)
    await routes.optimize(makeReq({ method: 'GET' }), asRes(res))
    expect(res.statusCode).toBe(405)
    expect(res.getHeader('allow')).toBe('POST')
  })

  it('请求体超限返回 413，且不解析', async () => {
    const { routes, res } = makeRoutes(okEvents)
    await routes.optimize(
      makeReq({ body: body({ draft: 'x' }), headers: { 'content-length': String(BODY_LIMIT_BYTES + 1) } }),
      asRes(res),
    )
    expect(res.statusCode).toBe(413)
    expect(res.lines()).toEqual([{ type: 'error', code: 'E_BODY_TOO_LARGE', message: expect.any(String) }])
  })

  it('非法 JSON 返回 400 E_BAD_REQUEST', async () => {
    const { routes, res } = makeRoutes(okEvents)
    await routes.optimize(makeReq({ body: '{oops' }), asRes(res))
    expect(res.statusCode).toBe(400)
    expect(res.lines()[0]).toMatchObject({ code: 'E_BAD_REQUEST' })
  })

  it('请求带 provider/model 键返回 403 E_PROVIDER_OVERRIDE', async () => {
    const { routes, res } = makeRoutes(okEvents)
    await routes.optimize(makeReq({ body: body({ draft: 'x', model: 'gpt' }) }), asRes(res))
    expect(res.statusCode).toBe(403)
    expect(res.lines()[0]).toMatchObject({ code: 'E_PROVIDER_OVERRIDE' })
  })

  it('空草稿 400、超长 413', async () => {
    const empty = makeRoutes(okEvents)
    await empty.routes.optimize(makeReq({ body: body({ draft: '' }) }), asRes(empty.res))
    expect(empty.res.lines()[0]).toMatchObject({ code: 'E_DRAFT_EMPTY' })

    const tooLong = makeRoutes(okEvents)
    const draft = '汉'.repeat(DRAFT_MAX_CHARS + 1)
    await tooLong.routes.optimize(makeReq({ body: body({ draft }) }), asRes(tooLong.res))
    expect(tooLong.res.statusCode).toBe(413)
    expect(tooLong.res.lines()[0]).toMatchObject({ code: 'E_DRAFT_TOO_LONG' })
  })

  it('无可用路由时是 503 单行，且不写 ready', async () => {
    const { routes, res } = makeRoutes([{ type: 'error', code: 'E_NO_ROUTE', message: '没有可用模型' }])
    await routes.optimize(makeReq({ body: body({ draft: 'x' }) }), asRes(res))
    expect(res.statusCode).toBe(503)
    expect(res.lines()).toEqual([{ type: 'error', code: 'E_NO_ROUTE', message: '没有可用模型' }])
  })

  it('信任栅栏拒绝时 401 单行', async () => {
    const { engine } = makeEngine(okEvents)
    const routes = createRoutes({
      engine,
      readConfig: () => ({ ...CONFIG_DEFAULTS }),
      connection: { requestRejection: () => 401 },
    })
    const res = makeRes()
    await routes.optimize(makeReq({ body: body({ draft: 'x' }) }), asRes(res))
    expect(res.statusCode).toBe(401)
    expect(res.lines()[0]).toMatchObject({ code: 'E_TRUST_REJECTED' })
  })
})

describe('AC-0003-06 并发额度', () => {
  it(`第 ${MAX_IN_FLIGHT + 1} 个请求直接 429，不排队`, async () => {
    let started = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    const { engine } = makeEngine([])
    const routes = createRoutes({
      engine: {
        ...engine,
        optimizeStream: async function* (): AsyncIterable<EngineEvent> {
          started += 1
          await gate
          yield { type: 'meta', provider: 'p', model: 'm', route: { source: 'settings' } }
          yield { type: 'done', elapsedMs: 1 }
        },
      },
      readConfig: () => ({ ...CONFIG_DEFAULTS }),
      connection: { requestRejection: () => undefined },
      now: () => 0,
    })

    const first = routes.optimize(makeReq({ body: body({ draft: 'a' }) }), asRes(makeRes()))
    const second = routes.optimize(makeReq({ body: body({ draft: 'b' }) }), asRes(makeRes()))
    await vi.waitFor(() => {
      expect(started).toBe(MAX_IN_FLIGHT)
    })

    const third = makeRes()
    await routes.optimize(makeReq({ body: body({ draft: 'c' }) }), asRes(third))
    expect(third.statusCode).toBe(429)
    expect(third.lines()[0]).toMatchObject({ code: 'E_CONCURRENCY' })

    release?.()
    await Promise.all([first, second])
  })
})

describe('AC-0003-07 取消与模板', () => {
  it('cancel 命中在飞请求后写 E_CANCELLED 并 204', async () => {
    let signalSeen: AbortSignal | undefined
    const { engine } = makeEngine((signal) => {
      signalSeen = signal
      return []
    })
    const routes = createRoutes({
      engine: {
        ...engine,
        optimizeStream: (_req, signal) =>
          (async function* (): AsyncIterable<EngineEvent> {
            signalSeen = signal
            await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
            yield { type: 'error', code: 'E_CANCELLED', message: '已取消' }
          })(),
      },
      readConfig: () => ({ ...CONFIG_DEFAULTS }),
      connection: { requestRejection: () => undefined },
      now: () => 0,
    })

    const optimizeRes = makeRes()
    const optimizePromise = routes.optimize(
      makeReq({ body: body({ draft: 'x', sessionId: 's1' }) }),
      asRes(optimizeRes),
    )
    await Promise.resolve()

    const cancelRes = makeRes()
    await routes.cancel(makeReq({ body: body({ sessionId: 's1' }) }), asRes(cancelRes))
    expect(cancelRes.statusCode).toBe(204)
    expect(signalSeen?.aborted).toBe(true)

    await optimizePromise
    expect(optimizeRes.lines().at(-1)).toMatchObject({ type: 'error', code: 'E_CANCELLED' })
  })

  it('未命中也返回 204（不暴露是否存在），幂等', async () => {
    const { routes } = makeRoutes(okEvents)
    for (const sessionId of ['nope', 'nope']) {
      const res = makeRes()
      await routes.cancel(makeReq({ body: body({ sessionId }) }), asRes(res))
      expect(res.statusCode).toBe(204)
    }
  })

  it('templates 返回 JSON 列表并带 no-store', async () => {
    const { routes, res } = makeRoutes(okEvents)
    await routes.templates(makeReq({ method: 'GET' }), asRes(res))
    expect(res.statusCode).toBe(200)
    expect(res.getHeader('content-type')).toBe('application/json; charset=utf-8')
    expect(JSON.parse(res.chunks.join(''))).toMatchObject({ templates: [{ id: 'general-optimize' }] })
  })
})

describe('请求体解析', () => {
  it('provider/model 之外的字段原样透传，未知字段忽略', () => {
    const parsed = parseOptimizeBody(JSON.stringify({ draft: 'x', draftRev: 3, sessionId: 's', extra: 1 }))
    expect(parsed).toMatchObject({ ok: true, request: { draft: 'x', draftRev: 3, sessionId: 's' } })
    expect(parsed).not.toHaveProperty('request.extra')
  })

  it('draftRev 缺省为 0，数组体视为坏请求', () => {
    expect(parseOptimizeBody(JSON.stringify({ draft: 'x' }))).toMatchObject({ ok: true, request: { draftRev: 0 } })
    expect(parseOptimizeBody('[]')).toMatchObject({ ok: false, code: 'E_BAD_REQUEST' })
  })
})