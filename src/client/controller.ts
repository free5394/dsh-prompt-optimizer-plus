/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 客户端状态机（规格 0004 §3.2、§3.3、§3.4；AC-0004-13 ~ AC-0004-56）。
 *
 * 控制器按会话持有一份 `RunSnapshot` 与一条撤回栈，所有状态迁移都汇总在这里：
 * - 只有当前 `seq` 的事件能改状态；取消/重试后迟到的 delta、done、error 一律丢弃；
 * - 任何失败路径都不写 `setDraft`（AC-0004-54）；
 * - 替换/撤回写回前比对 `draftRev`，写回后靠 `syncInput` 复核对账；
 * - 视图与网络都在别的模块，本文件不 import React、不直接访问 DOM。
 */

import type { ServerEvent } from '../../contracts/ndjson-events'
import type { OptimizeRequest } from '../../contracts/routes'
import { evaluateGuard } from './guard'
import { UndoStack, type StorageLike } from './undo-stack'
import {
  buildOptimizeBody,
  readNdjson,
  requestCancel,
  requestOptimize,
  StreamParseError,
  type FetchLike,
} from './transport'
import type { GuardVerdict, RunSnapshot, UndoEntry } from './types'

/** 控制器只依赖宿主 InputState 的这五个字段（结构化收窄，避免 import 宿主内部包）。 */
export interface InputFace {
  draft: string
  draftRev: number
  attachmentCount: number
  hasCommandChip: boolean
}

/** 控制器会调用的 InputActions 子集；`submit` 永不调用（AC-0004-16）。 */
export interface InputActionsFace {
  setDraft(text: string): void
  submit?(): void
}

export interface ClipboardLike {
  writeText(text: string): Promise<void>
}

export interface ControllerLogger {
  debug?(message: string): void
}

export interface ControllerDeps {
  fetch: FetchLike
  now?: () => number
  storage?: StorageLike | null
  clipboard?: () => ClipboardLike | null | undefined
  includeContext?: () => boolean
  logger?: ControllerLogger
}

export interface StartOptions {
  includeContext?: boolean
}

interface ConfirmState {
  kind: 'replace' | 'undo'
  rev: number
}

export class ClientController {
  readonly sessionId: string
  private readonly deps: ControllerDeps
  private readonly undoStack: UndoStack
  private readonly now: () => number
  private readonly listeners = new Set<() => void>()
  private snapshot: RunSnapshot | undefined
  private seq = 0
  private openSeq: number | null = null
  private abort: AbortController | undefined
  private runTask: Promise<void> = Promise.resolve()
  private readonly startedAt = new Map<number, number>()
  private lastInput: InputFace | undefined
  private appliedText: string | undefined
  private appliedRev: number | undefined
  private pendingWrite = false
  private pendingConfirm: ConfirmState | null = null
  private routeReady = true

  constructor(sessionId: string, deps: ControllerDeps) {
    this.sessionId = sessionId
    this.deps = deps
    this.now = deps.now ?? Date.now
    this.undoStack = new UndoStack({
      sessionId,
      storage: deps.storage ?? null,
      now: this.now,
      logger: deps.logger,
    })
  }

  // -------------------------------------------------------------------------
  // 订阅与只读视图
  // -------------------------------------------------------------------------

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot(): RunSnapshot | undefined {
    return this.snapshot
  }

  getUndoEntries(): readonly UndoEntry[] {
    return this.undoStack.list()
  }

  getConfirm(): 'replace' | 'undo' | null {
    return this.pendingConfirm?.kind ?? null
  }

  isInFlight(): boolean {
    return this.openSeq !== null
  }

  isStorageDegraded(): boolean {
    return this.undoStack.isDegraded()
  }

  /** 模板探活成功后置 true；失败置 false 会让按钮进入 unavailable（AC-0004-10）。 */
  setRouteReady(ready: boolean): void {
    if (this.routeReady === ready) return
    this.routeReady = ready
    this.notify()
  }

  /** 结果头部耗时：done 的 elapsedMs 优先，流式中用本地时钟估算。 */
  elapsedMs(): number | undefined {
    const snapshot = this.snapshot
    if (snapshot === undefined) return undefined
    if (snapshot.done !== undefined) return snapshot.done.elapsedMs
    if (snapshot.phase !== 'streaming') return undefined
    const startedAt = this.startedAt.get(snapshot.seq)
    if (startedAt === undefined) return undefined
    return Math.max(0, this.now() - startedAt)
  }

