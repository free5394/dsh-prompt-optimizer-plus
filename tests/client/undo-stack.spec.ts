/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 撤回栈：N=10 / 单条 20000 / 10 分钟 TTL / sessionStorage / 按会话分键 / 降级
 * （规格 0004 C7、AC-0004-33 ~ AC-0004-43）。
 */
import { describe, expect, it } from 'vitest'

import { UndoStack } from '../../src/client/undo-stack'
import { undoStorageKey } from '../../src/client/types'
import type { UndoEntry } from '../../src/client/types'
import { buildDockView } from '../../src/client/views'
import {
  createController,
  createFetchStub,
  createInputFixture,
  createMemoryStorage,
  driveToPreview,
  t,
  zhT,
} from './harness'

const NOW = 1_700_000_000_000

function entry(seq: number, draft = `草稿-${seq}`, replacedAt = NOW): UndoEntry {
  return { seq, sessionId: 'session-test', draft, draftRev: seq, replacedAt }
}

describe('撤回栈', () => {
  it('AC-0004-33 栈上限 10：第 11 次入栈丢最旧', () => {
    const stack = new UndoStack({ sessionId: 'session-test', storage: createMemoryStorage(), now: () => NOW })
    for (let index = 1; index <= 11; index += 1) stack.push(entry(index))
    const entries = stack.list()
    expect(entries.length).toBe(10)
    expect(entries.map((item) => item.seq)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(stack.top()?.seq).toBe(11)
  })

  it('AC-0004-34 单条超过 20000 码点不入栈、不抛错，栈长不变', () => {
    const stack = new UndoStack({ sessionId: 'session-test', storage: createMemoryStorage(), now: () => NOW })
    stack.push(entry(1, 'ok'))
    expect(() => stack.push(entry(2, 'x'.repeat(20001)))).not.toThrow()
    expect(stack.size()).toBe(1)
    expect(stack.top()?.seq).toBe(1)
  })

  it('AC-0004-35 撤回还原草稿、出栈一条、相位回 idle', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture('原草稿')
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '新草稿')
    controller.replace(input.face, input.actions)
    controller.syncInput(input.face)

    controller.undo(input.face, input.actions)
    expect(input.face.draft).toBe('原草稿')
    expect(controller.getUndoEntries().length).toBe(0)
    expect(controller.getSnapshot()?.phase).toBe('idle')
    controller.dispose()
  })

  it('AC-0004-36 撤回前 draftRev 不一致：需二次确认，否则不还原', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture('原草稿')
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '新草稿')
    controller.replace(input.face, input.actions)
    controller.syncInput(input.face)

    input.face.draft = '用户又改了'
    input.face.draftRev += 1
    controller.syncInput(input.face)
    const writes = input.setDraftCalls.length

    controller.undo(input.face, input.actions)
    expect(controller.getConfirm()).toBe('undo')
    expect(input.setDraftCalls.length).toBe(writes)
    expect(input.face.draft).toBe('用户又改了')

    controller.confirmUndo(input.face, input.actions)
    expect(input.face.draft).toBe('原草稿')
    expect(controller.getUndoEntries().length).toBe(0)
    controller.dispose()
  })

  it('AC-0004-37 栈空不渲染撤回条', () => {
    const view = buildDockView({
      snapshot: { seq: 1, sessionId: 's', phase: 'applied', draftAtStart: 'a', draftRevAtStart: 1, includeContext: true, text: '' },
      undoCount: 0,
      confirm: null,
      elapsedMs: undefined,
      t: zhT,
    })
    expect(view.undoVisible).toBe(false)
    expect(view.undoLabel).toBe(t('ui.undo'))
  })

  it('AC-0004-38 两个 sessionId 的栈互不可见、互不覆盖', () => {
    const storage = createMemoryStorage()
    const a = new UndoStack({ sessionId: 'session-a', storage, now: () => NOW })
    const b = new UndoStack({ sessionId: 'session-b', storage, now: () => NOW })
    a.push({ ...entry(1), sessionId: 'session-a' })
    expect(a.size()).toBe(1)
    expect(b.size()).toBe(0)

    b.push({ ...entry(2), sessionId: 'session-b' })
    expect(a.list().map((item) => item.seq)).toEqual([1])
    expect(b.list().map((item) => item.seq)).toEqual([2])
  })

  it('AC-0004-39 写入键为 dsh-prompt-optimizer.undo.v1:<sid>', () => {
    const storage = createMemoryStorage()
    const stack = new UndoStack({ sessionId: 'session-42', storage, now: () => NOW })
    stack.push({ ...entry(1), sessionId: 'session-42' })
    expect(undoStorageKey('session-42')).toBe('dsh-prompt-optimizer.undo.v1:session-42')
    expect([...storage.data.keys()]).toEqual(['dsh-prompt-optimizer.undo.v1:session-42'])
    const payload = JSON.parse(storage.data.get('dsh-prompt-optimizer.undo.v1:session-42') ?? '{}')
    expect(payload.version).toBe(1)
    expect(payload.entries.length).toBe(1)
  })

  it('AC-0004-40 10 分钟内重载：栈内容与顺序一致，可撤回', () => {
    const storage = createMemoryStorage()
    const first = new UndoStack({ sessionId: 'session-test', storage, now: () => NOW })
    first.push(entry(1, '第一份'))
    first.push(entry(2, '第二份'))

    const reloaded = new UndoStack({ sessionId: 'session-test', storage, now: () => NOW + 1000 })
    expect(reloaded.list().map((item) => item.draft)).toEqual(['第一份', '第二份'])
    expect(reloaded.top()?.draft).toBe('第二份')

    const input = createInputFixture('当前草稿')
    const controller = createController({ storage, now: () => NOW + 1000 })
    controller.undo(input.face, input.actions)
    controller.confirmUndo(input.face, input.actions)
    expect(input.face.draft).toBe('第二份')
  })

  it('AC-0004-41 replacedAt 超过 10 分钟：读时剔除', () => {
    const storage = createMemoryStorage()
    const stack = new UndoStack({ sessionId: 'session-test', storage, now: () => NOW })
    stack.push(entry(1, '十分钟内'))
    expect(stack.size()).toBe(1)

    const expired = new UndoStack({
      sessionId: 'session-test',
      storage,
      now: () => NOW + 600_001,
    })
    expect(expired.size()).toBe(0)
  })

  it('AC-0004-42 坏 JSON / version 不符：删键重来，不抛错', () => {
    const badJson = createMemoryStorage({ 'dsh-prompt-optimizer.undo.v1:session-test': '{oops' })
    expect(() => new UndoStack({ sessionId: 'session-test', storage: badJson, now: () => NOW })).not.toThrow()
    expect(badJson.data.size).toBe(0)

    const badVersion = createMemoryStorage({
      'dsh-prompt-optimizer.undo.v1:session-test': JSON.stringify({ version: 2, entries: [entry(1)] }),
    })
    const stack = new UndoStack({ sessionId: 'session-test', storage: badVersion, now: () => NOW })
    expect(stack.size()).toBe(0)
    expect(badVersion.data.size).toBe(0)
  })

  it('AC-0004-43 写入配额异常：内存栈可用、不弹错、按钮可点', async () => {
    const storage = createMemoryStorage()
    storage.failWrites = true
    const stack = new UndoStack({ sessionId: 'session-test', storage, now: () => NOW })
    expect(() => stack.push(entry(1))).not.toThrow()
    expect(stack.isDegraded()).toBe(true)
    expect(stack.size()).toBe(1)

    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch, storage })
    const input = createInputFixture('原草稿')
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '结果')
    expect(() => controller.replace(input.face, input.actions)).not.toThrow()
    controller.undo(input.face, input.actions)
    expect(input.face.draft).toBe('原草稿')
    controller.dispose()
  })
})
