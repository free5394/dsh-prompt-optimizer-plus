/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 模板目录：把生成的 CATALOG（vendor 正文的投影）整理成运行时视图。
 * 规则来源：规格 0002 §2.1–2.2、§3.4。
 */

import { CATALOG, type CatalogEntry as GeneratedEntry } from '../template-catalog.generated'
import type { TemplateFamily, TemplateName, TemplateSummary, TemplatesResponse } from '../../../contracts/routes'
import type { TemplateMode } from '../../../contracts/config'

/** 家族 → 缺省模板 id（PRD §3.1 的 F3）。iterate 不参与，故无缺省。 */
export const DEFAULT_TEMPLATE_IDS: Readonly<Record<'optimize' | 'user-optimize', string>> = {
  optimize: 'general-optimize',
  'user-optimize': 'user-prompt-basic',
}

/** 设置里的模板模式 → 家族。二者一一对应，不做自由组合（PRD §3.1 F2）。 */
export const MODE_FAMILY: Readonly<Record<TemplateMode, 'optimize' | 'user-optimize'>> = {
  system: 'optimize',
  user: 'user-optimize',
}

export type TemplateLang = 'zh' | 'en'

export interface MessageTemplate {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

/** 上游 `Template.content` 的两种形态：单段正文，或多条消息模板。 */
export type TemplateContent = string | readonly MessageTemplate[]

export interface CatalogEntry {
  readonly id: string
  readonly family: TemplateFamily
  readonly name: TemplateName
  readonly default: boolean
  readonly contextVariant: boolean
  readonly content: { readonly zh: TemplateContent; readonly en: TemplateContent }
  /** 上游文件路径（zh/en 各一份），用于与 vendor 对账。 */
  readonly sourcePaths: { readonly zh: string; readonly en: string }
}

export interface TemplateResolution {
  readonly entry: CatalogEntry
  readonly lang: TemplateLang
  /** true 表示传入的 templateId 不能用（未知、跨 mode 家族、正文缺失），已回退到缺省。 */
  readonly templateFallback: boolean
}

/** 目录：按 id 聚合 zh/en 两份正文。 */
export class Catalog {
  readonly #byId = new Map<string, CatalogEntry>()

  constructor(entries: readonly GeneratedEntry[] = CATALOG) {
    const acc = new Map<string, { zh?: GeneratedEntry; en?: GeneratedEntry }>()
    for (const e of entries) {
      const slot = acc.get(e.id) ?? {}
      slot[e.lang] = e
      acc.set(e.id, slot)
    }

    for (const [id, slot] of acc) {
      if (!slot.zh || !slot.en) throw new Error(`模板 ${id} 缺少 zh 或 en 正文`)
      const family = slot.zh.family
      if (slot.en.family !== family) throw new Error(`模板 ${id} 的 zh/en 家族不一致`)
      this.#byId.set(id, {
        id,
        family,
        name: { zh: slot.zh.name, en: slot.en.name },
        default: isDefault(id, family),
        contextVariant: slot.zh.contextVariant,
        content: { zh: slot.zh.content, en: slot.en.content },
        sourcePaths: { zh: slot.zh.sourcePath, en: slot.en.sourcePath },
      })
    }
  }

  get(id: string): CatalogEntry | undefined {
    return this.#byId.get(id)
  }

  ids(): string[] {
    return [...this.#byId.keys()].toSorted()
  }

  /** 对外可见的 14 个 id：optimize 8 + user-optimize 6，iterate 不暴露。 */
  exposed(): CatalogEntry[] {
    return [...this.#byId.values()]
      .filter((e) => e.family === 'optimize' || e.family === 'user-optimize')
      .toSorted((a, b) => familyRank(a.family) - familyRank(b.family) || a.id.localeCompare(b.id))
  }

  listTemplates(): TemplatesResponse {
    return this.exposed().map(toSummary)
  }

  /**
   * 选出本次使用的模板。失效（未知 / 跨 mode 家族）回退到该 mode 的缺省并置标记，
   * 不抛错 —— 回退是用户可见的降级，不是异常。
   */
  resolve(templateId: string | undefined, mode: TemplateMode, lang: TemplateLang): TemplateResolution {
    const family = MODE_FAMILY[mode]
    const wanted = templateId ? this.#byId.get(templateId) : undefined
    const usable = wanted && wanted.family === family && !wanted.contextVariant ? wanted : undefined
    if (usable) return { entry: usable, lang, templateFallback: false }

    const fallback = this.get(DEFAULT_TEMPLATE_IDS[family])
    if (!fallback) throw new Error(`缺省模板 ${DEFAULT_TEMPLATE_IDS[family]} 不在目录里`)
    return { entry: fallback, lang, templateFallback: Boolean(templateId) }
  }
}

function isDefault(id: string, family: TemplateFamily): boolean {
  if (family === 'optimize') return id === DEFAULT_TEMPLATE_IDS.optimize
  if (family === 'user-optimize') return id === DEFAULT_TEMPLATE_IDS['user-optimize']
  return false
}

function familyRank(family: TemplateFamily): number {
  return family === 'optimize' ? 0 : family === 'user-optimize' ? 1 : 2
}

function toSummary(e: CatalogEntry): TemplateSummary {
  return { id: e.id, family: e.family, name: e.name, default: e.default }
}

/** 单例：目录只读，构造一次即可。 */
export const catalog = new Catalog()