  /** 守卫判定（按钮 tooltip 与 optimize 共用同一套输入）。 */
  canOptimize(input: InputFace): GuardVerdict {
    return evaluateGuard({
      draft: input.draft,
      draftRev: input.draftRev,
      attachmentCount: input.attachmentCount,
      hasCommandChip: input.hasCommandChip,
      inFlight: this.isInFlight(),
      routeReady: this.routeReady,
    })
  }

  // -------------------------------------------------------------------------
  // 发起 / 消费 / 终止
  // -------------------------------------------------------------------------

  /** 点 ✨：先过六种守卫，拒绝时绝不发请求（AC-0004-11）。 */
  optimize(input: InputFace, options: StartOptions = {}): GuardVerdict {
    this.lastInput = input
    const verdict = this.canOptimize(input)
    if (!verdict.ok) {
      this.notify()
      return verdict
    }
    const includeContext = options.includeContext ?? this.deps.includeContext?.() ?? true
    this.startRun({
      draft: input.draft,
      draftRev: input.draftRev,
      includeContext,
    })
    return verdict
  }

  /** 取消：本地 AbortController 为主，POST /cancel 尽力而为不等回执。 */
  cancel(): void {
    if (this.openSeq === null) return
    const seq = this.openSeq
    this.openSeq = null
    this.abort?.abort()
    // 注意：先清 openSeq 再取快照会让 current() 判定失效，这里按 seq 直接比对。
    const snapshot = this.snapshot
    if (snapshot !== undefined && snapshot.seq === seq) {
      snapshot.phase = 'error'
      snapshot.text = ''
      snapshot.error = { type: 'error', code: 'E_CANCELLED', message: '已取消' }
    }
    this.notify()
    void requestCancel(this.deps.fetch, this.sessionId)
  }

  /** 重新生成：回到 streaming，旧流 abort，seq 递增（AC-0004-51）。 */
  regenerate(): void {
    const snapshot = this.snapshot
    if (snapshot === undefined || snapshot.phase !== 'preview') return
    this.startRun({
      draft: snapshot.draftAtStart,
      draftRev: snapshot.draftRevAtStart,
      includeContext: snapshot.includeContext,
    })
  }

  /** 错误重试：复用发起时的参数快照，不重读设置（AC-0004-52、AC-0004-53）。 */
  retry(input?: InputFace): void {
    const snapshot = this.snapshot
    if (snapshot === undefined || snapshot.phase !== 'error') return
    const { draftAtStart, draftRevAtStart, includeContext } = snapshot
    this.startRun({ draft: draftAtStart, draftRev: draftRevAtStart, includeContext })
    if (input !== undefined && input.draft !== draftAtStart) {
      const next = this.snapshot
      if (next !== undefined) next.notice = 'retried-from-snapshot'
      this.notify()
    }
  }

  /** 服务端事件入口；测试用它逐条驱动状态机，生产由 NDJSON 消费调用。 */
  ingest(seq: number, event: ServerEvent): void {
    const snapshot = this.current(seq)
    if (snapshot === undefined) return
    switch (event.type) {
      case 'ready':
        // ready 即 streaming，不等 delta（AC-0004-13）。
        snapshot.phase = 'streaming'
        this.notify()
        return
      case 'meta':
        snapshot.meta = event
        this.notify()
        return
      case 'delta':
        snapshot.text += event.text
        this.notify()
        return
      case 'done':
        this.onDone(seq, snapshot, event)
        return
      case 'error':
        this.openSeq = null
        snapshot.phase = 'error'
        snapshot.text = ''
        snapshot.error = event
        this.notify()
        return
    }
  }

  /** 等本次流消费完（含 done/error）；测试与冒烟用。 */
  async settled(): Promise<void> {
    await this.runTask
  }

  // -------------------------------------------------------------------------
  // 预览态动作
  // -------------------------------------------------------------------------

  /** 替换：draftRev 未变直接写回并入栈；已变先二次确认（AC-0004-29 ~ AC-0004-32）。 */
  replace(input: InputFace, actions: InputActionsFace): void {
    const snapshot = this.snapshot
    if (snapshot === undefined || snapshot.phase !== 'preview') return
    if (this.pendingConfirm?.kind === 'replace') return
    if (input.draftRev !== snapshot.draftRevAtStart) {
      this.pendingConfirm = { kind: 'replace', rev: input.draftRev }
      this.notify()
      return
    }
    this.applyReplacement(input, actions)
  }

