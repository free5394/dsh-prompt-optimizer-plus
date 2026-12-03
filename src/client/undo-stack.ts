/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 撤回栈（规格 0004 §3.4、AC-0004-33 ~ AC-0004-43）。
 *
 * 规则：按会话分键 `dsh-prompt-optimizer.undo.v1:<sessionId>`；LIFO；最多 10 条；
 * 单条草稿超过 20000 码点不入栈；按 `replacedAt` 做 10 分钟 TTL，读时剔除；
 * 只用 sessionStorage。读失败 / 坏 JSON / version 不符时删键重来，只记 debug，
 * 不抛错；写失败（配额等）降级为内存栈，界面仍可用。
 */

import {
  DRAFT_MAX_CHARS,
  UNDO_LIMIT,
  UNDO_TTL_MS,
  codePointLength,
  undoStorageKey,
  type UndoEntry,
  type UndoState,
} from './types'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface UndoStackLogger {
  debug?(message: string): void
}

export interface UndoStackOptions {
  sessionId: string
  storage?: StorageLike | null
  now?: () => number
  limit?: number
  ttlMs?: number
  logger?: UndoStackLogger
}

export class UndoStack {
  private readonly key: string
  private readonly sessionId: string
  private readonly storage: StorageLike | null
  private readonly now: () => number
  private readonly limit: number
  private readonly ttlMs: number
  private readonly logger: UndoStackLogger | undefined
  private entries: UndoEntry[] = []
  private degraded = false

  constructor(options: UndoStackOptions) {
    this.sessionId = options.sessionId
    this.key = undoStorageKey(options.sessionId)
    this.storage = options.storage ?? null
    this.now = options.now ?? Date.now
    this.limit = options.limit ?? UNDO_LIMIT
    this.ttlMs = options.ttlMs ?? UNDO_TTL_MS
    this.logger = options.logger
    this.load()
  }

  /** 当前有效条目（旧 → 新）；读时剔除过期项。 */
  list(): readonly UndoEntry[] {
    this.prune()
    return this.entries
  }

  size(): number {
    return this.list().length
  }

  /** 栈顶（最近一次替换的原草稿）。 */
  top(): UndoEntry | undefined {
    this.prune()
    return this.entries[this.entries.length - 1]
  }

  /**
   * 入栈。超过 20000 码点的草稿直接忽略（AC-0004-34），不抛错；
   * 超过上限丢最旧（AC-0004-33）。
   */
  push(entry: UndoEntry): void {
    if (codePointLength(entry.draft) > DRAFT_MAX_CHARS) return
    this.prune()
    this.entries.push({ ...entry, sessionId: this.sessionId })
    if (this.entries.length > this.limit) {
      this.entries.splice(0, this.entries.length - this.limit)
    }
    this.persist()
  }

  /** 回填栈顶「写回后」的正文与 draftRev（刷新后可直接撤回，AC-0004-40）。 */
  updateTopApplied(text: string, revision: number): void {
    const top = this.top()
    if (top === undefined) return
    if (top.appliedText === text && top.appliedRev === revision) return
    top.appliedText = text
    top.appliedRev = revision
    this.persist()
  }

  /** 出栈并返回；撤销成功后调用。 */
  pop(): UndoEntry | undefined {
    this.prune()
    const entry = this.entries.pop()
    if (entry !== undefined) this.persist()
    return entry
  }

  /** 存储不可写时降级为内存栈（AC-0004-43）。 */
  isDegraded(): boolean {
    return this.degraded
  }

  private load(): void {
    if (this.storage === null) {
      this.degraded = true
      return
    }
    let raw: string | null
    try {
      raw = this.storage.getItem(this.key)
    } catch (error) {
      this.degraded = true
      this.logger?.debug?.(`撤回栈读取失败：${String(error)}`)
      return
    }
    if (raw === null) return
    const parsed = parseState(raw)
    if (parsed === undefined) {
      this.resetStorage()
      this.logger?.debug?.('撤回栈数据无效，已删除重建')
      return
    }
    this.entries = parsed.entries.filter((entry) => this.isValidEntry(entry))
    const before = this.entries.length
    this.prune()
    if (before !== this.entries.length) this.persist()
  }

  private isValidEntry(value: unknown): value is UndoEntry {
    if (typeof value !== 'object' || value === null) return false
    const entry = value as Record<string, unknown>
    const appliedText = entry['appliedText']
    const appliedRev = entry['appliedRev']
    return (
      typeof entry['seq'] === 'number' &&
      typeof entry['sessionId'] === 'string' &&
      typeof entry['draft'] === 'string' &&
      typeof entry['draftRev'] === 'number' &&
      typeof entry['replacedAt'] === 'number' &&
      (appliedText === undefined || typeof appliedText === 'string') &&
      (appliedRev === undefined || typeof appliedRev === 'number') &&
      entry['sessionId'] === this.sessionId
    )
  }

  private prune(): void {
    const now = this.now()
    const fresh = this.entries.filter((entry) => now - entry.replacedAt <= this.ttlMs)
    if (fresh.length === this.entries.length) return
    this.entries = fresh
    this.persist()
  }

  private persist(): void {
    if (this.storage === null) {
      this.degraded = true
      return
    }
    const state: UndoState = { version: 1, entries: this.entries }
    try {
      this.storage.setItem(this.key, JSON.stringify(state))
    } catch (error) {
      this.degraded = true
      this.logger?.debug?.(`撤回栈写入失败，降级为内存栈：${String(error)}`)
    }
  }

  private resetStorage(): void {
    if (this.storage === null) return
    try {
      this.storage.removeItem(this.key)
    } catch (error) {
      this.logger?.debug?.(`撤回栈删除失败：${String(error)}`)
    }
  }
}

function parseState(raw: string): UndoState | undefined {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const state = value as Record<string, unknown>
  if (state['version'] !== 1 || !Array.isArray(state['entries'])) return undefined
  return { version: 1, entries: state['entries'] as UndoEntry[] }
}
