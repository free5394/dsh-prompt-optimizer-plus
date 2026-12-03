/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 调用编排：把一次优化拆成「首选路由 → 一次回退 → 归一化 → 事件」。
 * 规则来源：规格 0002 §2.5–2.7、AC-0002-20..22、24、26。
 *
 * 这里不 import dsh 的类型：宿主只在 `index.ts` 接线时把 `ctx.llm.stream` 适配成
 * `LlmStreamer`。好处是编排逻辑可用假流驱动，且天然满足「不碰 fs/http」的隐私约束。
 */

import type { DeltaEvent, DoneEvent, ErrorEvent, MetaEvent, RouteInfo, UsageInfo } from '../../../contracts/ndjson-events'
import { ERROR_CODES, type ErrorCode } from '../../../contracts/error-codes'
import type { RequestMessage } from './assemble'
import { mapFailure, type ErrorMapping, type UpstreamFailure } from './errors'
import { normalizeOutput } from './normalize'

export type EngineEvent = MetaEvent | DeltaEvent | DoneEvent | ErrorEvent

export interface LlmUsage {
  readonly promptTokens?: number
  readonly completionTokens?: number
}

/** 宿主适配层要产出的事件；适配器负责把 dsh 的 StreamChunk 折成这几类。 */
export type LlmChunk =
  | { readonly type: 'text-delta'; readonly text: string }
  | { readonly type: 'usage'; readonly usage: LlmUsage }
  | { readonly type: 'tool-call' }
  | { readonly type: 'finish'; readonly reason: string }

export interface LlmCall {
  readonly provider: string
  readonly model: string
  readonly messages: readonly RequestMessage[]
  readonly temperature?: number
  readonly maxTokens?: number
  readonly reasoningEffort?: string
  readonly signal: AbortSignal
}

export type LlmStreamer = (call: LlmCall) => AsyncIterable<LlmChunk>

export interface InvokeCandidate {
  readonly provider: string
  readonly model: string
  readonly source: 'settings' | 'default' | 'fallback'
}

export interface InvokeInput {
  readonly candidates: readonly InvokeCandidate[]
  readonly messages: readonly RequestMessage[]
  readonly route: RouteInfo
  readonly temperature?: number
  readonly maxTokens?: number
  readonly reasoningEffort?: string
  readonly timeoutMs: number
  readonly signal: AbortSignal
}

export interface InvokeDeps {
  readonly stream: LlmStreamer
}

interface AttemptResult {
  readonly text: string
  readonly usage?: UsageInfo
  readonly error?: ErrorMapping
  /** 有错误以外的「无正文」原因，供回退判定与最终文案使用。 */
  readonly empty?: 'blank' | 'tool-call'
}

/** 一次尝试的产出：正常结束、空产出、或映射后的错误。 */
export async function* invokeOptimization(
  deps: InvokeDeps,
  input: InvokeInput,
): AsyncIterable<EngineEvent> {
  const startedAt = Date.now()
  const [primary, ...rest] = input.candidates
  const fallback = rest[0]

  if (!primary) {
    yield errorEvent('E_NO_ROUTE', '没有可用的模型路由')
    return
  }

  if (input.signal.aborted) {
    yield errorEvent('E_CANCELLED', '请求在开始前已被取消')
    return
  }

  const first = input.candidates[0]!
  yield { type: 'meta', provider: first.provider, model: first.model, route: input.route }

  const attempt = await runAttempt(deps, input, primary)
  if (attempt.error) {
    yield errorEvent(attempt.error.code, attempt.error.message)
    return
  }
  if (attempt.text !== '') {
    yield { type: 'delta', text: attempt.text }
    yield { type: 'done', ...(attempt.usage ? { usage: attempt.usage } : {}), elapsedMs: elapsed(startedAt) }
    return
  }

  // 只有「零正文」才换回退模型，一次为限（AC-0002-17、PRD §6.6）；真错误直接报错，不再重试。
  if (!fallback) {
    yield emptyOutputEvent(attempt.empty)
    return
  }

  const retried = await runAttempt(deps, input, fallback)
  if (retried.error) {
    yield errorEvent(retried.error.code, retried.error.message)
    return
  }
  if (retried.text === '') {
    yield emptyOutputEvent(retried.empty)
    return
  }

  // 回退成功：补一条 meta 说明换过路由，再给正文。
  yield {
    type: 'meta',
    provider: fallback.provider,
    model: fallback.model,
    route: { ...input.route, source: 'fallback', degraded: true, degradedReason: 'fallback-used' },
  }
  yield { type: 'delta', text: retried.text }
  yield { type: 'done', ...(retried.usage ? { usage: retried.usage } : {}), elapsedMs: elapsed(startedAt) }
}

