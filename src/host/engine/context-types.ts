/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 引擎内部的上下文形状（规格 0002 §3.4 的 `ContextSlice`，加上渲染需要的派生字段）。
 * 放在独立文件里，让 `context.ts`（收集）与 `assemble.ts` / `render.ts`（装配）共用，
 * 避免循环 import —— 这三个模块互相引用形状，但不互相调用。
 */

/** 上下文里的一条消息。`index`/`roleLabel` 等是渲染用的派生字段，不回到 HTTP 面。 */
export interface ContextMessage {
  readonly role: 'user'
  readonly content: string
  readonly name: string
  readonly roleLabel: string
  /** 1 起的序号（模板里 `{{index}}` 用）。 */
  readonly index: number
  readonly contentPreview: string
}

export interface ContextSlice {
  readonly included: boolean
  readonly messages: readonly ContextMessage[]
  /** 与上游 `formatConversationAsText` 同构：`ROLE: content`，段间空行。 */
  readonly text: string
  readonly cutBy: 'count' | 'chars' | null
  readonly withheldBy: 'disabled' | 'cross-provider' | 'unavailable' | null
}

/** 什么都不带的上下文（开关关闭、读取面缺席、测试默认值）。 */
export const EMPTY_CONTEXT: ContextSlice = {
  included: false,
  messages: [],
  text: '',
  cutBy: null,
  withheldBy: 'disabled',
}

export const CONTEXT_LIMITS = {
  /** 最多携带的消息条数。 */
  maxMessages: 20,
  /** 最多携带的正文字符数（单条超长不截断）。 */
  maxChars: 32768,
} as const