/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 错误码与 HTTP 状态的唯一源（PRD §10 错误码表）。契约源约束：零运行时依赖，
 * 不 import 任何模块。这里只有码与状态，**没有文案**：面向用户的文案由界面层
 * 按 code 查 `locale/*.json`（规格 0005），契约层不重复定义，也就不会出现两份不一致的措辞。
 *
 * M1 起 docs/dev/contracts.md 由本文件生成，PRD 的表格改为指针（D9b）。
 */

export interface ErrorSpec {
  /** 对外 HTTP 状态；凡上游差异导致的映射，全部静态化在这里。 */
  readonly status: number | readonly number[]
}

export const ERROR_CODES = {
  /** 请求体缺字段或不是合法 JSON；与「草稿为空」分开，便于定位是协议问题还是内容问题。 */
  E_BAD_REQUEST: { status: 400 },
  E_DRAFT_EMPTY: { status: 400 },
  E_DRAFT_TOO_LONG: { status: 413 },
  E_BODY_TOO_LARGE: { status: 413 },
  /** 信任栅栏拒绝：缺凭据 401，来源不匹配 403。 */
  E_TRUST_REJECTED: { status: [401, 403] },
  /** 客户端在请求体里指定 provider/model：P0 只认设置，越权即拒绝，不消耗模型调用。 */
  E_PROVIDER_OVERRIDE: { status: 403 },
  E_NO_ROUTE: { status: 503 },
  E_CONTEXT_TOO_LONG: { status: 413 },
  E_TEMPLATE_INVALID: { status: 500 },
  /** 上游 401/403 统一映射为 502：对客户端而言是上游不可用，不是客户端凭据问题。 */
  E_PROVIDER_AUTH: { status: 502 },
  E_RATE_LIMIT: { status: 429 },
  E_CONCURRENCY: { status: 429 },
  E_UPSTREAM_5XX: { status: 502 },
  E_TIMEOUT: { status: 504 },
  /** 499 是「客户端已断开」的约定状态，不是标准码。 */
  E_CANCELLED: { status: 499 },
  E_EMPTY_OUTPUT: { status: 502 },
} as const satisfies Record<string, ErrorSpec>

export type ErrorCode = keyof typeof ERROR_CODES

export type ErrorStatus = (typeof ERROR_CODES)[ErrorCode]['status']
