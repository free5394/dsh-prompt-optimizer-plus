/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 宿主路由（规格 0003）：三条路由的注册、形状、上限、并发额度与 NDJSON 写出。
 *
 * 顺序固定：信任栅栏 → 方法 → 体积 / 形状 / 草稿校验 → 并发额度 → 先取首事件
 * （`E_NO_ROUTE` 属 HTTP 层结论，不能进流）→ 写 ready 与 subsequent 事件。
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Config } from '../../contracts/config'
import { ERROR_CODES, type ErrorCode } from '../../contracts/error-codes'
import type { OptimizeRequest, TemplateSummary } from '../../contracts/routes'
import { ROUTES } from '../../contracts/routes'
import type { Engine, EngineEvent } from './engine'
import { checkTrust, type ConnectionGate } from './trust'

export const BODY_LIMIT_BYTES = 262_144
export const MAX_IN_FLIGHT = 2
export const DRAFT_MAX_CHARS = 20_000

export interface RouteDeps {
  readonly engine: Engine
  readonly readConfig: () => Config
  readonly connection?: ConnectionGate | undefined
  readonly log?: (line: string) => void
  readonly now?: () => number
}

/** 一条路由的处理器：拥有完整响应生命周期。 */
export type RouteHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

export interface Routes {
  readonly optimize: RouteHandler
  readonly cancel: RouteHandler
  readonly templates: RouteHandler
}

function setNoStore(res: ServerResponse): void {
  res.setHeader('cache-control', 'no-store')
}

function sendNdjson(res: ServerResponse, status: number, event: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/x-ndjson; charset=utf-8')
  setNoStore(res)
  res.end(`${JSON.stringify(event)}\n`)
}

/** `ERROR_CODES.status` 多数是单值；`E_TRUST_REJECTED` 是 [401, 403]，由调用方给具体值。 */
function sendError(res: ServerResponse, code: ErrorCode, message: string, status?: number): void {
  const declared = ERROR_CODES[code].status
  const resolved = status ?? (typeof declared === 'number' ? declared : declared[0])
  sendNdjson(res, resolved, { type: 'error', code, message })
}

function methodNotAllowed(res: ServerResponse, allow: string): void {
  res.statusCode = 405
  res.setHeader('allow', allow)
  setNoStore(res)
  res.end()
}

/** 收集请求体；超限返回 null（已排空连接，未解析）。 */
async function readBoundedBody(req: IncomingMessage): Promise<Buffer | null> {
  const declared = req.headers['content-length']
  if (declared !== undefined && Number(declared) > BODY_LIMIT_BYTES) return null

  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buf.byteLength
    if (size > BODY_LIMIT_BYTES) {
      req.resume()
      return null
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks, size)
}

type ParsedBody =
  | { readonly ok: true; readonly request: OptimizeRequest }
  | { readonly ok: false; readonly code: ErrorCode; readonly message: string }

export function parseOptimizeBody(text: string): ParsedBody {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return { ok: false, code: 'E_BAD_REQUEST', message: '请求体不是合法 JSON' }
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, code: 'E_BAD_REQUEST', message: '请求体必须是对象' }
  }

  const record = body as Record<string, unknown>
  if ('provider' in record || 'model' in record) {
    return { ok: false, code: 'E_PROVIDER_OVERRIDE', message: '模型与 provider 由设置决定，不由请求覆盖' }
  }

  const draft = record['draft']
  if (typeof draft !== 'string') {
    return { ok: false, code: 'E_BAD_REQUEST', message: 'draft 必须是字符串' }
  }
  if (draft === '') {
    return { ok: false, code: 'E_DRAFT_EMPTY', message: '草稿为空' }
  }
  if ([...draft].length > DRAFT_MAX_CHARS) {
    return { ok: false, code: 'E_DRAFT_TOO_LONG', message: `草稿超过 ${DRAFT_MAX_CHARS} 个字符` }
  }

  const draftRev = record['draftRev']
  const includeContext = record['includeContext']
  const sessionId = record['sessionId']
  return {
    ok: true,
    request: {
      draft,
      draftRev: typeof draftRev === 'number' ? draftRev : 0,
      ...(typeof includeContext === 'boolean' ? { includeContext } : {}),
      ...(typeof sessionId === 'string' ? { sessionId } : {}),
    },
  }
}

interface InFlight {
  readonly sessionId: string
  readonly abort: AbortController
  cancelled: boolean
}

