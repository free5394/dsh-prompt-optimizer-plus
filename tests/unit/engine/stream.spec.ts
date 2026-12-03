/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * AC-0002-20..22、24、26：调用参数、事件顺序、usage 映射、tool-call 拒绝、超时与取消。
 */

import { describe, expect, it, vi } from 'vitest'
import { invokeOptimization, type EngineEvent, type LlmCall, type LlmChunk } from '../../../src/host/engine/invoke'
import type { RequestMessage } from '../../../src/host/engine/assemble'

const messages: RequestMessage[] = [{ role: 'user', content: '优化我' }]

function route() {
  return { source: 'settings' as const }
}

function collect(events: AsyncIterable<EngineEvent>): Promise<EngineEvent[]> {
  return (async () => {
    const out: EngineEvent[] = []
    for await (const e of events) out.push(e)
    return out
  })()
}

async function* streamOf(chunks: LlmChunk[]): AsyncIterable<LlmChunk> {
  for (const c of chunks) yield c
}

async function* throwingStream(error: Error, after: LlmChunk[] = []): AsyncIterable<LlmChunk> {
  for (const c of after) yield c
  throw error
}

const base = {
  messages,
  route: route(),
  timeoutMs: 1_000,
  signal: new AbortController().signal,
}

describe('AC-0002-20 调用参数与空模型对', () => {
  it('把 provider/model/messages 与可选参数原样传给宿主', async () => {
    const calls: LlmCall[] = []
    const events = await collect(
      invokeOptimization(
        {
          stream: (call) => {
            calls.push(call)
            return streamOf([{ type: 'text-delta', text: '结果' }, { type: 'finish', reason: 'stop' }])
          },
        },
        {
          ...base,
          candidates: [{ provider: 'p', model: 'm', source: 'settings' }],
          temperature: 0.2,
          maxTokens: 8192,
          reasoningEffort: 'lowest',
        },
      ),
    )

    expect(calls[0]).toMatchObject({
      provider: 'p',
      model: 'm',
      messages,
      temperature: 0.2,
      maxTokens: 8192,
      reasoningEffort: 'lowest',
    })
    expect(events.at(-1)?.type).toBe('done')
  })

  it('温度未设置时不下发该字段（交给 provider 默认）', async () => {
    let seen: LlmCall | undefined
    await collect(
      invokeOptimization(
        {
          stream: (call) => {
            seen = call
            return streamOf([{ type: 'text-delta', text: 'x' }])
          },
        },
        { ...base, candidates: [{ provider: 'p', model: 'm', source: 'default' }] },
      ),
    )
    expect('temperature' in (seen ?? {})).toBe(false)
  })

  it('没有候选模型时不调用宿主，直接报无路由', async () => {
    const spy = vi.fn()
    const events = await collect(invokeOptimization({ stream: spy }, { ...base, candidates: [] }))
    expect(spy).not.toHaveBeenCalled()
    expect(events).toEqual([{ type: 'error', code: 'E_NO_ROUTE', message: expect.any(String) }])
  })
})

describe('AC-0002-21 事件顺序', () => {
  it('先 meta，再逐段 delta，最后 done；不攒包', async () => {
    const events = await collect(
      invokeOptimization(
        {
          stream: () =>
            streamOf([
              { type: 'text-delta', text: '# 角色' },
              { type: 'text-delta', text: '\n你是教练' },
              { type: 'finish', reason: 'stop' },
            ]),
        },
        { ...base, candidates: [{ provider: 'p', model: 'm', source: 'settings' }] },
      ),
    )

    expect(events.map((e) => e.type)).toEqual(['meta', 'delta', 'done'])
    expect(events[1]).toEqual({ type: 'delta', text: '# 角色\n你是教练' })
  })
})

describe('AC-0002-22 usage 与耗时', () => {
  it('usage 齐全时映射，elapsedMs 是整数', async () => {
    const events = await collect(
      invokeOptimization(
        {
          stream: () =>
            streamOf([
              { type: 'text-delta', text: '正文' },
              { type: 'usage', usage: { promptTokens: 12, completionTokens: 34 } },
            ]),
        },
        { ...base, candidates: [{ provider: 'p', model: 'm', source: 'settings' }] },
      ),
    )
    const done = events.at(-1)
    expect(done).toMatchObject({ type: 'done', usage: { promptTokens: 12, completionTokens: 34 } })
    expect(Number.isInteger((done as { elapsedMs: number }).elapsedMs)).toBe(true)
  })

  it('usage 缺失时 done 不带该字段', async () => {
    const events = await collect(
      invokeOptimization(
        { stream: () => streamOf([{ type: 'text-delta', text: '正文' }]) },
        { ...base, candidates: [{ provider: 'p', model: 'm', source: 'settings' }] },
      ),
    )
    expect(events.at(-1)).not.toHaveProperty('usage')
  })
})