  /** 二次确认替换；确认瞬间 rev 又变了就重新挂起确认。 */
  confirmReplace(input: InputFace, actions: InputActionsFace): void {
    if (this.pendingConfirm?.kind !== 'replace') return
    if (input.draftRev !== this.pendingConfirm.rev) {
      this.pendingConfirm = { kind: 'replace', rev: input.draftRev }
      this.notify()
      return
    }
    this.applyReplacement(input, actions)
  }

  /** 取消二次确认：停留 preview，草稿不动。 */
  cancelConfirm(): void {
    if (this.pendingConfirm === null) return
    this.pendingConfirm = null
    this.notify()
  }

  /** 复制：成功/失败都落在 notice 上，不影响相位与文本（AC-0004-48、AC-0004-49）。 */
  async copy(): Promise<boolean> {
    const snapshot = this.snapshot
    if (snapshot === undefined || snapshot.phase !== 'preview') return false
    const clipboard = this.deps.clipboard?.()
    if (clipboard === undefined || clipboard === null) {
      snapshot.notice = 'copy-failed'
      this.notify()
      return false
    }
    try {
      await clipboard.writeText(snapshot.text)
      snapshot.notice = 'copied'
      this.notify()
      return true
    } catch {
      snapshot.notice = 'copy-failed'
      this.notify()
      return false
    }
  }

  /** 丢弃：清空结果坞回 idle，草稿不动（AC-0004-50）。 */
  discard(): void {
    const snapshot = this.snapshot
    if (snapshot === undefined || snapshot.phase !== 'preview') return
    this.snapshot = undefined
    this.pendingConfirm = null
    this.notify()
  }

  /** 撤回：栈顶草稿写回；draftRev 不一致先二次确认（AC-0004-35、AC-0004-36）。 */
  undo(input: InputFace, actions: InputActionsFace): void {
    const snapshot = this.snapshot
    const top = this.undoStack.top()
    if (top === undefined) return
    if (snapshot !== undefined && snapshot.phase !== 'applied' && snapshot.phase !== 'idle') return
    const clean =
      this.appliedText !== undefined &&
      input.draft === this.appliedText &&
      (this.appliedRev === undefined || input.draftRev === this.appliedRev)
    if (!clean) {
      this.pendingConfirm = { kind: 'undo', rev: input.draftRev }
      this.notify()
      return
    }
    this.performUndo(actions, top)
  }

  confirmUndo(input: InputFace, actions: InputActionsFace): void {
    if (this.pendingConfirm?.kind !== 'undo') return
    if (input.draftRev !== this.pendingConfirm.rev) {
      this.pendingConfirm = { kind: 'undo', rev: input.draftRev }
      this.notify()
      return
    }
    const top = this.undoStack.top()
    if (top === undefined) {
      this.pendingConfirm = null
      this.notify()
      return
    }
    this.performUndo(actions, top)
  }

  // -------------------------------------------------------------------------
  // 输入对账（外部编辑 / 写回落地）
  // -------------------------------------------------------------------------

  /**
   * 每次宿主 InputState 变化调用一次：
   * - preview 中草稿被外部改 → idle + draft-changed，不写回（AC-0004-44、AC-0004-45）；
   * - applied 后草稿被改/发送 → idle，撤回栈保留（AC-0004-46、AC-0004-47）；
   * - 替换写回落地后回填 appliedRev，并复核是否被再次覆盖（§6 风险②）。
   */
  syncInput(input: InputFace): void {
    this.lastInput = input
    const snapshot = this.snapshot
    if (snapshot === undefined) return
    if (snapshot.phase === 'preview') {
      if (input.draft !== snapshot.draftAtStart) {
        snapshot.phase = 'idle'
        snapshot.text = ''
        snapshot.notice = 'draft-changed'
        this.pendingConfirm = null
        this.notify()
      }
      return
    }
    if (snapshot.phase !== 'applied') return
    if (this.pendingWrite) {
      if (input.draft === this.appliedText) {
        this.pendingWrite = false
        this.appliedRev = input.draftRev
        this.undoStack.updateTopRevision(input.draftRev)
        this.notify()
        return
      }
      if (input.draft !== snapshot.draftAtStart) {
        this.pendingWrite = false
        snapshot.notice = 'replace-race'
        this.notify()
      }
      return
    }
    if (input.draft !== this.appliedText) {
      snapshot.phase = 'idle'
      snapshot.text = ''
      snapshot.error = undefined
      snapshot.notice = undefined
      this.notify()
    }
  }

  /** 卸载 / 会话销毁时中止在飞请求。 */
  dispose(): void {
    this.abort?.abort()
    this.openSeq = null
    this.listeners.clear()
  }

  // -------------------------------------------------------------------------
  // 内部实现
  // -------------------------------------------------------------------------

