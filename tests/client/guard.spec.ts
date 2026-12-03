/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 按钮六种守卫（规格 0004 C2、AC-0004-04 ~ AC-0004-12）。
 */
import { describe, expect, it } from 'vitest'

import { evaluateGuard } from '../../src/client/guard'
import { toInputFace } from '../../src/client/panel'
import { buildButtonView } from '../../src/client/views'
import { en, zh } from '../../src/client/locales'
import { ROUTES } from '../../contracts/routes'
import { probeTemplates } from '../../src/client/transport'
import {
  createController,
  createFetchStub,
  createInputFixture,
  t,
  zhT,
} from './harness'

const FULL_DRAFT = '把这段话润色一下'

describe('按钮六种守卫', () => {
  it('AC-0004-04 守卫：草稿 trim 后为空且无附件 → empty', () => {
    expect(evaluateGuard({
      draft: '   \n\t ',
      draftRev: 1,
      attachmentCount: 0,
      hasCommandChip: false,
      inFlight: false,
      routeReady: true,
    })).toEqual({ ok: false, reason: 'empty' })
  })

  it('AC-0004-05 守卫：草稿为空但带附件 → attachment-only', () => {
    expect(evaluateGuard({
      draft: '  ',
      draftRev: 1,
      attachmentCount: 2,
      hasCommandChip: false,
      inFlight: false,
      routeReady: true,
    })).toEqual({ ok: false, reason: 'attachment-only' })
  })

  it('AC-0004-06 守卫：20000 码点放行，20001 码点 too-long', () => {
    const base = {
      draftRev: 1,
      attachmentCount: 0,
      hasCommandChip: false,
      inFlight: false,
      routeReady: true,
    }
    expect(evaluateGuard({ ...base, draft: 'a'.repeat(20000) })).toEqual({ ok: true })
    expect(evaluateGuard({ ...base, draft: 'a'.repeat(20001) }))
      .toEqual({ ok: false, reason: 'too-long' })
  })

  it('AC-0004-07 守卫：30000 个 emoji 按码点计数被拒', () => {
    const draft = '😀'.repeat(30000)
    expect([...draft].length).toBe(30000)
    expect(evaluateGuard({
      draft,
      draftRev: 1,
      attachmentCount: 0,
      hasCommandChip: false,
      inFlight: false,
      routeReady: true,
    })).toEqual({ ok: false, reason: 'too-long' })
  })

  it('AC-0004-08 守卫：首个 occurrence 是命令 chip → command-chip', () => {
    expect(evaluateGuard({
      draft: FULL_DRAFT,
      draftRev: 1,
      attachmentCount: 0,
      hasCommandChip: true,
      inFlight: false,
      routeReady: true,
    })).toEqual({ ok: false, reason: 'command-chip' })
  })

  it('AC-0004-08 守卫：occurrences 映射到 hasCommandChip，offset 0 命中、>0 与空数组不命中', () => {
    const base = {
      draft: '/compact 帮我润色',
      draftRev: 1,
      attachmentCount: 0,
      inFlight: false,
      routeReady: true,
    }

    const atStart = toInputFace({ draft: base.draft, draftRev: 1, occurrences: [{ offset: 0 }] })
    expect(atStart.hasCommandChip).toBe(true)
    expect(evaluateGuard({ ...base, hasCommandChip: atStart.hasCommandChip }))
      .toEqual({ ok: false, reason: 'command-chip' })

    const later = toInputFace({ draft: base.draft, draftRev: 1, occurrences: [{ offset: 9 }] })
    expect(later.hasCommandChip).toBe(false)
    expect(evaluateGuard({ ...base, hasCommandChip: later.hasCommandChip })).toEqual({ ok: true })

    const empty = toInputFace({ draft: base.draft, draftRev: 1, occurrences: [] })
    expect(empty.hasCommandChip).toBe(false)
    expect(evaluateGuard({ ...base, hasCommandChip: empty.hasCommandChip })).toEqual({ ok: true })
  })

  it('AC-0004-09 守卫：同会话已有未完成请求 → in-flight 且不再发请求', () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture(FULL_DRAFT)

    controller.optimize(input.face)
    expect(stub.calls.map((call) => call.url)).toEqual([ROUTES.optimize])

    controller.optimize(input.face)
    expect(stub.calls.length).toBe(1)
    expect(controller.canOptimize(input.face)).toEqual({ ok: false, reason: 'in-flight' })
  })

  it('AC-0004-10 守卫：模板探活非 2xx → unavailable 且不发 optimize 请求', async () => {
    const stub = createFetchStub({ templatesStatus: 503 })
    expect(await probeTemplates(stub.fetch)).toBe(false)

    const controller = createController({ fetch: stub.fetch })
    controller.setRouteReady(false)
    const input = createInputFixture(FULL_DRAFT)
    controller.optimize(input.face)

    expect(stub.calls.map((call) => call.url)).toEqual([ROUTES.templates])
    expect(controller.canOptimize(input.face)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('AC-0004-11 守卫：六种拒绝都不发 optimize 请求', () => {
    const cases: Array<{ name: string; draft: string; options?: { attachments?: number; commandChip?: boolean }; routeReady?: boolean; inflight?: boolean }> = [
      { name: 'empty', draft: '   ' },
      { name: 'too-long', draft: 'x'.repeat(20001) },
      { name: 'attachment-only', draft: '', options: { attachments: 1 } },
      { name: 'command-chip', draft: FULL_DRAFT, options: { commandChip: true } },
      { name: 'in-flight', draft: FULL_DRAFT, inflight: true },
      { name: 'unavailable', draft: FULL_DRAFT, routeReady: false },
    ]

    for (const item of cases) {
      const stub = createFetchStub()
      const controller = createController({ fetch: stub.fetch })
      if (item.routeReady === false) controller.setRouteReady(false)
      const input = createInputFixture(item.draft, item.options)
      if (item.inflight === true) controller.optimize(input.face)
      const before = stub.calls.length
      controller.optimize(input.face)
      expect(stub.calls.length, item.name).toBe(before)
    }
  })

  it('AC-0004-12 守卫：六种拒绝文案两两不同，中英两套均非空', () => {
    const reasons = ['empty', 'too-long', 'attachment-only', 'command-chip', 'in-flight', 'unavailable'] as const
    for (const dictionary of [zh, en]) {
      const texts = reasons.map((reason) => dictionary[`guard.${reason}`])
      for (const text of texts) expect(text?.length ?? 0).toBeGreaterThan(0)
      expect(new Set(texts).size).toBe(reasons.length)
    }
    expect(t('guard.empty')).not.toBe(t('guard.too-long'))

    const tooltips = reasons.map((reason) =>
      buildButtonView({ verdict: { ok: false, reason }, phase: 'idle', t: zhT }).tooltip,
    )
    expect(new Set(tooltips).size).toBe(reasons.length)
    expect(tooltips.every((text) => text.length > 0)).toBe(true)
  })
})
