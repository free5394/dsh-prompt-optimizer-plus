/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 客户端半区的共享类型（规格 0004 §3）。
 *
 * 这里只放规格 §3.1–§3.7 明确定义过的形状，以及宿主运行时没有类型包、只能结构化
 * 声明的窄接口；不复制 `contracts/` 里的 `MetaEvent` / `DoneEvent` / `ErrorEvent`，
 * 一律从契约源导入，避免出现第二份事实源。
 */

import type { DoneEvent, ErrorEvent, MetaEvent } from '../../contracts/ndjson-events'

/** 结果坞的五态（规格 0004 §3.2）。 */
export type Phase = 'idle' | 'streaming' | 'preview' | 'applied' | 'error'

/** 触发按钮的六种守卫原因（规格 0004 §3.2）。 */
export type GuardReason =
  | 'empty'
  | 'too-long'
  | 'attachment-only'
  | 'command-chip'
  | 'in-flight'
  | 'unavailable'

/** 守卫判定的全部输入；`inFlight` 与 `routeReady` 由控制器注入。 */
export interface GuardInput {
  draft: string
  draftRev: number
  attachmentCount: number
  hasCommandChip: boolean
  inFlight: boolean
  routeReady: boolean
}

/** 守卫判定结果：通过或带上一个原因拒绝。 */
export type GuardVerdict = { ok: true } | { ok: false; reason: GuardReason }

/** 结果坞内的非阻断提示码（规格 0004 §3.6）。 */
export type NoticeCode =
  | 'draft-changed'
  | 'stream-broken'
  | 'copy-failed'
  | 'storage-unavailable'
  | 'template-fallback'
  | 'route-degraded'
  | 'retried-from-snapshot'
  | 'undo-restored'
  | 'copied'
  | 'replace-race'

/**
 * 一次优化的客户端快照（规格 0004 §3.3 原样字段，不增不减）。
 *
 * 由控制器按 `sessionId` 持有；视图只读渲染，不直接改字段。
 */
export interface RunSnapshot {
  seq: number
  sessionId: string
  phase: Phase
  draftAtStart: string
  draftRevAtStart: number
  includeContext: boolean
  text: string
  meta?: MetaEvent
  done?: DoneEvent
  error?: ErrorEvent
  notice?: NoticeCode
  abort?: AbortController
}

/** 撤回栈条目（规格 0004 §3.4）。 */
export interface UndoEntry {
  seq: number
  sessionId: string
  draft: string
  draftRev: number
  replacedAt: number
  /**
   * 替换写回后的结果正文。与 appliedRev 一起持久化：刷新后据此判断草稿是否
   * 仍停在替换结果上，是则直接撤回、不再弹二次确认（AC-0004-40）。
   */
  appliedText?: string
  /** 替换写回落地后观察到的草稿 revision；未观察到时为 undefined。 */
  appliedRev?: number
}

/** 撤回栈的持久化形状。 */
export interface UndoState {
  version: 1
  entries: UndoEntry[]
}

/** 草稿码点上限；与宿主 `DRAFT_MAX_CHARS` 一致（规格 0004 §3.2）。 */
export const DRAFT_MAX_CHARS = 20000
/** 撤回栈最多保留条数（规格 0004 §3.4）。 */
export const UNDO_LIMIT = 10
/** 撤回栈条目有效期：10 分钟（规格 0004 §3.4）。 */
export const UNDO_TTL_MS = 10 * 60 * 1000
/** 撤回栈键前缀；完整键为 `前缀 + sessionId`（规格 0004 §3.4）。 */
export const UNDO_KEY_PREFIX = 'dsh-prompt-optimizer.undo.v1:'

/** 按会话生成撤回栈键；`sessionId` 缺省时用 `default` 兜底。 */
export function undoStorageKey(sessionId: string): string {
  return `${UNDO_KEY_PREFIX}${sessionId}`
}

/** 按 Unicode 码点计数，避免 emoji 被 `String.length` 折半（规格 0004 §3.2）。 */
export function codePointLength(text: string): number {
  return [...text].length
}
