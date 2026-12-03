/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 请求体、NDJSON 消费、解析失败与零遥测
 * （规格 0004 C8/C9、AC-0004-55、AC-0004-56、AC-0004-59）。
 */
import { describe, expect, it } from 'vitest'

import { ROUTES } from '../../contracts/routes'
import { StreamParseError, probeTemplates, readNdjson } from '../../src/client/transport'
import {
  createController,
  createFetchStub,
  createInputFixture,
  ControlledStream,
  flush,
  staticResponse,
  t,
  zhT,
} from './harness'
import { buildDockView } from '../../src/client/views'

describe('请求与响应', () => {
  it('AC-0004-55 请求体：只含四键，不含 provider/model', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face, { includeContext: false })
    await flush(1)

    const call = stub.calls[0]
    expect(call?.url).toBe(ROUTES.optimize)
    expect(Object.keys(call?.body ?? {}).toSorted()).toEqual(['draft', 'draftRev', 'includeContext', 'sessionId'])
    expect(call?.body).not.toHaveProperty('provider')
    expect(call?.body).not.toHaveProperty('model')
    expect(call?.body).toMatchObject({
      draft: '把这段话润色一下',
      draftRev: 7,
      includeContext: false,
      sessionId: 'session-test',
    })
    controller.dispose()
  })

  it('AC-0004-56 流解析：单行 JSON 解析失败 → error 态、提示 stream-broken、不进码表', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    stub.streams[0]?.pushLine({ type: 'ready' })
    stub.streams[0]?.pushLine({ type: 'delta', text: '已收到的内容' })
    stub.streams[0]?.push('这不是 JSON\n')
    stub.streams[0]?.close()
    await controller.settled()

    const snapshot = controller.getSnapshot()
    expect(snapshot?.phase).toBe('error')
    expect(snapshot?.error?.code).toBe('stream-broken')
    expect(snapshot?.text).toBe('')
    expect(snapshot?.notice).toBe('stream-broken')
    const view = buildDockView({
      snapshot,
      undoCount: 0,
      confirm: null,
      elapsedMs: controller.elapsedMs(),
      t: zhT,
    })
    expect(view.errorText).toBe(t('notice.stream-broken'))
    controller.dispose()
  })

  it('AC-0004-56 流解析：半行（无换行）收尾也按解析失败处理', async () => {
    const stream = new ControlledStream()
    stream.push('{"type":"delta","text":"半截"}')
    stream.close()
    await expect(readNdjson(staticResponse('', 200), () => undefined)).resolves.toBeUndefined()
    await expect(readNdjson({ ok: true, status: 200, body: stream }, () => undefined))
      .rejects.toBeInstanceOf(StreamParseError)
  })

  it('AC-0004-56 流解析：非 2xx 响应按网络失败处理，不写草稿', async () => {
    const stub = createFetchStub({ optimizeStatus: 503 })
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    await flush(3)
    expect(controller.getSnapshot()?.phase).toBe('error')
    expect(input.face.draft).toBe('把这段话润色一下')
    expect(input.setDraftCalls).toEqual([])
    controller.dispose()
  })

  it('AC-0004-59 零遥测：只向 optimize / cancel / templates 三条路由发请求', async () => {
    const stub = createFetchStub()
    const controller = createController({ fetch: stub.fetch })
    const input = createInputFixture()
    controller.optimize(input.face)
    controller.cancel()
    await flush(2)

    const allowed = new Set<string>(Object.values(ROUTES))
    const urls = new Set(stub.calls.map((call) => call.url))
    for (const url of urls) expect(allowed.has(url), url).toBe(true)
    expect(urls.has(ROUTES.optimize)).toBe(true)
    expect(urls.has(ROUTES.cancel)).toBe(true)

    const probe = createFetchStub()
    await probeTemplates(probe.fetch)
    expect(probe.calls.map((call) => call.url)).toEqual([ROUTES.templates])
    controller.dispose()
  })

  it('NDJSON：空行跳过、未知事件忽略、分片行可拼接', async () => {
    const stream = new ControlledStream()
    const events: string[] = []
    const pending = readNdjson({ ok: true, status: 200, body: stream }, (event) => {
      events.push(event.type)
    })
    stream.push('\n\n')
    stream.push('{"type":"ready"}\n')
    stream.push('{"type":"future","x":1}\n')
    stream.push('{"type":"del')
    stream.push('ta","text":"好"}\n')
    stream.close()
    await pending
    expect(events).toEqual(['ready', 'delta'])
  })
})
