/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 从 vendor 里的上游模板正文生成宿主侧目录（src/host/template-catalog.generated.ts）。
 * 正文只在 vendor 存一份：本脚本只做「读取 → 拼装」，不改写任何字符。
 * 生成物入库，`--check` 校验零漂移；vendor 字节由 check:vendor 独立核对。
 *
 *   node scripts/gen-template-catalog.mjs            # 写文件
 *   node scripts/gen-template-catalog.mjs --check    # 只校验，漂移即非零
 */

import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'

const VENDOR = 'vendor/prompt-optimizer/templates'
const OUT = 'src/host/template-catalog.generated.ts'
const GENERATED_NOTE = '// 由 scripts/gen-template-catalog.mjs 从 vendor/ 生成，勿手改；重新生成：pnpm gen:templates'

/** 家族目录名 → 契约里的 TemplateFamily 取值。iterate 只入目录、不对外暴露。 */
const FAMILIES = [
  { dir: 'optimize', family: 'optimize', exposed: true },
  { dir: 'user-optimize', family: 'user-optimize', exposed: true },
  { dir: 'iterate', family: 'iterate', exposed: false },
]

function walkTs(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).toSorted((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkTs(full, acc)
    else if (entry.name.endsWith('.ts')) acc.push(full)
  }
  return acc
}

/**
 * 抽取单个模板文件。上游正文有两种形态（`Template.content`）：
 *   1. 字符串：`content: \`…\``—— optimize 家族的非上下文模板与 user-optimize 基模板；
 *   2. 消息数组：`content: [{ role, content: \`…\` }, …]`—— 全部 context 变体。
 * 正文内部不含反引号（生成后由 `--check` 与 catalog 的逐字节断言持续兜底）。
 */
function parseTemplateFile(relPath) {
  const file = join(VENDOR, relPath)
  const text = readFileSync(file, 'utf8')

  const content = parseContent(text, relPath)

  const id = field(text, 'id', relPath)
  const name = field(text, 'name', relPath)
  const lang = field(text, 'language', relPath)
  if (lang !== 'zh' && lang !== 'en') throw new Error(`${relPath}：metadata.language 只能是 zh 或 en，实为 ${lang}`)

  // 文件名后缀必须与 metadata.language 一致，否则目录会重复 id
  const expectEn = relPath.endsWith('_en.ts')
  if (expectEn !== (lang === 'en')) throw new Error(`${relPath}：文件名后缀与 metadata.language=${lang} 不一致`)

  // 上游有 3 份 en 文件的 id 带了多余的 -en 后缀（context-*-en），中文版没有。
  // 目录按「同一 id 两种语言」建模，所以这里归一化，同时保留 sourceId 备查。
  const normalizedId = lang === 'en' && id.endsWith('-en') ? id.slice(0, -3) : id

  return { relPath, id: normalizedId, sourceId: id, lang, name, content }
}

