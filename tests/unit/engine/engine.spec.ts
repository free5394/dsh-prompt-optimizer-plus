/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 引擎门面：AC-0002-29（改配置立即生效，不缓存）与门面的基本接线。
 */

import { describe, expect, it, vi } from 'vitest'
import { CONFIG_DEFAULTS, type Config } from '../../../contracts/config'
import { createEngine, type EngineHost } from '../../../src/host/engine'
import type { LlmCall, LlmChunk } from '../../../src/host/engine/invoke'
import type { ModelCatalog } from '../../../src/host/engine/route'

function host(overrides: Partial<ModelCatalog> = {}): { host: EngineHost; calls: LlmCall[] } {
  const calls: LlmCall[] = []
  const models: ModelCatalog = {
    defaultRoute: () => ({ provider: 'host', model: 'default' }),
    isAvailable: () => true,
    isTextModel: () => true,
    contextWindow: () => 200_000,
    reasoningEfforts: () => ['lowest', 'low', 'medium'],
    ...overrides,
  }

  async function* stream(call: LlmCall): AsyncIterable<LlmChunk> {
    calls.push(call)
    yield { type: 'text-delta', text: '优化结果' }
    yield { type: 'finish', reason: 'stop' }
  }

  const ctx: EngineHost = { llm: { stream }, models }
  return { host: ctx, calls }
}

async function drain(iterable: AsyncIterable<unknown>): Promise<void> {
  for await (const _ of iterable) void _
}

describe('AC-0002-29 配置每次现读', () => {
  it('两次调用之间改温度，第二次立即用新值', async () => {
    const { host: ctx, calls } = host()
    let config: Config = { ...CONFIG_DEFAULTS }
    const engine = createEngine({ ctx, readConfig: () => config })
    const signal = new AbortController().signal

    await drain(engine.optimizeStream({ draft: '第一版' }, signal))
    config = { ...config, temperature: 1.4 }
    await drain(engine.optimizeStream({ draft: '第二版' }, signal))

    expect(calls).toHaveLength(2)
    expect(calls[0]!.temperature).toBe(CONFIG_DEFAULTS.temperature)
    expect(calls[1]!.temperature).toBe(1.4)
  })

  it('每次调用都重新读配置函数，不缓存返回值', async () => {
    const { host: ctx } = host()
    const readConfig = vi.fn(() => ({ ...CONFIG_DEFAULTS }))
    const engine = createEngine({ ctx, readConfig })
    const signal = new AbortController().signal

    await drain(engine.optimizeStream({ draft: 'a' }, signal))
    await drain(engine.optimizeStream({ draft: 'b' }, signal))

    expect(readConfig).toHaveBeenCalledTimes(2)
  })
})

describe('门面接线', () => {
  it('列出对外暴露的模板（14 条，两家族齐全）', () => {
    const { host: ctx } = host()
    const engine = createEngine({ ctx, readConfig: () => ({ ...CONFIG_DEFAULTS }) })
    const templates = engine.listTemplates()
    expect(templates).toHaveLength(14)
    expect(new Set(templates.map((t) => t.family))).toEqual(new Set(['optimize', 'user-optimize']))
  })

  it('没有可用路由时发一条 E_NO_ROUTE，不调用宿主', async () => {
    const { host: ctx, calls } = host({ defaultRoute: () => null })
    const engine = createEngine({ ctx, readConfig: () => ({ ...CONFIG_DEFAULTS }) })

    const events: unknown[] = []
    for await (const e of engine.optimizeStream({ draft: 'x' }, new AbortController().signal)) events.push(e)

    expect(calls).toHaveLength(0)
    expect(events).toEqual([{ type: 'error', code: 'E_NO_ROUTE', message: expect.any(String) }])
  })

  it('先发 meta 再发 delta，最终 done', async () => {
    const { host: ctx } = host()
    const engine = createEngine({ ctx, readConfig: () => ({ ...CONFIG_DEFAULTS }) })

    const types: string[] = []
    for await (const e of engine.optimizeStream({ draft: '草稿' }, new AbortController().signal)) types.push(e.type)

    expect(types[0]).toBe('meta')
    expect(types.at(-1)).toBe('done')
  })
})