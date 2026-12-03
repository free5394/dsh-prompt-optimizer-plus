/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 路由规划：按「设置级独立模型对 → 宿主默认」生成候选。
 * 规格来源：specs/0002-engine-adaptor/spec.md §3.5、AC-0002-13..19。
 * 宿主读取面由调用方注入，本层不直接依赖 ctx.llm 或 ctx.agentDefaultModel。
 */

import type { ReasoningEffortSetting } from '../../../contracts/config'
import type { DegradedReason, RouteInfo, RouteSource } from '../../../contracts/ndjson-events'

/** 成对的模型标识；provider 与 model 必须同时非空。 */
export interface ModelPair {
  readonly provider: string
  readonly model: string
}

/**
 * 宿主模型目录的窄接口。
 * - defaultRoute 对应 ctx.agentDefaultModel.currentSelection()（适配层负责转换）。
 * - isAvailable / isTextModel / contextWindow 对应 ctx.llm 的模型解析结果。
 * - 方法必须同步；异步的 ctx.llm.resolveModelInfo 由适配层预取后缓存。
 */
export interface ModelCatalog {
  defaultRoute(): ModelPair | null
  isAvailable(provider: string, model: string): boolean
  /** 模型元数据缺少 inputModalities 时返回 true：能力未知视为可试（AC-0002-16）。 */
  isTextModel(provider: string, model: string): boolean
  /** 无法取得上下文窗口时返回 null。 */
  contextWindow(provider: string, model: string): number | null
  /** 按能力从低到高排序的推理档 id；不支持推理时返回空数组。 */
  reasoningEfforts(provider: string, model: string): readonly string[]
}

/** 当前会话模型选择的窄接口；不可读时返回 null。 */
export interface SessionModel {
  current(): ModelPair | null
  /** 会话推理档；未显式设置或不可读时返回 null。 */
  reasoningEffort(): string | null
}

/** 规划路由所需的设置快照。 */
export interface RouteSettings {
  readonly useCustomModel: boolean
  readonly provider: string
  readonly model: string
  readonly fallbackProvider: string
  readonly fallbackModel: string
}

/** planRoute 的输入。 */
export interface RouteInput {
  readonly settings: RouteSettings
  readonly catalog: ModelCatalog
  /**
   * 上游已明确拒绝 temperature 时为 true，规划结果只省略这一个参数。
   * P0 的 omittedParams 不承载其他字段（spec §3.5）。
   */
  readonly omitTemperature?: boolean
}

/** 路由候选。 */
export interface RouteCandidate {
  readonly provider: string
  readonly model: string
  readonly source: RouteSource
}

/** 路由计划。 */
export interface RoutePlan {
  readonly candidates: readonly RouteCandidate[]
  readonly degraded: boolean
  readonly degradedReason: DegradedReason | null
  readonly omittedParams: readonly string[]
}

type PairCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: DegradedReason }

function toPair(provider: string, model: string): ModelPair | null {
  const p = provider.trim()
  const m = model.trim()
  return p !== '' && m !== '' ? { provider: p, model: m } : null
}

function samePair(a: ModelPair, b: ModelPair): boolean {
  return a.provider === b.provider && a.model === b.model
}

function checkPair(catalog: ModelCatalog, pair: ModelPair): PairCheck {
  if (!catalog.isAvailable(pair.provider, pair.model)) {
    return { ok: false, reason: 'settings-model-unavailable' }
  }
  if (!catalog.isTextModel(pair.provider, pair.model)) {
    return { ok: false, reason: 'non-text-model' }
  }
  return { ok: true }
}

function candidateOf(pair: ModelPair, source: RouteSource): RouteCandidate {
  return { provider: pair.provider, model: pair.model, source }
}

/** 只在主候选确定后追加回退对；回退对不可用时静默忽略，不影响主候选。 */
function fallbackCandidate(
  catalog: ModelCatalog,
  settings: RouteSettings,
  primary: RouteCandidate | null,
): RouteCandidate | null {
  if (primary === null) return null
  const pair = toPair(settings.fallbackProvider, settings.fallbackModel)
  if (pair === null) return null
  if (samePair(primary, pair)) return null
  return checkPair(catalog, pair).ok ? candidateOf(pair, 'fallback') : null
}

/**
 * 生成候选顺序：设置级独立模型对（启用且可用）→ 宿主默认。
 * 设置级不可用或非文本时跳过并标记 degraded；两者都不可用时 candidates 为空，
 * 由调用方映射为 E_NO_ROUTE（AC-0002-15）。
 */