  private notify(): void {
    for (const listener of this.listeners) listener()
  }

  private current(seq: number): RunSnapshot | undefined {
    const snapshot = this.snapshot
    if (snapshot === undefined) return undefined
    if (snapshot.seq !== seq) return undefined
    if (this.openSeq !== seq) return undefined
    return snapshot
  }

  private startRun(params: { draft: string; draftRev: number; includeContext: boolean }): void {
    this.abort?.abort()
    const seq = ++this.seq
    const abort = new AbortController()
    this.abort = abort
    this.openSeq = seq
    this.pendingConfirm = null
    this.pendingWrite = false
    this.appliedText = undefined
    this.appliedRev = undefined
    const snapshot: RunSnapshot = {
      seq,
      sessionId: this.sessionId,
      phase: 'streaming',
      draftAtStart: params.draft,
      draftRevAtStart: params.draftRev,
      includeContext: params.includeContext,
      text: '',
      abort,
    }
    this.snapshot = snapshot
    this.startedAt.set(seq, this.now())
    this.notify()
    const body = buildOptimizeBody({ ...params, sessionId: this.sessionId })
    this.runTask = this.consume(seq, body, abort.signal)
  }

  private async consume(seq: number, body: OptimizeRequest, signal: AbortSignal): Promise<void> {
    try {
      const response = await requestOptimize(this.deps.fetch, body, signal)
      await readNdjson(response, (event) => this.ingest(seq, event))
    } catch (error) {
      this.onFailure(seq, error, signal)
    }
  }

  private onFailure(seq: number, error: unknown, signal: AbortSignal): void {
    // 主动取消已经把 openSeq 置空；这里只处理仍在飞的失败。
    if (this.openSeq !== seq) return
    this.openSeq = null
    const snapshot = this.snapshot
    if (snapshot === undefined || snapshot.seq !== seq) return
    snapshot.text = ''
    snapshot.phase = 'error'
    if (error instanceof StreamParseError) {
      snapshot.error = { type: 'error', code: 'stream-broken', message: error.message }
      snapshot.notice = 'stream-broken'
    } else if (signal.aborted) {
      snapshot.error = { type: 'error', code: 'E_CANCELLED', message: '已取消' }
    } else {
      snapshot.error = {
        type: 'error',
        code: 'network-error',
        message: error instanceof Error ? error.message : '网络请求失败',
      }
      snapshot.notice = 'stream-broken'
    }
    this.notify()
  }

  private onDone(seq: number, snapshot: RunSnapshot, event: Extract<ServerEvent, { type: 'done' }>): void {
    this.openSeq = null
    if (snapshot.text.trim() === '') {
      snapshot.phase = 'error'
      snapshot.text = ''
      snapshot.error = { type: 'error', code: 'E_EMPTY_OUTPUT', message: '模型没有产出正文' }
      this.notify()
      return
    }
    if (this.lastInput !== undefined && this.lastInput.draft !== snapshot.draftAtStart) {
      snapshot.phase = 'idle'
      snapshot.text = ''
      snapshot.notice = 'draft-changed'
      this.notify()
      return
    }
    snapshot.phase = 'preview'
    snapshot.text = snapshot.text.trim()
    snapshot.done = event
    this.notify()
  }

  private applyReplacement(input: InputFace, actions: InputActionsFace): void {
    const snapshot = this.snapshot
    if (snapshot === undefined) return
    this.pendingConfirm = null
    this.undoStack.push({
      seq: snapshot.seq,
      sessionId: this.sessionId,
      draft: input.draft,
      draftRev: input.draftRev,
      replacedAt: this.now(),
    })
    if (this.undoStack.isDegraded() && snapshot.notice === undefined) {
      snapshot.notice = 'storage-unavailable'
    }
    const text = snapshot.text
    snapshot.phase = 'applied'
    this.appliedText = text
    this.appliedRev = undefined
    this.pendingWrite = true
    actions.setDraft(text)
    this.notify()
  }

  private performUndo(actions: InputActionsFace, entry: UndoEntry): void {
    this.pendingConfirm = null
    actions.setDraft(entry.draft)
    this.undoStack.pop()
    this.appliedText = undefined
    this.appliedRev = undefined
    this.pendingWrite = false
    const snapshot = this.snapshot
    if (snapshot !== undefined) {
      snapshot.phase = 'idle'
      snapshot.text = ''
      snapshot.error = undefined
      snapshot.notice = 'undo-restored'
      snapshot.done = undefined
    }
    this.notify()
  }
}

