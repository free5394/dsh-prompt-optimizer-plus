/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * NDJSON 事件流契约（PRD §8.1）。一行一个 JSON 对象，type 是唯一判别字段。
 * 契约源约束：零运行时依赖。
 *
 * 五类事件：
 * - ready：连接已建立、尚未产出内容（首帧哨兵，客户端据此切到 streaming）
 * - meta：路由结论（provider / model / 模型路由降级与省略参数 / 模板回落）
 * - delta：增量正文，可 0..N 次
 * - done：正常结束，携带 usage 与耗时
 * - error：任何失败路径都以 error 收尾，不呈现为截断的假成功
 */

export interface ReadyEvent {
  type: 'ready'
}

export type RouteSource = 'settings' | 'default' | 'fallback'

/** 降级原因：只这三种，界面据此提示「已改用 X」，不接受自由文本。 */
export type DegradedReason = 'settings-model-unavailable' | 'non-text-model' | 'fallback-used'

type RouteBase = {
  source: RouteSource
  /** 因模型不支持而未下发的参数名，例如 temperature。 */
  omittedParams?: readonly string[]
}

/**
 * 模型路由结论。降级与否用联合类型表达：写了 `degraded: true` 就必须给原因，
 * 没写降级就不能塞原因 —— 避免「标了降级却说不清为什么」这种半截状态。
 * 与「模板回落」（templateFallback）是两件事，按 GLOSSARY 的用词分开记录。
 */
export type RouteInfo =
  | (RouteBase & { degraded?: false; degradedReason?: never })
  | (RouteBase & { degraded: true; degradedReason: DegradedReason })

export interface MetaEvent {
  type: 'meta'
  provider: string
  model: string
  route: RouteInfo
  /** 模板回落：设置的模板 id 失效，落到了该 mode 的默认模板。与模型路由降级无关。 */
  templateFallback?: boolean
}

export interface DeltaEvent {
  type: 'delta'
  text: string
}

/** 字段缺失表示 provider 未报告，客户端显示「未提供」，不补 0。 */
export interface UsageInfo {
  promptTokens?: number
  completionTokens?: number
}

export interface DoneEvent {
  type: 'done'
  usage?: UsageInfo
  elapsedMs: number
}

export interface ErrorEvent {
  type: 'error'
  code: string
  message: string
}

export type ServerEvent = ReadyEvent | MetaEvent | DeltaEvent | DoneEvent | ErrorEvent

/** 事件类型名联合，供契约测试与宿主侧穷尽检查使用。 */
export type ServerEventType = ServerEvent['type']

/**
 * 每类事件除 type 之外携带的字段名。docs/dev/contracts.md 由本表生成，
 * 契约测试断言键集合等于 `ServerEventType`，避免文档与类型各说各话。
 */
export const EVENT_FIELDS = {
  ready: [],
  meta: ['provider', 'model', 'route', 'templateFallback'],
  delta: ['text'],
  done: ['usage', 'elapsedMs'],
  error: ['code', 'message'],
} as const satisfies Record<ServerEventType, readonly string[]>
