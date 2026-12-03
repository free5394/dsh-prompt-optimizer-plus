/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 规格 0002 的目录断言：AC-0002-01（计数）、AC-0002-02（与 vendor 逐字节一致）、
 * AC-0002-03（回退与默认）。
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  Catalog,
  DEFAULT_TEMPLATE_IDS,
  catalog,
  type TemplateResolution,
} from '../../../src/host/engine/catalog'
import type { CatalogEntry } from '../../../src/host/template-catalog.generated'

const REPO_ROOT = new URL('../../../', import.meta.url)

function readVendor(relPath: string): string {
  return readFileSync(new URL(relPath, REPO_ROOT), 'utf8')
}

describe('AC-0002-01 注册表计数', () => {
  it('17 个 id、34 份正文、家族 8/6/3', () => {
    const entries = catalog.ids()
    expect(entries).toHaveLength(17)

    const counts = { optimize: 0, 'user-optimize': 0, iterate: 0 }
    for (const id of entries) counts[catalog.get(id)!.family]++
    expect(counts).toEqual({ optimize: 8, 'user-optimize': 6, iterate: 3 })

    // 34 份正文 = 每个 id 两份
    const langs = entries.flatMap((id) => {
      const e = catalog.get(id)!
      return [e.content.zh, e.content.en]
    })
    expect(langs).toHaveLength(34)
  })

  it('对外列表 14 条，iterate 不在其中', () => {
    const listed = catalog.listTemplates()
    expect(listed).toHaveLength(14)
    expect(listed.some((t) => t.family === 'iterate')).toBe(false)
    expect(listed.filter((t) => t.family === 'optimize')).toHaveLength(8)
    expect(listed.filter((t) => t.family === 'user-optimize')).toHaveLength(6)
  })
})

describe('AC-0002-02 正文与 vendor 逐字节一致', () => {
  it('每份正文都能在对应上游文件里逐字找到', () => {
    for (const id of catalog.ids()) {
      const entry = catalog.get(id)!
      for (const lang of ['zh', 'en'] as const) {
        const source = readVendor(entry.sourcePaths[lang])
        const content = entry.content[lang]
        const texts = typeof content === 'string' ? [content] : content.map((m) => m.content)
        expect(texts.length).toBeGreaterThan(0)
        for (const text of texts) {
          expect(text.length).toBeGreaterThan(0)
          expect(source.includes(text)).toBe(true)
        }
      }
    }
  })

  it('zh 与 en 正文不相同（防错配）', () => {
    for (const id of catalog.ids()) {
      const e = catalog.get(id)!
      expect(JSON.stringify(e.content.zh)).not.toBe(JSON.stringify(e.content.en))
    }
  })

  it('形态与上游一致：4 个 optimize 基模板是字符串，其余是消息数组', () => {
    const strings = catalog.ids().filter((id) => typeof catalog.get(id)!.content.zh === 'string')
    expect(strings.toSorted()).toEqual([
      'general-optimize',
      'output-format-optimize',
      'soul-hermes-compose',
      'soul-openclaw-compose',
    ])
  })
})

const resolve = (id: string | undefined, mode: 'system' | 'user'): TemplateResolution =>
  catalog.resolve(id, mode, 'zh')

describe('AC-0002-03 缺省与回退', () => {

  it('空 id 取缺省且不标回退', () => {
    const system = resolve(undefined, 'system')
    expect(system.entry.id).toBe(DEFAULT_TEMPLATE_IDS.optimize)
    expect(system.templateFallback).toBe(false)

    const user = resolve(undefined, 'user')
    expect(user.entry.id).toBe(DEFAULT_TEMPLATE_IDS['user-optimize'])
    expect(user.templateFallback).toBe(false)
  })

  it('未知 id 回退到该 mode 缺省并置标记', () => {
    const r = resolve('no-such-template', 'system')
    expect(r.entry.id).toBe(DEFAULT_TEMPLATE_IDS.optimize)
    expect(r.templateFallback).toBe(true)
  })

  it('跨 mode 的 id 也回退：user 模板用在 system 模式', () => {
    const r = resolve('user-prompt-professional', 'system')
    expect(r.entry.id).toBe(DEFAULT_TEMPLATE_IDS.optimize)
    expect(r.templateFallback).toBe(true)
  })

  it('context 变体不是可选模板，按未知处理', () => {
    const r = resolve('context-user-prompt-basic', 'user')
    expect(r.entry.id).toBe(DEFAULT_TEMPLATE_IDS['user-optimize'])
    expect(r.templateFallback).toBe(true)
  })

  it('默认标记只在两个家族各一个', () => {
    expect(catalog.exposed().filter((e) => e.default).map((e) => e.id).toSorted()).toEqual([
      DEFAULT_TEMPLATE_IDS.optimize,
      DEFAULT_TEMPLATE_IDS['user-optimize'],
    ].toSorted())
  })
})

describe('目录自洽', () => {
  it('缺一份语言就构造失败', () => {
    const broken = [{ ...fakeEntry('x'), lang: 'zh' as const }]
    expect(() => new Catalog(broken as never)).toThrow(/缺少 zh 或 en/)
  })
})

function fakeEntry(id: string): CatalogEntry {
  return {
    id,
    sourceId: id,
    family: 'optimize' as const,
    lang: 'zh' as const,
    name: 'x',
    contextVariant: false,
    exposed: true,
    sourcePath: '',
    content: '',
  }
}