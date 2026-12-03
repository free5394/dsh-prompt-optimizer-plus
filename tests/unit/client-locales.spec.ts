/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 客户端文案字典的完备性门（规格 0004 §3.6、AC-0004-57 / AC-0004-58）。
 *
 * rc.5 取证：宿主只读 `locale/*.json` 的 `meta`（`dsh-app-boot/src/package-meta.ts`
 * 的 `readPluginMeta`），`text` 段不读；运行时字典实际在 `src/client/locales.ts`，
 * 由 `ctx.locale.register(NS, { zh, en })` 注册（见规格 0004 §8）。
 *
 * 所以本测试盯的是「键集合」而不是「文件位置」：
 * - 16 条错误码（`contracts/error-codes.ts`）逐条有 zh / en 文案，缺一条即红；
 * - 六种守卫、8 条提示码、11 个界面键齐全；
 * - zh 与 en 键集合完全相等，任何语言都不回退到裸键名；
 * - 源码里出现的静态键与动态键前缀都能在两张表里查到。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { ERROR_CODES } from '../../contracts/error-codes'
import { LOCALES, NS, en, translate, zh } from '../../src/client/locales'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const CLIENT_SRC = join(REPO_ROOT, 'src', 'client')

/** 规格 0004 §3.6 明列的键位（规格侧一份，代码侧再用 types.ts 的联合类型校一遍）。 */
const SPEC_GUARD_REASONS = [
  'empty',
  'too-long',
  'attachment-only',
  'command-chip',
  'in-flight',
  'unavailable',
] as const
const SPEC_NOTICE_CODES = [
  'draft-changed',
  'stream-broken',
  'copy-failed',
  'storage-unavailable',
  'template-fallback',
  'route-degraded',
  'retried-from-snapshot',
  'undo-restored',
] as const
const SPEC_UI_KEYS = [
  'button',
  'cancel',
  'replace',
  'copy',
  'discard',
  'regenerate',
  'undo',
  'usageMissing',
  'inFlightTip',
  'confirmReplace',
  'confirmUndo',
] as const

/** 从 `src/client/types.ts` 的字符串联合类型里取成员，避免测试侧复制一份域列表。 */
function unionMembers(typeName: string): string[] {
  const source = readFileSync(join(CLIENT_SRC, 'types.ts'), 'utf8')
  const block = new RegExp(`export type ${typeName} =([\\s\\S]*?)\\n\\n`).exec(source)?.[1] ?? ''
  return [...block.matchAll(/'([A-Za-z][\w-]*)'/g)].map((m) => m[1] as string)
}

/** 源码里被引用的文案键：静态字面量与 `t(`prefix.${...}`)` 的动态前缀。 */
function referencedKeys(): { staticKeys: string[]; dynamicPrefixes: string[] } {
  const staticKeys = new Set<string>()
  const dynamicPrefixes = new Set<string>()
  const keyPattern = /'(guard|error|notice|ui)\.[A-Za-z][\w.-]*'/g
  const prefixPattern = /`(guard|error|notice|ui)\.\$\{/g
  for (const file of readdirSync(CLIENT_SRC)) {
    if (!/\.(ts|tsx)$/.test(file) || file === 'locales.ts') continue
    const source = readFileSync(join(CLIENT_SRC, file), 'utf8')
    for (const match of source.matchAll(keyPattern)) staticKeys.add(match[0].slice(1, -1))
    for (const match of source.matchAll(prefixPattern)) dynamicPrefixes.add(`${match[1]}.`)
  }
  return { staticKeys: [...staticKeys].toSorted(), dynamicPrefixes: [...dynamicPrefixes].toSorted() }
}

function missingIn(dict: Record<string, string>, keys: string[]): string[] {
  return keys.filter((key) => !Object.prototype.hasOwnProperty.call(dict, key))
}

/** 取字符串值里的占位符名（如 `{model}` → `model`），用于两种语言成对校验。 */
function placeholders(value: string): string[] {
  return [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string).toSorted()
}

/** 读一份 `locale/*.json`。 */
function readLocale(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(REPO_ROOT, 'locale', name), 'utf8')) as Record<string, unknown>
}

/** 把 unknown 收窄成去空白后的字符串，空 / 非字符串一律给空串。 */
function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

const guardKeys = SPEC_GUARD_REASONS.map((reason) => `guard.${reason}`)
const noticeKeys = SPEC_NOTICE_CODES.map((code) => `notice.${code}`)
const uiKeys = SPEC_UI_KEYS.map((key) => `ui.${key}`)
const errorKeys = Object.keys(ERROR_CODES).map((code) => `error.${code}`)

