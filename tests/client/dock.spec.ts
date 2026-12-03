/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 结果坞：在飞提示、用量三态、模型名/耗时、模板回落与降级、复制与丢弃
 * （规格 0004 C4、AC-0004-15 ~ AC-0004-16、AC-0004-23 ~ AC-0004-28、AC-0004-48 ~ AC-0004-50）。
 */
import { describe, expect, it } from 'vitest'

import { buildButtonView, buildDockView } from '../../src/client/views'
import {
  createController,
  createFetchStub,
  createInputFixture,
  driveToPreview,
  t,
  zhT,
} from './harness'

describe('坞视图', () => {
  it('AC-0004-15 在飞：streaming 中触发键禁用，tooltip 为「优化进行中」', () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    const ready = buildButtonView({ verdict: controller.canOptimize(input.face), phase: 'idle', t: zhT })
    expect(ready.disabled).toBe(false)

    controller.optimize(input.face)
    const view = buildButtonView({
      verdict: controller.canOptimize(input.face),
      phase: controller.getSnapshot()?.phase ?? 'idle',
      t: zhT,
    })
    expect(view.disabled).toBe(true)
    expect(view.tooltip).toBe(t('ui.inFlightTip'))
    expect(view.tooltip).toBe('优化进行中')
    controller.dispose()
  })

  it('AC-0004-16 在飞：streaming 中 submit() 调用次数为 0', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream)
    controller.replace(input.face, input.actions)
    controller.undo(input.face, input.actions)
    controller.cancel()

    expect(input.submitCalls()).toBe(0)
    controller.dispose()
  })

  it('AC-0004-23 用量：usage 缺字段时渲染「未提供」，且不出现 0', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '结果', { type: 'done', elapsedMs: 1 })

    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.usageVisible).toBe(true)
    expect(view.promptLabel).toBe('未提供')
    expect(view.completionLabel).toBe('未提供')
    expect([view.promptLabel, view.completionLabel]).not.toContain('0')

    // 契约 UsageCell = number | null：provider 显式传 null 也渲染「未提供」，不能渲染字符串 null。
    const snapshot = controller.getSnapshot()
    if (snapshot === undefined) throw new Error('没有快照')
    const nullSnapshot = {
      ...snapshot,
      done: { type: 'done', elapsedMs: 1, usage: { promptTokens: null, completionTokens: null } },
    } as unknown as typeof snapshot
    const nullView = buildDockView({
      snapshot: nullSnapshot,
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(nullView.promptLabel).toBe('未提供')
    expect(nullView.completionLabel).toBe('未提供')
    expect([nullView.promptLabel, nullView.completionLabel]).not.toContain('null')
    controller.dispose()
  })

  it('AC-0004-24 用量：只报一半时另一格仍是「未提供」', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'ready' })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'delta', text: '结果' })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, {
      type: 'done',
      elapsedMs: 2,
      usage: { promptTokens: 12 },
    })

    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.promptLabel).toBe('12')
    expect(view.completionLabel).toBe('未提供')
    controller.dispose()
  })

  it('AC-0004-25 用量：provider 主动报 0 时渲染 0，不补成「未提供」', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'ready' })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'delta', text: '结果' })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, {
      type: 'done',
      elapsedMs: 3,
      usage: { promptTokens: 0, completionTokens: 0 },
    })

    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.promptLabel).toBe('0')
    expect(view.completionLabel).toBe('0')
    controller.dispose()
  })

  it('AC-0004-26 用量：头部显示模型名与 elapsedMs（毫秒）', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    stream.pushLine({ type: 'ready' })
    stream.pushLine({
      type: 'meta',
      provider: 'test',
      model: 'gpt-test',
      route: { source: 'settings' },
    })
    stream.pushLine({ type: 'delta', text: '结果' })
    stream.pushLine({ type: 'done', elapsedMs: 4321 })
    stream.close()
    await controller.settled()

    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.modelName).toBe('gpt-test')
    expect(view.elapsedLabel).toBe('4321ms')
    expect(view.headerText).toContain('gpt-test')
    expect(view.headerText).toContain('4321ms')
    controller.dispose()
  })

  it('AC-0004-27 模板回落：templateFallback 的提示用词', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'ready' })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, {
      type: 'meta',
      provider: 'test',
      model: 'm',
      route: { source: 'settings' },
      templateFallback: true,
    })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'delta', text: '结果' })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'done', elapsedMs: 1 })

    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    const notice = view.notices.find((text) => text.includes('模板回落'))
    expect(notice).toBeDefined()
    expect(view.notices.some((text) => text.includes('降级'))).toBe(false)
    controller.dispose()
  })

  it('AC-0004-28 降级：route.degraded 提示「已改用 X」，措辞与回落提示不同', () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'ready' })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, {
      type: 'meta',
      provider: 'test',
      model: 'backup-model',
      route: { source: 'fallback', degraded: true, degradedReason: 'settings-model-unavailable' },
    })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'delta', text: '结果' })
    controller.ingest(controller.getSnapshot()?.seq ?? 0, { type: 'done', elapsedMs: 1 })

    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    const degraded = view.notices.find((text) => text.includes('已改用 backup-model'))
    expect(degraded).toBeDefined()
    expect(degraded).not.toBe(t('notice.template-fallback'))
    controller.dispose()
  })

  it('AC-0004-48 复制：写剪贴板成功有可判定结果并提示已复制', async () => {
    const written: string[] = []
    const stub = createFetchStub()
    const controller = createController({
      fetch: stub.fetch,
      clipboard: () => ({ writeText: async (text: string) => { written.push(text) } }),
    })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '要复制的结果')

    const result = await controller.copy()
    expect(result).toBe(true)
    expect(written).toEqual(['要复制的结果'])
    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.notices).toContain(t('notice.copied'))
    controller.dispose()
  })

  it('AC-0004-49 复制：剪贴板拒绝时提示 copy-failed，停留 preview', async () => {
    const stub = createFetchStub()
    const controller = createController({
      fetch: stub.fetch,
      clipboard: () => ({ writeText: async () => { throw new Error('denied') } }),
    })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream, '复制不了的结果')

    const result = await controller.copy()
    expect(result).toBe(false)
    expect(controller.getSnapshot()?.phase).toBe('preview')
    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.notices).toContain(t('notice.copy-failed'))
    controller.dispose()
  })

  it('AC-0004-50 丢弃：清空坞、回 idle，不写草稿', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    const stream = stub.streams[0]
    if (stream === undefined) throw new Error('没有 optimize 流')
    await driveToPreview(controller, stream)

    controller.discard()
    expect(controller.getSnapshot()).toBeUndefined()
    expect(input.face.draft).toBe('把这段话润色一下')
    expect(input.setDraftCalls).toEqual([])
    const view = buildDockView({
      snapshot: controller.getSnapshot(),
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.visible).toBe(false)
    controller.dispose()
  })
})
