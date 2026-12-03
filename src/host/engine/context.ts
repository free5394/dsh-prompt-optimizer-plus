/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 引擎上下文收集：把宿主会话里的「人类 user 消息」折叠成 `ContextSlice`。
 *
 * 设计约束（规格 0002 AC-08..12）：
 * - 只取人类 user 消息；system、assistant、`agent.inject()` 注入的 user 消息与当前草稿
 *   一律排除。
 * - 从新到旧累加，命中 20 条或 32768 字符即停；单条超长不截断。
 * - `text` 与上游 `formatConversationAsText` 同构：`ROLE: content`，段间一个空行。
 *
 * 宿主读取面只经 `SessionReader` 窄接口注入，本文件不 import 任何 DSH 内部模块。
 * M3 接线点（DSH 0.2.2-rc.5 已核实）：`SessionStore.get(sessionId)?.deriveMessages()`
 * 或 `Agent.session.deriveMessages()` 返回按时间正序的模型可见消息快照，可这样接：
 *
 *   const reader = createSessionReader(ctx.sessions.get(sessionId))
 *   const slice = collectContext({ enabled, routeProvider, draft, reader, log })
 *
 * `deriveMessages()` 同时返回人类消息与注入消息，二者的区别在 `source.kind`：
 * 人类直接输入是 `'user'`，`agent.inject()` 的消息由生产者自带
 * `'runtime-context'` / `'schedule'` / `'goal'` 等 kind。
 */

import { CONTEXT_LIMITS, type ContextMessage, type ContextSlice } from './context-types'

/** 上下文里消息预览的最大字符数（与 `render.ts` 的 `contentPreview` 口径一致）。 */
const CONTENT_PREVIEW_LENGTH = 200

/** 宿主会话读取面：实现方只需提供当前会话的消息快照。 */
export interface SessionReader {
  /**
   * 当前会话的模型可见消息，按时间正序；只读快照，调用方不得原地修改。
   * DSH rc.5 对应 `Session.deriveMessages(): Message[]`。
   */
  currentMessages(): readonly unknown[]
}

/** 与 `Session.deriveMessages()` 结构兼容的会话对象，仅用于 M3 接线。 */
export interface DeriveMessagesSession {
  deriveMessages(): readonly unknown[]
}

/**
 * 把 DSH 的 Session 包成 `SessionReader`；会话不存在时返回 `undefined`，
 * 让收集器走 `unavailable` 降级而不是抛错。
 */
export function createSessionReader(
  session: DeriveMessagesSession | undefined,
): SessionReader | undefined {
  if (session === undefined) return undefined
  return {
    currentMessages: () => session.deriveMessages(),
  }
}

export interface CollectContextInput {
  /** 配置开关 `includeContext`；关闭时不读取宿主。 */
  readonly enabled: boolean
  /** 本次实际路由到的 provider，用于 Q-03 跨 provider 判定。 */
  readonly routeProvider: string
  /** 当前草稿原文，用于排除被宿主提前写进会话的同一条消息。 */
  readonly draft: string
  /** 宿主读取面；缺席表示当前宿主版本不提供会话读取能力。 */
  readonly reader?: SessionReader
  /** 降级/未携带原因记录器；只记录原因，不记录消息正文。 */
  readonly log?: (message: string) => void
}

/**
 * 收集器输出的消息：共享形状之外补上模板需要的选中项字段。
 * 只在本模块定义，不污染 `context-types.ts` 与 `contracts/`。
 */
export interface CollectedContextMessage extends ContextMessage {
  readonly isSelected: boolean
  readonly selectedMessage: boolean
}

/** `ContextSlice` 的收集器特化版本：messages 带选中项派生字段。 */
export interface CollectedContextSlice extends Omit<ContextSlice, 'messages'> {
  readonly messages: readonly CollectedContextMessage[]
}

/**
 * 收集上下文。任何读取面异常都降级为 `withheldBy: 'unavailable'` 并返回空切片，
 * 不会向调用方抛错；异常原因写入 `log`，不静默吞掉。
 */
export function collectContext(input: CollectContextInput): CollectedContextSlice {
  if (!input.enabled) {
    return emptySlice('disabled')
  }
  if (input.reader === undefined) {
    report(input.log, '上下文不可用：宿主未提供会话读取面（M3 接线点缺失），本次跳过上下文')
    return emptySlice('unavailable')
  }

  let rawMessages: readonly unknown[]
  try {
    rawMessages = input.reader.currentMessages()
  } catch (error) {
    report(input.log, `上下文不可用：读取会话消息失败（${describeError(error)}），本次跳过上下文`)
    return emptySlice('unavailable')
  }
  if (!Array.isArray(rawMessages)) {
    report(input.log, '上下文不可用：会话读取面返回的不是消息数组，本次跳过上下文')
    return emptySlice('unavailable')
  }

  const routeProvider = input.routeProvider.trim()
  const sessionProvider = lastAssistantProvider(rawMessages)
  if (
    routeProvider !== '' &&
    sessionProvider !== undefined &&
    sessionProvider !== routeProvider
  ) {
    report(
      input.log,
      `上下文未携带：会话最近 provider "${sessionProvider}" 与本次路由 provider ` +
        `"${routeProvider}" 不同（Q-03 跨 provider 默认关闭）`,
    )
    return emptySlice('cross-provider')
  }

  const candidates = collectHumanMessages(rawMessages, input.draft)
  const selected = selectRecent(candidates, CONTEXT_LIMITS.maxMessages, CONTEXT_LIMITS.maxChars)
  if (selected.contents.length === 0) {
    return emptySlice(null)
  }
  return buildSlice(selected.contents, selected.cutBy)
}

