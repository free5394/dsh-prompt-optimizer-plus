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
  readonly error?: { code: ErrorCode; message: string }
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

  const attempt = await runAttempt(deps, input, primary, (text) => text)
  if (!attempt.error && attempt.text !== '') {
    yield { type: 'done', ...(attempt.usage ? { usage: attempt.usage } : {}), elapsedMs: elapsed(startedAt) }
    return
  }

  // 主路由失败或零产出：用回退模型对再试一次，一次为限（PRD §6.6）。
  if (!fallback) {
    yield attempt.error ? errorEvent(attempt.error.code, attempt.error.message) : errorEvent('E_EMPTY_OUTPUT', '模型没有产出可用正文')
    return
  }

  const retried = await runAttempt(deps, input, fallback, (text) => text)
  if (retried.error || retried.text === '') {
    yield retried.error
      ? errorEvent(retried.error.code, retried.error.message)
      : errorEvent('E_EMPTY_OUTPUT', '回退模型也没有产出可用正文')
    return
  }

  // 回退成功：补一条 meta 说明换过路由，再给正文。
  yield {
    type: 'meta',
    provider: fallback.provider,
    model: fallback.model,
    route: { ...input.route, source: 'fallback', degraded: true, degradedReason: 'fallback-used' },
  }
  const normalized = normalizeOutput(retried.text)
  yield { type: 'delta', text: normalized.text }
  yield { type: 'done', ...(retried.usage ? { usage: retried.usage } : {}), elapsedMs: elapsed(startedAt) }
}

async function runAttempt(
  deps: InvokeDeps,
  input: InvokeInput,
  candidate: InvokeCandidate,
  pass: (text: string) => string,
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
      if (chunk.type === 'text-delta') text += pass(chunk.text)
      else if (chunk.type === 'usage') usage = chunk.usage
      else if (chunk.type === 'tool-call') toolCall = true
      else if (chunk.type === 'finish' && chunk.reason === 'tool_call') toolCall = true
    }
  } catch (cause) {
    clearTimeout(timer)
    input.signal.removeEventListener('abort', onAbort)
    return { text, error: classifyFailure(cause, input.signal.aborted) }
  }

  clearTimeout(timer)
  input.signal.removeEventListener('abort', onAbort)

  if (toolCall) return { text: '', error: { code: 'E_EMPTY_OUTPUT', message: '模型返回了工具调用，没有正文' } }

  const normalized = normalizeOutput(text)
  if (normalized.text === '') return { text: '' }
  return { text: normalized.text, ...(usage ? { usage } : {}) }
}

function classifyFailure(cause: unknown, callerAborted: boolean): { code: ErrorCode; message: string } {
  if (callerAborted) return { code: 'E_CANCELLED', message: '请求已取消' }
  if (cause instanceof Error) {
    if (cause.name === 'AbortError' || cause.name === 'TimeoutError') {
      return { code: 'E_TIMEOUT', message: '模型调用超时' }
    }
    return { code: 'E_UPSTREAM_5XX', message: cause.message }
  }
  return { code: 'E_UPSTREAM_5XX', message: '模型调用失败' }
}

function errorEvent(code: ErrorCode, message: string): ErrorEvent {
  // 消息文案由上游落库、不经过 locale；这里只保证有码有名，具体提示在客户端映射。
  if (!(code in ERROR_CODES)) throw new Error(`未登记的错误码：${code}`)
  return { type: 'error', code, message }
}

function elapsed(startedAt: number): number {
  return Math.round(Date.now() - startedAt)
}