describe('AC-0002-24 空产出与 tool-call', () => {
  it('模型只吐空白时最终归一化为空，报空产出', async () => {
    const events = await collect(
      invokeOptimization(
        { stream: () => streamOf([{ type: 'text-delta', text: '   \n' }]) },
        { ...base, candidates: [{ provider: 'p', model: 'm', source: 'settings' }] },
      ),
    )
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'E_EMPTY_OUTPUT' })
  })

  it('出现 tool-call 就不把任何增量当正文', async () => {
    const events = await collect(
      invokeOptimization(
        {
          stream: () =>
            streamOf([
              { type: 'text-delta', text: '半截' },
              { type: 'tool-call' },
              { type: 'finish', reason: 'tool_call' },
            ]),
        },
        { ...base, candidates: [{ provider: 'p', model: 'm', source: 'settings' }] },
      ),
    )
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'E_EMPTY_OUTPUT' })
  })
})

describe('AC-0002-26 超时、取消与回退', () => {
  it('调用方已取消时零调用并报取消', async () => {
    const controller = new AbortController()
    controller.abort()
    const spy = vi.fn()
    const events = await collect(
      invokeOptimization(
        { stream: spy },
        { ...base, signal: controller.signal, candidates: [{ provider: 'p', model: 'm', source: 'settings' }] },
      ),
    )
    expect(spy).not.toHaveBeenCalled()
    expect(events).toEqual([{ type: 'error', code: 'E_CANCELLED', message: expect.any(String) }])
  })

  it('超时映射 E_TIMEOUT', async () => {
    const events = await collect(
      invokeOptimization(
        {
          stream: () => throwingStream(Object.assign(new Error('超时'), { name: 'TimeoutError' })),
        },
        { ...base, timeoutMs: 5, candidates: [{ provider: 'p', model: 'm', source: 'settings' }] },
      ),
    )
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'E_TIMEOUT' })
  })

  it('主路由报错时不回退，直接把错误交给调用方', async () => {
    const seen: LlmCall[] = []
    const events = await collect(
      invokeOptimization(
        {
          stream: (call) => {
            seen.push(call)
            return throwingStream(new Error('boom'))
          },
        },
        {
          ...base,
          candidates: [
            { provider: 'primary', model: 'm1', source: 'settings' },
            { provider: 'backup', model: 'm2', source: 'fallback' },
          ],
        },
      ),
    )

    expect(seen.map((c) => c.provider)).toEqual(['primary'])
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'E_UPSTREAM_5XX' })
  })

  it('主路由零产出时才用回退对，并补一条 fallback 的 meta', async () => {
    const seen: LlmCall[] = []
    const events = await collect(
      invokeOptimization(
        {
          stream: (call) => {
            seen.push(call)
            if (call.provider === 'primary') return streamOf([{ type: 'text-delta', text: '   ' }])
            return streamOf([{ type: 'text-delta', text: '回退结果' }])
          },
        },
        {
          ...base,
          candidates: [
            { provider: 'primary', model: 'm1', source: 'settings' },
            { provider: 'backup', model: 'm2', source: 'fallback' },
          ],
        },
      ),
    )

    expect(seen.map((c) => c.provider)).toEqual(['primary', 'backup'])
    const fallbackMeta = events.find((e) => e.type === 'meta' && e.route.source === 'fallback')
    expect(fallbackMeta).toMatchObject({ route: { degraded: true, degradedReason: 'fallback-used' } })
    expect(events.filter((e) => e.type === 'meta')).toHaveLength(2)
    expect(events.at(-1)).toMatchObject({ type: 'done' })
  })

  it('没有回退对时不再重试，直接报错', async () => {
    const spy = vi.fn(() => throwingStream(new Error('boom')))
    const events = await collect(
      invokeOptimization({ stream: spy }, { ...base, candidates: [{ provider: 'p', model: 'm', source: 'settings' }] }),
    )
    expect(spy).toHaveBeenCalledTimes(1)
    expect(events.at(-1)).toMatchObject({ type: 'error' })
  })
})