export function createRoutes(deps: RouteDeps): Routes {
  const log = deps.log ?? (() => {})
  const inFlight = new Set<InFlight>()

  function rejectByTrust(req: IncomingMessage, res: ServerResponse): boolean {
    const verdict = checkTrust({
      headers: req.headers,
      remoteAddress: req.socket.remoteAddress,
      connection: deps.connection,
    })
    if (verdict.ok) return false
    log(`信任栅栏拒绝：${verdict.layer}/${verdict.reason}`)
    sendError(res, 'E_TRUST_REJECTED', verdict.status === 401 ? '缺少会话凭据' : '来源不被信任', verdict.status)
    return true
  }

  async function handleOptimize(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (rejectByTrust(req, res)) return
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
    if (inFlight.size >= MAX_IN_FLIGHT) return sendError(res, 'E_CONCURRENCY', '已有请求在排队处理中')

    const raw = await readBoundedBody(req)
    if (raw === null) return sendError(res, 'E_BODY_TOO_LARGE', '请求体超过 256 KB')
    const parsed = parseOptimizeBody(raw.toString('utf8'))
    if (!parsed.ok) return sendError(res, parsed.code, parsed.message)

    const entry: InFlight = {
      sessionId: parsed.request.sessionId ?? '',
      abort: new AbortController(),
      cancelled: false,
    }
    inFlight.add(entry)

    const started = deps.now?.() ?? Date.now()
    let wroteFirst = false
    const write = (event: unknown): void => {
      // 断连后的写入会被 node 丢弃并抛 ERR_STREAM_WRITE_AFTER_END；此处吞掉，
      // 由 onClose 已经负责中止上游与释放额度。
      if (res.writableEnded || res.destroyed) return
      res.write(`${JSON.stringify(event)}\n`)
    }

    // 客户端断连：中止上游并释放额度，不再写事件（连接已不可写）
    const onClose = (): void => {
      if (!res.writableEnded) entry.abort.abort()
    }
    res.on('close', onClose)

    try {
      const iterator = deps.engine.optimizeStream(parsed.request, entry.abort.signal)[Symbol.asyncIterator]()
      const first = await iterator.next()
      if (first.done === true) {
        sendError(res, 'E_UPSTREAM_5XX', '引擎没有产出事件')
        return
      }

      const firstEvent = first.value as EngineEvent
      if (firstEvent.type === 'error' && firstEvent.code === 'E_NO_ROUTE') {
        sendError(res, firstEvent.code, firstEvent.message)
        log(`路由 ${ROUTES.optimize} 503 E_NO_ROUTE`)
        return
      }

      res.statusCode = 200
      res.setHeader('content-type', 'application/x-ndjson; charset=utf-8')
      setNoStore(res)
      res.setHeader('x-accel-buffering', 'no')
      wroteFirst = true
      write({ type: 'ready' })
      write(firstEvent)

      for (;;) {
        const next = await iterator.next()
        if (next.done === true) break
        write(next.value)
      }
    } finally {
      res.off('close', onClose)
      if (!res.writableEnded) res.end()
      inFlight.delete(entry)
      const elapsed = (deps.now?.() ?? Date.now()) - started
      log(`路由 ${ROUTES.optimize} ${wroteFirst ? 200 : 'pre-200'} ${elapsed}ms`)
    }
  }

  async function handleCancel(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (rejectByTrust(req, res)) return
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST')

    const raw = await readBoundedBody(req)
    if (raw === null) return sendError(res, 'E_BODY_TOO_LARGE', '请求体超过 256 KB')

    let sessionId = ''
    if (raw.byteLength > 0) {
      try {
        const body: unknown = JSON.parse(raw.toString('utf8'))
        if (typeof body === 'object' && body !== null) {
          const value = (body as Record<string, unknown>)['sessionId']
          if (typeof value === 'string') sessionId = value
        }
      } catch {
        // 取消请求允许空体与坏体：幂等语义优先，不因此报错
      }
    }

    for (const entry of inFlight) {
      if (sessionId !== '' && entry.sessionId !== sessionId) continue
      entry.cancelled = true
      entry.abort.abort()
    }

    res.statusCode = 204
    setNoStore(res)
    res.end()
  }

  async function handleTemplates(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (rejectByTrust(req, res)) return
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET')

    const templates: readonly TemplateSummary[] = deps.engine.listTemplates()
    res.statusCode = 200
    res.setHeader('content-type', 'application/json; charset=utf-8')
    setNoStore(res)
    res.end(JSON.stringify({ templates }))
  }

  return { optimize: handleOptimize, cancel: handleCancel, templates: handleTemplates }
}

/** 懒读路由载体：`webServer` 或 `httpServer`；两者皆缺则不注册、只告警一次。 */
export interface RouteCarrier {
  readonly register: (route: {
    kind: 'exact'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }) => () => void
}

export interface RegisterHost {
  readonly webServer?: RouteCarrier | undefined
  readonly httpServer?: RouteCarrier | undefined
  readonly effect?: (fn: () => () => void, label?: string) => void
  readonly warn?: (line: string) => void
}

/** 注册三条路由；返回解除函数数组。没有载体时返回空数组。 */
export function registerRoutes(host: RegisterHost, routes: Routes): (() => void)[] {
  const carrier = host.webServer ?? host.httpServer
  if (carrier === undefined) {
    host.warn?.('没有 webServer / httpServer，跳过路由注册（插件其余能力不受影响）')
    return []
  }

  const disposers = [
    carrier.register({ kind: 'exact', path: ROUTES.optimize, handler: routes.optimize }),
    carrier.register({ kind: 'exact', path: ROUTES.cancel, handler: routes.cancel }),
    carrier.register({ kind: 'exact', path: ROUTES.templates, handler: routes.templates }),
  ]
  return disposers
}