/** 收集人类 user 消息正文，按时间正序；会话最后一条恰为草稿时排除它。 */
function collectHumanMessages(rawMessages: readonly unknown[], draft: string): string[] {
  const contents: string[] = []
  for (const raw of rawMessages) {
    const message = asRecord(raw)
    if (message === undefined || message.role !== 'user') continue
    if (!isHumanSource(message.source)) continue
    const content = extractText(message.content)
    if (content === null) continue
    contents.push(content)
  }

  // 只有“最后一条消息就是当前草稿”时才排除；更早的同文消息是真实历史，必须保留。
  const last = asRecord(rawMessages[rawMessages.length - 1])
  const lastContent =
    last !== undefined && last.role === 'user' && isHumanSource(last.source)
      ? extractText(last.content)
      : null
  if (draft !== '' && lastContent === draft) {
    contents.pop()
  }
  return contents
}

/**
 * 从新到旧选择消息。返回的 `contents` 已恢复为时间正序。
 *
 * `cutBy` 只在确实还有更早消息被挡下时置位：正好 20 条 / 正好 32768 字符且
 * 没有更早消息时是 `null`（没有东西被切掉）。第一条就超长时整条保留并记
 * `'chars'`，因为字符上限已经触发了停止。
 */
function selectRecent(
  candidates: readonly string[],
  maxMessages: number,
  maxChars: number,
): { contents: string[]; cutBy: 'count' | 'chars' | null } {
  const newestFirst: string[] = []
  let chars = 0
  let cutBy: 'count' | 'chars' | null = null

  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const content = candidates[i]
    if (content === undefined) continue
    if (newestFirst.length >= maxMessages) {
      cutBy = 'count'
      break
    }
    const size = content.length
    if (newestFirst.length > 0 && chars + size > maxChars) {
      cutBy = 'chars'
      break
    }
    newestFirst.push(content)
    chars += size
    if (chars > maxChars) {
      // 只有单条超长（newestFirst 长度为 1）才可能走到这里：不截断，直接停止。
      cutBy = 'chars'
      break
    }
  }

  return { contents: newestFirst.toReversed(), cutBy }
}

/** 把选中的正文折成 `ContextSlice`，派生字段在这里一次算好。 */
function buildSlice(
  contents: readonly string[],
  cutBy: 'count' | 'chars' | null,
): CollectedContextSlice {
  const messages: CollectedContextMessage[] = contents.map((content, index) => ({
    role: 'user',
    content,
    name: 'USER',
    roleLabel: 'USER',
    index: index + 1,
    contentPreview: content.slice(0, CONTENT_PREVIEW_LENGTH),
    isSelected: true,
    selectedMessage: true,
  }))
  const text = messages.map((message) => `${message.roleLabel}: ${message.content}`).join('\n\n')
  return {
    included: true,
    messages,
    text,
    cutBy,
    withheldBy: null,
  }
}

/** 最近一条 assistant 消息的 provider；找不到时返回 `undefined`（新会话/首轮）。 */
function lastAssistantProvider(rawMessages: readonly unknown[]): string | undefined {
  for (let i = rawMessages.length - 1; i >= 0; i -= 1) {
    const message = asRecord(rawMessages[i])
    if (message === undefined || message.role !== 'assistant') continue
    const source = asRecord(message.source)
    if (source !== undefined && typeof source.provider === 'string' && source.provider !== '') {
      return source.provider
    }
  }
  return undefined
}

/**
 * 判断消息来源是否是人类 direct prompt。
 * DSH 的 `UserMessage.source.kind` 为 `'user'`；没有 source 的普通 `{ role, content }`
 * 视为人类消息（兼容测试与旧宿主），有 source 但 kind 不是 `'user'` 的一律排除。
 */
function isHumanSource(source: unknown): boolean {
  if (source === undefined) return true
  const record = asRecord(source)
  return record !== undefined && record.kind === 'user'
}

/** 提取内容里的文本块；支持 DSH 的 `ContentBlock[]` 与普通字符串。 */
function extractText(content: unknown): string | null {
  if (typeof content === 'string') {
    return content.length > 0 ? content : null
  }
  if (!Array.isArray(content)) return null

  let text = ''
  for (const block of content) {
    const record = asRecord(block)
    if (record !== undefined && record.type === 'text' && typeof record.text === 'string') {
      text += record.text
    }
  }
  return text.length > 0 ? text : null
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  return value as Record<string, unknown>
}

function emptySlice(withheldBy: ContextSlice['withheldBy']): CollectedContextSlice {
  return {
    included: false,
    messages: [],
    text: '',
    cutBy: null,
    withheldBy,
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function report(log: ((message: string) => void) | undefined, message: string): void {
  log?.(message)
}
