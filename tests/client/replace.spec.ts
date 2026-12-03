/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 替换与 draftRev 冲突的二次确认（规格 0004 C6、AC-0004-29 ~ AC-0004-32）。
 */
import { describe, expect, it } from 'vitest'

import {
  createController,
  createFetchStub,
  createInputFixture,
  driveToPreview,
} from './harness'

describe('写回与确认', () => {
  it('AC-0004-29 替换：draftRev 未变时 setDraft 恰一次，内容为结果正文', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '最终正文')

    controller.replace(input.face, input.actions)
    expect(input.setDraftCalls).toEqual(['最终正文'])
    expect(controller.getSnapshot()?.phase).toBe('applied')
    controller.dispose()
  })

  it('AC-0004-30 替换：成功后原草稿入栈，相位为已应用', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture('原始草稿')
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '优化结果')

    controller.replace(input.face, input.actions)
    const entries = controller.getUndoEntries()
    expect(entries.length).toBe(1)
    expect(entries[0]?.draft).toBe('原始草稿')
    expect(controller.getSnapshot()?.phase).toBe('applied')
    controller.dispose()
  })

  it('AC-0004-31 冲突：draftRev 已变时二次确认前 setDraft 计数为 0', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream)

    input.face.draftRev += 1
    controller.syncInput(input.face)
    controller.replace(input.face, input.actions)

    expect(controller.getConfirm()).toBe('replace')
    expect(input.setDraftCalls).toEqual([])
    expect(controller.getSnapshot()?.phase).toBe('preview')

    // 挂起确认后草稿内容再变：预览丢弃、确认一并清空，不会在 idle 上残留确认条。
    input.face.draft = '冲突期间又改了内容'
    input.face.draftRev += 1
    controller.syncInput(input.face)
    expect(controller.getConfirm()).toBeNull()
    expect(controller.getSnapshot()?.phase).toBe('idle')
    controller.dispose()
  })

  it('AC-0004-32 冲突：确认后写回并入栈；放弃确认则停留 preview、不写草稿', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '确认后的正文')

    input.face.draftRev += 1
    controller.syncInput(input.face)
    controller.replace(input.face, input.actions)
    controller.cancelConfirm()
    expect(controller.getSnapshot()?.phase).toBe('preview')
    expect(input.setDraftCalls).toEqual([])
    expect(input.face.draft).toBe('把这段话润色一下')

    controller.replace(input.face, input.actions)
    controller.confirmReplace(input.face, input.actions)
    expect(input.setDraftCalls).toEqual(['确认后的正文'])
    expect(controller.getSnapshot()?.phase).toBe('applied')
    expect(controller.getUndoEntries()[0]?.draft).toBe('把这段话润色一下')
    controller.dispose()
  })
})