export function planRoute(input: RouteInput): RoutePlan {
  const { settings, catalog } = input
  const omittedParams = input.omitTemperature === true ? ['temperature'] : []
  let degraded = false
  let degradedReason: DegradedReason | null = null
  let primary: RouteCandidate | null = null

  if (settings.useCustomModel) {
    const pair = toPair(settings.provider, settings.model)
    if (pair !== null) {
      const check = checkPair(catalog, pair)
      if (check.ok) {
        primary = candidateOf(pair, 'settings')
      } else {
        degraded = true
        degradedReason = check.reason
      }
    } else if (settings.provider.trim() !== '' || settings.model.trim() !== '') {
      // 半对配置（只有一侧）视为不可用，继续尝试宿主默认。
      degraded = true
      degradedReason = 'settings-model-unavailable'
    }
  }

  if (primary === null) {
    const rawDefault = catalog.defaultRoute()
    const defaultPair = rawDefault === null ? null : toPair(rawDefault.provider, rawDefault.model)
    if (defaultPair !== null) {
      const check = checkPair(catalog, defaultPair)
      if (check.ok) {
        primary = candidateOf(defaultPair, 'default')
      } else if (!degraded) {
        degraded = true
        degradedReason = check.reason
      }
    }
    if (primary === null && !degraded) {
      degraded = true
      degradedReason = 'settings-model-unavailable'
    }
  }

  const candidates: RouteCandidate[] = primary === null ? [] : [primary]
  if (primary !== null) {
    const fallback = fallbackCandidate(catalog, settings, primary)
    if (fallback !== null) candidates.push(fallback)
  }

  return { candidates, degraded, degradedReason, omittedParams }
}

/** 把实际选中的候选映射为 meta.route；回退生效时必须标记 fallback-used（AC-0002-17）。 */
export function routeInfo(plan: RoutePlan, used: RouteCandidate): RouteInfo {
  const omitted = plan.omittedParams.length > 0 ? { omittedParams: plan.omittedParams } : {}
  if (used.source === 'fallback') {
    return {
      source: 'fallback',
      degraded: true,
      degradedReason: 'fallback-used',
      ...omitted,
    }
  }
  if (plan.degraded) {
    return {
      source: used.source,
      degraded: true,
      degradedReason: plan.degradedReason ?? 'settings-model-unavailable',
      ...omitted,
    }
  }
  return { source: used.source, ...omitted }
}

/** 本次尝试的结果类别；只有 empty（零正文）允许触发一次回退。 */
export type AttemptOutcome = 'text' | 'empty' | 'failed'

/**
 * 返回下一候选：仅当主路由零正文且计划里存在 fallback 候选时返回它。
 * text 表示已产出正文；failed 表示鉴权、限流、5xx、超时、tool-call 等非零正文失败，
 * 这些失败不触发回退（AC-0002-17）。
 */
export function nextFallback(
  plan: RoutePlan,
  used: RouteCandidate,
  outcome: AttemptOutcome,
): RouteCandidate | null {
  if (outcome !== 'empty') return null
  if (used.source === 'fallback') return null
  const index = plan.candidates.findIndex(
    (candidate) =>
      candidate.provider === used.provider &&
      candidate.model === used.model &&
      candidate.source === used.source,
  )
  if (index < 0) return null
  const next = plan.candidates[index + 1]
  return next !== undefined && next.source === 'fallback' ? next : null
}

/**
 * 计算请求的推理档：
 * - 'lowest'：取模型能力列表的最低档；列表为空时返回 null（不传）。
 * - 'session'：会话档可读且模型支持时使用；否则回落最低档（AC-0002-18）。
 */
export function resolveReasoningEffort(
  setting: ReasoningEffortSetting,
  catalog: ModelCatalog,
  session: SessionModel | null,
  provider: string,
  model: string,
): string | null {
  const efforts = catalog.reasoningEfforts(provider, model)
  if (setting === 'session' && session !== null) {
    const choice = session.reasoningEffort()
    const current = session.current()
    if (
      choice !== null &&
      efforts.includes(choice) &&
      current !== null &&
      samePair(current, { provider, model })
    ) {
      return choice
    }
  }
  return efforts[0] ?? null
}

const TOKEN_BUDGET_BASE = 4096
const TOKEN_BUDGET_CEILING = 32768

/**
 * 计算 maxTokens：autoMaxTokens 且窗口已知时按输入字符数估算，
 * 否则使用配置值（AC-0002-19）。
 */
export function computeMaxTokens(
  inputChars: number,
  contextWindow: number | null,
  autoMaxTokens: boolean,
  configuredMaxTokens: number,
): number {
  if (!autoMaxTokens || contextWindow === null) {
    return configuredMaxTokens
  }
  const estimate = TOKEN_BUDGET_BASE + Math.ceil(Math.max(inputChars, 0) / 2)
  const cap = Math.min(Math.floor(contextWindow * 0.5), TOKEN_BUDGET_CEILING)
  return Math.max(TOKEN_BUDGET_BASE, Math.min(estimate, cap))
}