describe('文案字典：键位齐全（AC-0004-57）', () => {
  it('NS 是 prompt-optimizer-plus，LOCALES 只有 zh / en', () => {
    expect(NS).toBe('prompt-optimizer-plus')
    expect(Object.keys(LOCALES).toSorted()).toEqual(['en', 'zh'])
  })

  it('zh / en 都覆盖 ERROR_CODES 全部 16 键', () => {
    expect(Object.keys(ERROR_CODES)).toHaveLength(16)
    expect(missingIn(zh, errorKeys)).toEqual([])
    expect(missingIn(en, errorKeys)).toEqual([])
  })

  it('六种守卫、8 条提示、11 个界面键在 zh / en 都齐全', () => {
    expect(guardKeys).toHaveLength(6)
    expect(noticeKeys).toHaveLength(8)
    expect(uiKeys).toHaveLength(11)
    expect(missingIn(zh, [...guardKeys, ...noticeKeys, ...uiKeys])).toEqual([])
    expect(missingIn(en, [...guardKeys, ...noticeKeys, ...uiKeys])).toEqual([])
  })

  it('规格键位与 types.ts 的联合类型一致（守卫 / 提示码）', () => {
    expect([...unionMembers('GuardReason')].toSorted()).toEqual([...SPEC_GUARD_REASONS].toSorted())
    const noticeCodes = unionMembers('NoticeCode')
    for (const code of SPEC_NOTICE_CODES) expect(noticeCodes).toContain(code)
  })

  it('校验本身对缺键敏感：删掉任意一条错误码文案都会被点名', () => {
    const broken: Record<string, string> = { ...zh }
    delete broken['error.E_TIMEOUT']
    expect(missingIn(broken, errorKeys)).toEqual(['error.E_TIMEOUT'])
  })

  it('types.ts 声明的每个 NoticeCode 都有文案（含超集，如 copied / replace-race）', () => {
    const declared = unionMembers('NoticeCode').map((code) => `notice.${code}`)
    expect(declared.length).toBeGreaterThanOrEqual(8)
    expect(missingIn(zh, declared)).toEqual([])
    expect(missingIn(en, declared)).toEqual([])
  })
})

describe('文案字典：zh / en 键集合相等且无裸键名（AC-0004-58）', () => {
  it('zh 与 en 键集合完全相等（两个方向都无差集）', () => {
    const zhKeys = Object.keys(zh).toSorted()
    const enKeys = Object.keys(en).toSorted()
    expect(zhKeys.filter((key) => !enKeys.includes(key))).toEqual([])
    expect(enKeys.filter((key) => !zhKeys.includes(key))).toEqual([])
    expect(zhKeys).toEqual(enKeys)
  })

  it('每个键的 zh / en 文案都非空、非空白、不等于键名', () => {
    const offenders: string[] = []
    for (const key of Object.keys(zh)) {
      for (const [locale, dict] of [
        ['zh', zh],
        ['en', en],
      ] as const) {
        const value = dict[key] ?? ''
        if (value.trim() === '' || value === key) offenders.push(`${locale}:${key}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('占位符在两种语言里成对出现（如 notice.route-degraded 的 {model}）', () => {
    const mismatched = Object.keys(zh).filter((key) => placeholders(zh[key] ?? '').join() !== placeholders(en[key] ?? '').join())
    expect(mismatched).toEqual([])
    expect(placeholders(zh['notice.route-degraded'] ?? '')).toContain('model')
  })

  it('源码引用的每个静态键与动态键前缀在 zh / en 都查得到（不留裸键名）', () => {
    const { staticKeys, dynamicPrefixes } = referencedKeys()
    expect(staticKeys.length).toBeGreaterThan(5)
    expect(dynamicPrefixes).toEqual(['error.', 'guard.', 'notice.'])

    const expanded = new Set(staticKeys)
    const domain: Record<string, string[]> = {
      'guard.': [...SPEC_GUARD_REASONS],
      'error.': Object.keys(ERROR_CODES),
      'notice.': unionMembers('NoticeCode'),
    }
    for (const prefix of dynamicPrefixes) {
      for (const member of domain[prefix] ?? []) expanded.add(`${prefix}${member}`)
    }

    const keys = [...expanded].toSorted()
    expect(missingIn(zh, keys)).toEqual([])
    expect(missingIn(en, keys)).toEqual([])
  })

  it('translate 取对应语言、替换占位符，未知语言回退 en', () => {
    expect(translate('zh', 'ui.usageMissing')).toBe('未提供')
    expect(translate('en', 'guard.empty')).toBe(en['guard.empty'])
    const model = 'deepseek-chat'
    const rendered = translate('zh', 'notice.route-degraded', { model })
    expect(rendered).toContain(model)
    expect(rendered).not.toContain('{model}')
  })

  it('六种守卫文案两两不同，且都带中文 / 英文各自的字形', () => {
    const zhValues = guardKeys.map((key) => zh[key] ?? '')
    expect(new Set(zhValues).size).toBe(zhValues.length)
    for (const key of guardKeys) {
      expect(zh[key]).toMatch(/[\u4e00-\u9fa5]/)
      expect(en[key]).not.toMatch(/[\u4e00-\u9fa5]/)
    }
  })
})

describe('locale/*.json 的 meta 段（宿主只读这一段）', () => {
  it('zh.json / en.json 保留非空的 meta.title 与 meta.description', () => {
    for (const name of ['zh.json', 'en.json']) {
      const meta = readLocale(name).meta as Record<string, unknown> | undefined
      expect(typeof meta?.title, `${name} meta.title`).toBe('string')
      expect(asText(meta?.title), `${name} meta.title`).not.toBe('')
      expect(typeof meta?.description, `${name} meta.description`).toBe('string')
      expect(asText(meta?.description), `${name} meta.description`).not.toBe('')
    }
  })

  it('若将来补 text 段，其键集合必须与运行时字典相等', () => {
    for (const name of ['zh.json', 'en.json']) {
      const text = readLocale(name).text as Record<string, string> | undefined
      if (text === undefined) continue
      expect(Object.keys(text).toSorted()).toEqual(Object.keys(zh).toSorted())
    }
  })
})