/** 解析 `content` 字段：字符串或 `{ role, content }` 数组，两条路径都夹逼反引号。 */
function parseContent(text, relPath) {
  const at = text.indexOf('content:')
  if (at === -1) throw new Error(`${relPath}：找不到 content 字段`)
  const rest = text.slice(at + 'content:'.length)

  if (/^\s*\[/.test(rest)) return parseMessageArray(rest, relPath)

  const open = rest.indexOf('`')
  if (open === -1) throw new Error(`${relPath}：找不到 content 起始反引号`)
  const bodyStart = open + 1
  const close = rest.indexOf('`', bodyStart)
  if (close === -1) throw new Error(`${relPath}：找不到 content 结束反引号（模板结构变了？）`)
  return rest.slice(bodyStart, close)
}

function parseMessageArray(text, relPath) {
  const messages = []
  let cursor = text.indexOf('[')
  if (cursor === -1) throw new Error(`${relPath}：content 数组缺少 '['`)

  for (;;) {
    const roleAt = text.indexOf("role: '", cursor)
    if (roleAt === -1) break // 数组结束或已没有消息
    const roleEnd = text.indexOf("'", roleAt + "role: '".length)
    if (roleEnd === -1) throw new Error(`${relPath}：消息 role 未闭合`)
    const role = text.slice(roleAt + "role: '".length, roleEnd)

    const contentAt = text.indexOf('content:', roleEnd)
    if (contentAt === -1) throw new Error(`${relPath}：消息缺少 content`)
    const bodyStart = text.indexOf('`', contentAt) + 1
    if (bodyStart === 0) throw new Error(`${relPath}：消息 content 缺少起始反引号`)
    const bodyEnd = text.indexOf('`', bodyStart)
    if (bodyEnd === -1) throw new Error(`${relPath}：消息 content 缺少结束反引号`)

    messages.push({ role, content: text.slice(bodyStart, bodyEnd) })
    cursor = bodyEnd + 1
  }

  if (messages.length === 0) throw new Error(`${relPath}：content 数组里没有消息`)
  return messages
}

function field(text, key, relPath) {
  const m = new RegExp(`\\s${key}: '((?:[^'\\\\]|\\\\.)*)'`).exec(text)
  if (!m) throw new Error(`${relPath}：找不到 ${key} 字段`)
  return m[1]
}

export function buildCatalog() {
  const rows = []
  for (const { dir, family, exposed } of FAMILIES) {
    const base = join(VENDOR, dir)
    for (const full of walkTs(base)) {
      const rel = relative(VENDOR, full).split('\\').join('/')
      const t = parseTemplateFile(rel)
      const isContext = rel.includes('/context/')
      rows.push({ ...t, family, exposed, context: isContext })
    }
  }

  // 同一 id 的 zh/en 必须成对，且 id 不跨家族重复
  const byId = new Map()
  for (const r of rows) {
    const entry = byId.get(r.id) ?? { langs: new Set(), family: r.family }
    entry.langs.add(r.lang)
    if (entry.family !== r.family) throw new Error(`模板 id ${r.id} 跨家族重复`)
    byId.set(r.id, entry)
  }
  for (const [id, e] of byId) {
    if (e.langs.size !== 2) throw new Error(`模板 id ${id} 缺少 zh 或 en 版本`)
  }

  return rows.toSorted((a, b) => a.family.localeCompare(b.family) || a.id.localeCompare(b.id) || a.lang.localeCompare(b.lang))
}

function render(rows) {
  const typeRows = rows
    .map(
      (r) =>
        `  {\n    id: ${JSON.stringify(r.id)},\n    sourceId: ${JSON.stringify(r.sourceId)},\n    family: ${JSON.stringify(r.family)},\n    lang: ${JSON.stringify(r.lang)},\n` +
        `    name: ${JSON.stringify(r.name)},\n    contextVariant: ${r.context},\n    exposed: ${r.exposed},\n` +
        `    sourcePath: ${JSON.stringify(`vendor/prompt-optimizer/templates/${r.relPath}`)},\n` +
        `    content: ${JSON.stringify(r.content)},\n  },`,
    )
    .join('\n')

  return `${GENERATED_NOTE}
import type { TemplateFamily } from '../../contracts/routes'

export interface CatalogEntry {
  /** 模板 id，与上游 metadata 同值；zh/en 两份共用同一 id。 */
  readonly id: string
  /** 上游文件里写的 id 原值；3 份 en 文件带多余的 -en 后缀，归一化后才是 id。 */
  readonly sourceId: string
  readonly family: TemplateFamily
  readonly lang: 'zh' | 'en'
  readonly name: string
  /** 是否为该模板的上下文变体（上游 context/ 目录）。 */
  readonly contextVariant: boolean
  /** 是否对外暴露：optimize 与 user-optimize 暴露，iterate 只在目录内。 */
  readonly exposed: boolean
  /** 上游文件路径，便于对照 vendor 与指纹清单。 */
  readonly sourcePath: string
  /** 正文逐字取自上游，未做任何改写。 */
  readonly content: string | readonly { readonly role: 'system' | 'user' | 'assistant'; readonly content: string }[]
}

export const CATALOG: readonly CatalogEntry[] = [
${typeRows}
]
`
}

function main() {
  const check = process.argv.includes('--check')
  const rows = buildCatalog()
  const next = render(rows)
  const summary = `模板 ${rows.length} 份 / id ${new Set(rows.map((r) => r.id)).size} 个 / 对外暴露 ${rows.filter((r) => r.exposed).length} 份`

  if (check) {
    if (!existsSync(OUT)) {
      console.error(`✗ 缺少生成物 ${OUT}，先跑 pnpm gen:templates`)
      process.exit(1)
    }
    const current = readFileSync(OUT, 'utf8')
    if (current !== next) {
      console.error(`✗ ${OUT} 与 vendor 正文不一致，重新生成：pnpm gen:templates`)
      process.exit(1)
    }
    console.log(`✓ 模板目录与 vendor 一致（${summary}）`)
    return
  }

  writeFileSync(OUT, next)
  console.log(`✓ 已生成 ${OUT}（${summary}）`)
}

main()