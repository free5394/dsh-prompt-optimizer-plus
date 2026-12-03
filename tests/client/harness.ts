/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 客户端单测的共享替身：可控 NDJSON 流、路由感知 fetch、内存 sessionStorage、
 * 宿主 InputState/InputActions 假件。只在测试里使用，不进打包产物。
 */

import { ClientController, type ControllerDeps, type InputActionsFace, type InputFace } from '../../src/client/controller'
import { translate, type Translate, type TranslateParams } from '../../src/client/locales'
import type { StorageLike } from '../../src/client/undo-stack'
import type { FetchInit, FetchLike, ReadResult, StreamBody, StreamResponse } from '../../src/client/transport'

export function t(key: string, params?: TranslateParams): string {
  return translate('zh', key, params)
}

export function tEn(key: string, params?: TranslateParams): string {
  return translate('en', key, params)
}

export const zhT: Translate = (key, params) => translate('zh', key, params)

/** 可逐块推送的响应体；`push` 模拟网络分片，`close` 结束，`fail` 断流。 */
export class ControlledStream implements StreamBody {
  private readonly queue: Array<Uint8Array | Error | null> = []
  private readonly waiters: Array<() => void> = []

  push(text: string): void {
    this.queue.push(new TextEncoder().encode(text))
    this.flushWaiters()
  }

  pushLine(value: unknown): void {
    this.push(`${JSON.stringify(value)}\n`)
  }

  close(): void {
    this.queue.push(null)
    this.flushWaiters()
  }

  fail(error: Error): void {
    this.queue.push(error)
    this.flushWaiters()
  }

  getReader(): { read(): Promise<ReadResult> } {
    return { read: () => this.read() }
  }

  private read(): Promise<ReadResult> {
    return new Promise((resolve, reject) => {
      const attempt = (): void => {
        const item = this.queue.shift()
        if (item === undefined) {
          this.waiters.push(attempt)
          return
        }
        if (item instanceof Error) reject(item)
        else if (item === null) resolve({ done: true })
        else resolve({ done: false, value: item })
      }
      attempt()
    })
  }

  private flushWaiters(): void {
    while (this.waiters.length > 0 && this.queue.length > 0) {
      this.waiters.shift()?.()
    }
  }
}

export interface FetchCall {
  url: string
  init?: FetchInit
  body?: Record<string, unknown>
}

export interface FetchStub {
  fetch: FetchLike
  calls: FetchCall[]
  streams: ControlledStream[]
}

/** 路由感知的 fetch 替身；optimize 每次给一条新的可控流。 */
export function createFetchStub(options: {
  optimizeStatus?: number
  cancelStatus?: number
  templatesStatus?: number
  failNetwork?: boolean
} = {}): FetchStub {
  const calls: FetchCall[] = []
  const streams: ControlledStream[] = []
  const fetch: FetchLike = async (url, init) => {
    const call: FetchCall = { url, init }
    if (typeof init?.body === 'string') {
      try {
        call.body = JSON.parse(init.body) as Record<string, unknown>
      } catch {
        call.body = undefined
      }
    }
    calls.push(call)
    if (options.failNetwork === true) throw new TypeError('fetch failed')
    if (url.endsWith('/optimize')) {
      const status = options.optimizeStatus ?? 200
      if (status !== 200) return { ok: false, status, body: null }
      const stream = new ControlledStream()
      streams.push(stream)
      return { ok: true, status, body: stream }
    }
    if (url.endsWith('/cancel')) {
      const status = options.cancelStatus ?? 204
      return { ok: status < 400, status, body: null }
    }
    if (url.endsWith('/templates')) {
      const status = options.templatesStatus ?? 200
      return { ok: status < 400, status, body: null }
    }
    throw new Error(`未预期的请求：${url}`)
  }
  return { fetch, calls, streams }
}

/** 路由固定的响应（用于 probeTemplates / 直接 readNdjson 测试）。 */
export function staticResponse(text: string, status = 200): StreamResponse {
  const stream = new ControlledStream()
  stream.push(text)
  stream.close()
  return { ok: status < 400, status, body: stream }
}

export interface MemoryStorage extends StorageLike {
  readonly data: Map<string, string>
  failWrites: boolean
  failReads: boolean
}

export function createMemoryStorage(seed: Record<string, string> = {}): MemoryStorage {
  const data = new Map<string, string>(Object.entries(seed))
  const storage: MemoryStorage = {
    data,
    failWrites: false,
    failReads: false,
    getItem(key) {
      if (storage.failReads) throw new Error('read blocked')
      return data.get(key) ?? null
    },
    setItem(key, value) {
      if (storage.failWrites) throw new Error('quota exceeded')
      data.set(key, value)
    },
    removeItem(key) {
      data.delete(key)
    },
  }
  return storage
}

export interface InputFixture {
  face: InputFace
  actions: InputActionsFace
  setDraftCalls: string[]
  submitCalls: () => number
}

/** 宿主输入假件：setDraft 会真的改草稿并把 draftRev +1（与宿主行为一致）。 */
export function createInputFixture(
  draft = '把这段话润色一下',
  options: { draftRev?: number; attachments?: number; commandChip?: boolean } = {},
): InputFixture {
  const face: InputFace = {
    draft,
    draftRev: options.draftRev ?? 7,
    attachmentCount: options.attachments ?? 0,
    hasCommandChip: options.commandChip ?? false,
  }
  const setDraftCalls: string[] = []
  let submitCount = 0
  const actions: InputActionsFace = {
    setDraft(text: string) {
      setDraftCalls.push(text)
      face.draft = text
      face.draftRev += 1
    },
    submit() {
      submitCount += 1
    },
  }
  return { face, actions, setDraftCalls, submitCalls: () => submitCount }
}

export function createController(
  overrides: Partial<ControllerDeps> & { storage?: StorageLike | null } = {},
): ClientController {
  const stub = createFetchStub()
  return new ClientController('session-test', {
    fetch: overrides.fetch ?? stub.fetch,
    now: overrides.now ?? (() => 1_000_000),
    storage: overrides.storage ?? createMemoryStorage(),
    clipboard: overrides.clipboard ?? (() => ({ writeText: async () => undefined })),
    includeContext: overrides.includeContext ?? (() => true),
    logger: overrides.logger,
  })
}

/** 让微任务与流读取各跑一轮。 */
export async function flush(times = 4): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
}

/** 把控制器推进到 preview：ready + delta + done。 */
export async function driveToPreview(
  controller: ClientController,
  stream: ControlledStream,
  text = '优化后的正文',
  done: Record<string, unknown> = { type: 'done', elapsedMs: 1234 },
): Promise<void> {
  stream.pushLine({ type: 'ready' })
  await flush(1)
  stream.pushLine({ type: 'delta', text })
  stream.pushLine(done)
  stream.close()
  await controller.settled()
  await flush(1)
}
