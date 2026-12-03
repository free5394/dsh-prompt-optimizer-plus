/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 上游失败到 ErrorCode 的纯数据映射。
 * 规格来源：specs/0002-engine-adaptor/spec.md §3.7、AC-0002-25。
 * 本层不抛异常，也不产出调用方错误（E_BAD_REQUEST 等归 0003）。
 */

import type { ErrorCode } from '../../../contracts/error-codes'

/** 映射结果。retriable 仅表示瞬时失败类别；回退仍只认零正文（AC-0002-17）。 */
export interface ErrorMapping {
  readonly code: ErrorCode
  readonly retriable: boolean
  readonly message: string
}

/** 上游失败的结构化描述；adapter 负责把异常归一到这些类别。 */
export type UpstreamFailure =
  | { readonly kind: 'no-route' }
  | { readonly kind: 'template-invalid' }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'empty-output' }
  | { readonly kind: 'tool-call' }
  | { readonly kind: 'network' }
  | {
      readonly kind: 'llm'
      readonly code?: string
      readonly status?: number
    }

type Rule = Omit<ErrorMapping, 'message'>

const NO_ROUTE: Rule = { code: 'E_NO_ROUTE', retriable: false }
const TEMPLATE_INVALID: Rule = { code: 'E_TEMPLATE_INVALID', retriable: false }
const TIMEOUT: Rule = { code: 'E_TIMEOUT', retriable: true }
const CANCELLED: Rule = { code: 'E_CANCELLED', retriable: false }
const EMPTY_OUTPUT: Rule = { code: 'E_EMPTY_OUTPUT', retriable: true }
const TOOL_CALL: Rule = { code: 'E_EMPTY_OUTPUT', retriable: false }
const CONTEXT_TOO_LONG: Rule = { code: 'E_CONTEXT_TOO_LONG', retriable: false }
const AUTH: Rule = { code: 'E_PROVIDER_AUTH', retriable: false }
const RATE_LIMIT: Rule = { code: 'E_RATE_LIMIT', retriable: true }
const UPSTREAM_RETRIABLE: Rule = { code: 'E_UPSTREAM_5XX', retriable: true }
const UPSTREAM_UNKNOWN: Rule = { code: 'E_UPSTREAM_5XX', retriable: false }

/** 稳定的简体中文兜底文案；按界面语言的渲染归 0005（F9）。 */
const MESSAGES: Readonly<Record<ErrorCode, string>> = {
  E_BAD_REQUEST: '请求不合法。',
  E_DRAFT_EMPTY: '草稿不能为空。',
  E_DRAFT_TOO_LONG: '草稿超出长度上限。',
  E_BODY_TOO_LARGE: '请求体超出大小上限。',
  E_TRUST_REJECTED: '请求来源不受信任。',
  E_PROVIDER_OVERRIDE: '当前请求不允许覆盖模型提供方。',
  E_NO_ROUTE: '没有可用的模型路由。',
  E_CONTEXT_TOO_LONG: '上下文超出模型窗口。',
  E_TEMPLATE_INVALID: '模板无效。',
  E_PROVIDER_AUTH: '模型提供方认证失败。',
  E_RATE_LIMIT: '模型提供方限流，请稍后重试。',
  E_CONCURRENCY: '请求过于频繁，请稍后重试。',
  E_UPSTREAM_5XX: '模型服务暂时不可用。',
  E_TIMEOUT: '模型调用超时。',
  E_CANCELLED: '请求已取消。',
  E_EMPTY_OUTPUT: '模型没有返回有效内容。',
}

function ruleForStatus(status: number | null | undefined): Rule | null {
  if (status === null || status === undefined) return null
  if (status === 401 || status === 403) return AUTH
  if (status === 429) return RATE_LIMIT
  if (status >= 500 && status <= 599) return UPSTREAM_RETRIABLE
  return null
}

/** 解析 DSH 的 HTTP_<status> 失败码；非该形状返回 null。 */
function httpStatusOf(code: string | undefined): number | null {
  if (code === undefined) return null
  const match = /^HTTP_(\d{3})$/.exec(code)
  if (match === null) return null
  const status = Number(match[1])
  return Number.isInteger(status) ? status : null
}

/** 具体 LLM 失败码优先于状态码，避免 4xx 状态吞掉上下文/空产出信号。 */
function ruleForCode(code: string | undefined): Rule | null {
  if (code === undefined) return null
  if (code === 'CONTEXT_WINDOW_EXCEEDED') return CONTEXT_TOO_LONG
  if (code === 'EMPTY_RESPONSE') return EMPTY_OUTPUT
  if (code === 'AUTH') return AUTH
  if (code === 'RATE_LIMIT' || code === 'QUOTA') return RATE_LIMIT
  if (code === 'ABORTED') return CANCELLED
  if (code === 'TIMEOUT') return TIMEOUT
  if (code === 'SERVER' || code === 'TRANSPORT' || code === 'STREAM_CLOSED') {
    return UPSTREAM_RETRIABLE
  }
  if (code === 'MALFORMED_RESPONSE') return UPSTREAM_RETRIABLE
  return null
}

function resolveRule(failure: UpstreamFailure): Rule {
  switch (failure.kind) {
    case 'no-route':
      return NO_ROUTE
    case 'template-invalid':
      return TEMPLATE_INVALID
    case 'timeout':
      return TIMEOUT
    case 'cancelled':
      return CANCELLED
    case 'empty-output':
      return EMPTY_OUTPUT
    case 'tool-call':
      return TOOL_CALL
    case 'network':
      return UPSTREAM_RETRIABLE
    case 'llm': {
      const byCode = ruleForCode(failure.code)
      if (byCode !== null) return byCode
      const status = failure.status ?? httpStatusOf(failure.code)
      return ruleForStatus(status) ?? UPSTREAM_UNKNOWN
    }
  }
}

/** 把结构化上游失败映射为 {code, retriable, message}；未知失败归 E_UPSTREAM_5XX。 */
export function mapFailure(failure: UpstreamFailure): ErrorMapping {
  const rule = resolveRule(failure)
  return { code: rule.code, retriable: rule.retriable, message: MESSAGES[rule.code] }
}
