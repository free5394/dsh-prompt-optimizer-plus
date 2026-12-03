/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 隐私与副作用约束：AC-0002-27（无 fs / http / fetch / 落盘）、AC-0002-28（日志无正文）。
 * 这是静态断言 + 日志断言：引擎不许有任何出站能力，日志也不许带草稿原文。
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONFIG_DEFAULTS } from '../../../contracts/config'
import { createEngine, type EngineHost } from '../../../src/host/engine'
import type { LlmChunk } from '../../../src/host/engine/invoke'
import type { ModelCatalog } from '../../../src/host/engine/route'

const ENGINE_DIR = join(import.meta.dirname, '../../../src/host/engine')

async function* fakeStream(): AsyncIterable<LlmChunk> {
  yield { type: 'text-delta', text: '输出' }
}

function engineSources(): { name: string; text: string }[] {
  return readdirSync(ENGINE_DIR)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => ({ name, text: readFileSync(join(ENGINE_DIR, name), 'utf8') }))
}

describe('AC-0002-27 引擎没有出站与落盘能力', () => {
  it('不 import fs / http / https / net / child_process', () => {
    const forbidden = /from\s+'node:(fs|http|https|net|child_process|dgram)'|require\('node:(fs|http|https|net)'\)/
    for (const { name, text } of engineSources()) {
      expect(`${name}: ${String(forbidden.test(text))}`).toBe(`${name}: false`)
    }
  })

  it('不调用 fetch / XMLHttpRequest', () => {
    for (const { name, text } of engineSources()) {
      expect({ name, hit: /\bfetch\s*\(|XMLHttpRequest/.test(text) }).toEqual({ name, hit: false })
    }
  })

  it('正文只在内存里流转：没有任何写文件调用', () => {
    for (const { name, text } of engineSources()) {
      expect({ name, hit: /writeFile|createWriteStream|appendFile|mkdirSync/.test(text) }).toEqual({
        name,
        hit: false,
      })
    }
  })
})

describe('AC-0002-28 日志不带正文', () => {
  it('默认日志只出现 provider/model/长度/模板语义，不出现草稿原文', async () => {
    const logs: string[] = []
    const models: ModelCatalog = {
      defaultRoute: () => ({ provider: 'p', model: 'm' }),
      isAvailable: () => true,
      isTextModel: () => true,
      contextWindow: () => 100_000,
      reasoningEfforts: () => ['lowest'],
    }
    const ctx: EngineHost = { llm: { stream: fakeStream }, models }
    const draft = '这是绝不能出现在日志里的草稿原文-SECRET-9f3a'
    const engine = createEngine({
      ctx,
      readConfig: () => ({ ...CONFIG_DEFAULTS, debugLog: true }),
      log: (line) => logs.push(line),
    })

    for await (const _ of engine.optimizeStream({ draft }, new AbortController().signal)) void _

    expect(logs.length).toBeGreaterThan(0)
    for (const line of logs) expect(line).not.toContain('SECRET-9f3a')
  })
})