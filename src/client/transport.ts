/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 网络与 NDJSON 消费（规格 0004 §3.5、AC-0004-55、AC-0004-56、AC-0004-59）。
 *
 * - 三条路由全部来自 `contracts/routes.ts`，测试会盯住这一点做零遥测断言；
 * - 请求体只由四个字段构造，provider / model 永不出现；
 * - 流按 `\n` 切行、空行丢弃、单行 JSON.parse 失败即本地失败（绝不把半截内容
 *   当正文），未知事件类型忽略以便协议向前兼容。
 */

import type { ServerEvent } from '../../contracts/ndjson-events'
import { ROUTES, type OptimizeRequest } from '../../contracts/routes'

/** 宿主 fetch 的最小结构面；真实 `Response` 与之结构兼容。 */
export interface ReadResult {
  done: boolean
  value?: Uint8Array
}

export interface ChunkReader {
  read(): Promise<ReadResult>
  cancel?(): Promise<void>
}

export interface StreamBody {
  getReader(): ChunkReader
}

export interface StreamResponse {
  readonly ok: boolean
  readonly status: number
  readonly body: StreamBody | null
}

export interface FetchInit {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
}

export type FetchLike = (input: string, init?: FetchInit) => Promise<StreamResponse>

/** 单行 JSON 解析失败。 */
export class StreamParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StreamParseError'
  }
}

/** HTTP 非 2xx；`status` 留给调用方分类。 */
export class HttpError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`optimize HTTP ${status}`)
    this.name = 'HttpError'
    this.status = status
  }
}

/** 只从四个允许字段构造请求体（AC-0004-55）。 */
export function buildOptimizeBody(input: {
  draft: string
  draftRev: number
  includeContext: boolean
  sessionId: string
}): OptimizeRequest {
  return {
    draft: input.draft,
    draftRev: input.draftRev,
    includeContext: input.includeContext,
    sessionId: input.sessionId,
  }
}

const EVENTS = new Set(['ready', 'meta', 'delta', 'done', 'error'])

function asServerEvent(value: unknown): ServerEvent | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const type = record['type']
  if (typeof type !== 'string' || !EVENTS.has(type)) return undefined
  if (type === 'delta' && typeof record['text'] !== 'string') {
    throw new StreamParseError('delta 事件缺少 text 字符串')
  }
  return record as unknown as ServerEvent
}

/**
 * 消费 NDJSON 响应。
 *
 * 逐块解码（`TextDecoder` streaming）以处理跨块半行；读到 EOF 时仍有非空残余
 * 视为解析失败（半截事件不吞）。`onEvent` 按行序同步调用，保证 delta 拼接顺序。
 */
export async function readNdjson(
  response: StreamResponse,
  onEvent: (event: ServerEvent) => void,
): Promise<void> {
  if (!response.ok) throw new HttpError(response.status)
  if (response.body === null) throw new StreamParseError('响应没有 body')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    if (chunk.value === undefined) continue
    buffer += decoder.decode(chunk.value, { stream: true })
    buffer = drainLines(buffer, onEvent)
  }
  buffer += decoder.decode()
  buffer = drainLines(buffer, onEvent)
  if (buffer.trim() !== '') {
    throw new StreamParseError('流结束时仍有未完成的一行')
  }
}

function drainLines(buffer: string, onEvent: (event: ServerEvent) => void): string {
  let rest = buffer
  for (;;) {
    const index = rest.indexOf('\n')
    if (index < 0) return rest
    const line = rest.slice(0, index).trim()
    rest = rest.slice(index + 1)
    if (line === '') continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      throw new StreamParseError('NDJSON 行不是合法 JSON')
    }
    const event = asServerEvent(parsed)
    if (event !== undefined) onEvent(event)
  }
}

/** POST /optimize；`signal` 用于取消。 */
export function requestOptimize(
  fetch: FetchLike,
  body: OptimizeRequest,
  signal: AbortSignal,
): Promise<StreamResponse> {
  return fetch(ROUTES.optimize, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
}

/** POST /cancel：幂等、不阻塞、不因失败抛错（规格 0004 §3.5）。 */
export async function requestCancel(fetch: FetchLike, sessionId: string): Promise<void> {
  try {
    await fetch(ROUTES.cancel, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    })
  } catch {
    // 取消是尽力而为：主路径靠 AbortController，回执失败不影响本地状态。
  }
}

/** GET /templates 探活；非 2xx 或网络错误都返回 false（AC-0004-10）。 */
export async function probeTemplates(fetch: FetchLike): Promise<boolean> {
  try {
    const response = await fetch(ROUTES.templates, { method: 'GET' })
    return response.ok
  } catch {
    return false
  }
}