function emptyOutputEvent(empty: AttemptResult['empty']): ErrorEvent {
  return empty === 'tool-call'
    ? errorEvent('E_EMPTY_OUTPUT', '模型返回了工具调用，没有正文')
    : errorEvent('E_EMPTY_OUTPUT', '模型没有产出可用正文')
}

async function runAttempt(
  deps: InvokeDeps,
  input: InvokeInput,
  candidate: InvokeCandidate,
): Promise<AttemptResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), input.timeoutMs)
  const onAbort = (): void => controller.abort()
  input.signal.addEventListener('abort', onAbort, { once: true })

  let text = ''
  let usage: UsageInfo | undefined
  let toolCall = false

  try {
    const stream = deps.stream({
      provider: candidate.provider,
      model: candidate.model,
      messages: input.messages,
      ...(input.temperature === undefined ? {} : { temperature: input.temperature }),
      ...(input.maxTokens === undefined ? {} : { maxTokens: input.maxTokens }),
      ...(input.reasoningEffort === undefined ? {} : { reasoningEffort: input.reasoningEffort }),
      signal: controller.signal,
    })

    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') text += chunk.text
      else if (chunk.type === 'usage') usage = chunk.usage
      else if (chunk.type === 'tool-call') toolCall = true
      else if (chunk.type === 'finish' && chunk.reason === 'tool_call') toolCall = true
    }
  } catch (cause) {
    clearTimeout(timer)
    input.signal.removeEventListener('abort', onAbort)
    return { text, error: mapFailure(classifyFailure(cause, input.signal.aborted)) }
  }

  clearTimeout(timer)
  input.signal.removeEventListener('abort', onAbort)

  if (toolCall) return { text: '', empty: 'tool-call', ...(usage ? { usage } : {}) }

  const normalized = normalizeOutput(text)
  if (normalized.text === '') return { text: '', empty: 'blank', ...(usage ? { usage } : {}) }
  return { text: normalized.text, ...(usage ? { usage } : {}) }
}

function classifyFailure(cause: unknown, callerAborted: boolean): UpstreamFailure {
  if (callerAborted) return { kind: 'cancelled' }
  if (cause instanceof Error && (cause.name === 'AbortError' || cause.name === 'TimeoutError')) {
    return { kind: 'timeout' }
  }
  const status = statusOf(cause)
  if (status !== undefined) return { kind: 'llm', code: codeOf(cause), status }
  return { kind: 'network' }
}

function statusOf(cause: unknown): number | undefined {
  if (typeof cause !== 'object' || cause === null) return undefined
  const status = (cause as { status?: unknown }).status
  return typeof status === 'number' ? status : undefined
}

function codeOf(cause: unknown): string {
  if (typeof cause === 'object' && cause !== null) {
    const code = (cause as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return 'unknown'
}

function errorEvent(code: ErrorCode, message: string): ErrorEvent {
  // 消息文案由上游落库、不经过 locale；这里只保证有码有名，具体提示在客户端映射。
  if (!(code in ERROR_CODES)) throw new Error(`未登记的错误码：${code}`)
  return { type: 'error', code, message }
}

function elapsed(startedAt: number): number {
  return Math.round(Date.now() - startedAt)
}