/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 五态状态机、流式拼接、取消、重试与「草稿永不被失败路径改写」
 * （规格 0004 C3、AC-0004-13 ~ AC-0004-14、AC-0004-17 ~ AC-0004-22、
 * AC-0004-44 ~ AC-0004-47、AC-0004-51 ~ AC-0004-54）。
 */
import { describe, expect, it } from 'vitest'

import { ERROR_CODES } from '../../contracts/error-codes'
import { buildDockView } from '../../src/client/views'
import {
  createController,
  createFetchStub,
  createInputFixture,
  driveToPreview,
  flush,
  t,
  zhT,
} from './harness'

describe('五态迁移与增量拼接', () => {
  it('AC-0004-13 状态机：ready 立即进入 streaming，不等 delta', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    expect(controller.getSnapshot()?.phase).toBe('streaming')

    stub.streams[0]?.pushLine({ type: 'ready' })
    await flush(1)
    const snapshot = controller.getSnapshot()
    expect(snapshot?.phase).toBe('streaming')
    expect(snapshot?.text).toBe('')
    controller.dispose()
  })

  it('AC-0004-14 流式：delta 按到达顺序拼接，跨分片的半行不丢段', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')

    stream.push('{"type":"delta","te')
    stream.push('xt":"你好"}\n{"type":"delta","text":"，世界"}\n')
    await flush(2)
    expect(controller.getSnapshot()?.text).toBe('你好，世界')
    expect(controller.getSnapshot()?.phase).toBe('streaming')
    controller.dispose()
  })

  it('AC-0004-20 状态机：done 且正文非空 → preview，正文与 done 一致', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '优化后的正文')

    const snapshot = controller.getSnapshot()
    expect(snapshot?.phase).toBe('preview')
    expect(snapshot?.text).toBe('优化后的正文')
    expect(snapshot?.done?.elapsedMs).toBe(1234)
    controller.dispose()
  })

  it('AC-0004-21 空产出：done 但正文为空/纯空白 → error + E_EMPTY_OUTPUT', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    stream.pushLine({ type: 'ready' })
    stream.pushLine({ type: 'delta', text: '   \n' })
    stream.pushLine({ type: 'done', elapsedMs: 10 })
    stream.close()
    await controller.settled()

    const snapshot = controller.getSnapshot()
    expect(snapshot?.phase).toBe('error')
    expect(snapshot?.error?.code).toBe('E_EMPTY_OUTPUT')
    expect(snapshot?.text).toBe('')
    expect(input.face.draft).toBe('把这段话润色一下')
    expect(input.setDraftCalls).toEqual([])
    controller.dispose()
  })

  it('AC-0004-22 错误：error 事件 → error 态，码与文案对表', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    stream.pushLine({ type: 'ready' })
    stream.pushLine({ type: 'error', code: 'E_RATE_LIMIT', message: 'too many' })
    stream.close()
    await controller.settled()

    expect(controller.getSnapshot()?.phase).toBe('error')
    expect(controller.getSnapshot()?.error?.code).toBe('E_RATE_LIMIT')
    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.errorText).toBe(t('error.E_RATE_LIMIT'))
    controller.dispose()
  })

  it('AC-0004-17 取消：正文清空、坞无残留、不写草稿', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    stream.pushLine({ type: 'ready' })
    stream.pushLine({ type: 'delta', text: '半截内容' })
    await flush(1)
    expect(controller.getSnapshot()?.text).toBe('半截内容')

    controller.cancel()
    await flush(1)
    const snapshot = controller.getSnapshot()
    expect(snapshot?.text).toBe('')
    const view = buildDockView({
      snapshot,
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.streamText).toBe('')
    expect(input.face.draft).toBe('把这段话润色一下')
    expect(input.setDraftCalls).toEqual([])
    controller.dispose()
  })

  it('AC-0004-18 取消：进入 error 态，码为 E_CANCELLED', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    controller.cancel()
    expect(controller.getSnapshot()?.phase).toBe('error')
    expect(controller.getSnapshot()?.error?.code).toBe('E_CANCELLED')
    await flush(1)
    expect(stub.calls.map((call) => call.url)).toContain('/prompt-optimizer-plus/cancel')
    controller.dispose()
  })

  it('AC-0004-19 取消：迟到的 delta 不渲染、不改相位', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    stream.pushLine({ type: 'ready' })
    controller.cancel()
    stream.pushLine({ type: 'delta', text: '迟到的内容' })
    stream.pushLine({ type: 'done', elapsedMs: 5 })
    await flush(2)

    expect(controller.getSnapshot()?.phase).toBe('error')
    expect(controller.getSnapshot()?.text).toBe('')
    controller.dispose()
  })

  it('AC-0004-44 外部修改：preview 中草稿被改 → idle + 「草稿已变化」', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream)

    input.face.draft = '用户自己改了草稿'
    input.face.draftRev += 1
    controller.syncInput(input.face)

    expect(controller.getSnapshot()?.phase).toBe('idle')
    expect(controller.getSnapshot()?.text).toBe('')
    expect(controller.getSnapshot()?.notice).toBe('draft-changed')
    controller.dispose()
  })

  it('AC-0004-45 外部修改：setDraft 0 次，草稿保持对方值', () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'ready' })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'delta', text: '结果' })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'done', elapsedMs: 1 })

    input.face.draft = '对方改的值'
    input.face.draftRev += 1
    controller.syncInput(input.face)

    expect(input.setDraftCalls).toEqual([])
    expect(input.face.draft).toBe('对方改的值')
    expect(controller.getSnapshot()?.phase).toBe('idle')
    controller.dispose()
  })

  it('AC-0004-46 applied：编辑草稿 → idle，栈保留、还原入口可见', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '优化结果')
    controller.replace(input.face, input.actions)
    expect(controller.getSnapshot()?.phase).toBe('applied')
    controller.syncInput(input.face)

    input.face.draft = '替换后又被编辑'
    input.face.draftRev += 1
    controller.syncInput(input.face)

    expect(controller.getSnapshot()?.phase).toBe('idle')
    expect(controller.getUndoEntries().length).toBe(1)
    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: controller.getUndoEntries().length,
      confirm: controller.getConfirm(),
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.undoVisible).toBe(true)
    controller.dispose()
  })

  it('AC-0004-47 applied：发送（草稿被宿主清空）→ idle，栈保留', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '优化结果')
    controller.replace(input.face, input.actions)
    controller.syncInput(input.face)

    input.face.draft = ''
    input.face.draftRev += 1
    controller.syncInput(input.face)

    expect(controller.getSnapshot()?.phase).toBe('idle')
    expect(controller.getUndoEntries().length).toBe(1)
    controller.dispose()
  })

  it('AC-0004-51 重新生成：回 streaming，旧流 abort、seq+1', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const first = stub.streams[0]
    if (first === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, first, '第一版')
    const firstSeq = controller.getSnapshot()?.seq ?? 0
    const firstAbort = controller.getSnapshot()?.abort

    controller.regenerate()

    expect(controller.getSnapshot()?.phase).toBe('streaming')
    expect(controller.getSnapshot()?.seq).toBe(firstSeq + 1)
    expect(firstAbort?.signal.aborted).toBe(true)
    expect(stub.streams.length).toBe(2)
    controller.dispose()
  })

  it('AC-0004-52 重试：复用发起时快照，不重读设置', async () => {
    const stub = createFetchStub()
    let includeContext = true
    const controller = createController({
      fetch: stub.fetch,
      includeContext: () => includeContext,
    })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    stream.pushLine({ type: 'ready' })
    stream.pushLine({ type: 'error', code: 'E_UPSTREAM_5XX', message: 'boom' })
    stream.close()
    await controller.settled()

    includeContext = false
    input.face.draft = '重试前改过的草稿'
    input.face.draftRev += 1
    controller.retry(input.face)

    const body = stub.calls.filter((call) => call.url.endsWith('/optimize')).at(-1)?.body
    expect(body?.draft).toBe('把这段话润色一下')
    expect(body?.includeContext).toBe(true)
    expect(controller.getSnapshot()?.phase).toBe('streaming')
    controller.dispose()
  })

  it('AC-0004-53 重试：草稿已变时坞注明按发起时草稿重试', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    stream.pushLine({ type: 'error', code: 'E_TIMEOUT', message: 'timeout' })
    stream.close()
    await controller.settled()

    input.face.draft = '换过的草稿'
    input.face.draftRev += 1
    controller.retry(input.face)

    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.notices).toContain(t('notice.retried-from-snapshot'))
    controller.dispose()
  })

  it('AC-0004-54 草稿不变：全部 16 个码、网络失败、解析失败都不写草稿', async () => {
    for (const code of Object.keys(ERROR_CODES)) {
      const stub = createFetchStub()
      const controller = createController({ fetch: stub.fetch })
      const input = createInputFixture()
      controller.optimize(input.face)
      const stream = stub.streams[0]
      if (stream === undefined) throw new Error('没有 optimize 流')
      stream.pushLine({ type: 'ready' })
      stream.pushLine({ type: 'error', code, message: code })
      stream.close()
      await controller.settled()
      expect(input.face.draft, code).toBe('把这段话润色一下')
      expect(input.setDraftCalls, code).toEqual([])
      controller.dispose()
    }

    const networkStub = createFetchStub({ failNetwork: true })
    const network = createController({ fetch: networkStub.fetch })
    const networkInput = createInputFixture()
    network.optimize(networkInput.face)
    await flush(2)
    expect(network.getSnapshot()?.phase).toBe('error')
    expect(networkInput.face.draft).toBe('把这段话润色一下')
    expect(networkInput.setDraftCalls).toEqual([])

    const parseStub = createFetchStub()
    const parse = createController({ fetch: parseStub.fetch })
    const parseInput = createInputFixture()
    parse.optimize(parseInput.face)
    parseStub.streams[0]?.pushLine({ type: 'ready' })
    parseStub.streams[0]?.push('{不是 JSON}\n')
    parseStub.streams[0]?.close()
    await parse.settled()
    expect(parse.getSnapshot()?.phase).toBe('error')
    expect(parseInput.setDraftCalls).toEqual([])
    expect(parseInput.face.draft).toBe('把这段话润色一下')
    network.dispose()
    parse.dispose()
  })
})
