/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 由 contracts/*.ts 生成 docs/dev/contracts.md（D9b：PRD 的机械表格改为指针，
 * 形状只有一份落点）。全部内容取自契约源的运行时导出，不读源码文本、不做正则提取。
 *
 *   node --experimental-strip-types scripts/gen-contracts-doc.mjs            # 写文件
 *   node --experimental-strip-types scripts/gen-contracts-doc.mjs --check    # 只校验，漂移即非零
 */

import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))
const DOC_PATH = join(REPO_ROOT, 'docs/dev/contracts.md')
const SOURCES = ['error-codes', 'ndjson-events', 'routes', 'config']

const BEGIN = '<!-- BEGIN GENERATED: contracts -->'
const END = '<!-- END GENERATED: contracts -->'

/** @returns {Promise<Record<string, unknown>>} */
async function loadContracts() {
  const loaded = {}
  for (const name of SOURCES) {
    loaded[name] = await import(join(REPO_ROOT, 'contracts', `${name}.ts`))
  }
  return loaded
}

/** @returns {Promise<string>} 每个源文件 sha256 的前 12 位，用于发现未重生成 */
async function sourceFingerprint() {
  const parts = []
  for (const name of SOURCES) {
    const text = await readFile(join(REPO_ROOT, 'contracts', `${name}.ts`), 'utf8')
    parts.push(`${name}.ts ${createHash('sha256').update(text).digest('hex').slice(0, 12)}`)
  }
  return parts.join('、')
}

/** @param {readonly (string | number)[]} cells */
function row(cells) {
  return `| ${cells.map((cell) => String(cell).replaceAll('|', '\\|')).join(' | ')} |`
}

function table(headers, rows) {
  return [row(headers), row(headers.map(() => '---')), ...rows.map(row)].join('\n')
}

function statusText(status) {
  return Array.isArray(status) ? status.join(' / ') : String(status)
}

/** @param {Record<string, any>} c */
async function render(c) {
  const { ERROR_CODES } = c['error-codes']
  const { EVENT_FIELDS } = c['ndjson-events']
  const { ROUTES, ROUTE_META } = c.routes
  const { CONFIG_DEFAULTS, CONFIG_META, CONFIG_RANGES } = c.config

  const lines = []
  lines.push(BEGIN)
  lines.push('')
  lines.push('# 契约源')
  lines.push('')
  lines.push('本文件由 `scripts/gen-contracts-doc.mjs` 依据 `contracts/*.ts` 的运行时导出生成，**不要手改**。')
  lines.push('语义与理由写在 PRD 与规格里；这里只列形状。重新生成：`pnpm gen:contracts`；')
  lines.push('CI 用 `pnpm check:contracts` 校验零 diff（门 6）。')
  lines.push('')
  lines.push('## 1 错误码')
  lines.push('')
  lines.push('面向用户的文案不在契约层：界面按 `code` 查 `locale/*.json`（规格 0005）。')
  lines.push('')
  lines.push(
    table(
      ['码', 'HTTP 状态'],
      Object.entries(ERROR_CODES).map(([code, spec]) => [code, statusText(spec.status)]),
    ),
  )
  lines.push('')
  lines.push('## 2 NDJSON 事件')
  lines.push('')
  lines.push('一行一个 JSON 对象，`type` 是唯一判别字段；任何失败都以 `error` 收尾。')
  lines.push('')
  lines.push(
    table(
      ['type', '除 type 外的字段'],
      Object.entries(EVENT_FIELDS).map(([type, fields]) => [
        type,
        fields.length === 0 ? '—' : fields.join('、'),
      ]),
    ),
  )
  lines.push('')
  lines.push('`usage` 缺失表示 provider 未报告，客户端显示「未提供」，不补 0。')
  lines.push('')
  lines.push('## 3 路由')
  lines.push('')
  lines.push(
    table(
      ['名称', '方法', '路径', '请求体', '响应体', '用途'],
      Object.entries(ROUTES).map(([name, path]) => {
        const meta = ROUTE_META[name]
        return [name, meta.method, path, meta.request, meta.response, meta.summary]
      }),
    ),
  )
  lines.push('')
  lines.push('## 4 配置项')
  lines.push('')
  lines.push('十六个键，全字段 `.volatile()`，修改下一次请求生效（ADR-0002）。')
  lines.push('')
  lines.push(
    table(
      ['键', '默认值', '取值范围', '设置页标签', '释义'],
      Object.entries(CONFIG_DEFAULTS).map(([key, value]) => {
        const range = CONFIG_RANGES[/** @type {keyof typeof CONFIG_RANGES} */ (key)]
        const meta = CONFIG_META[/** @type {keyof typeof CONFIG_META} */ (key)]
        return [
          `\`${key}\``,
          `\`${JSON.stringify(value)}\``,
          range ? `${range.min}–${range.max}` : '—',
          meta.label,
          meta.hint,
        ]
      }),
    ),
  )
  lines.push('')
  lines.push(END)
  lines.push('')
  lines.push(`<!-- 源指纹：${await sourceFingerprint()} -->`)
  return `${lines.join('\n')}\n`
}

const generated = await render(await loadContracts())
const checkOnly = process.argv.includes('--check')

if (checkOnly) {
  let current = ''
  try {
    current = await readFile(DOC_PATH, 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (current === generated) {
    console.log('✓ docs/dev/contracts.md 与契约源一致')
    process.exit(0)
  }
  const currentLines = current.split('\n')
  const generatedLines = generated.split('\n')
  const firstDiff = currentLines.findIndex((line, i) => line !== generatedLines[i])
  console.error('✗ docs/dev/contracts.md 与契约源不一致，重新生成：pnpm gen:contracts')
  console.error(`  首个差异在第 ${firstDiff + 1} 行`)
  console.error(`  文档：${currentLines[firstDiff] ?? '（缺行）'}`)
  console.error(`  契约：${generatedLines[firstDiff] ?? '（缺行）'}`)
  process.exit(1)
}

await writeFile(DOC_PATH, generated, 'utf8')
console.log(`✓ 已生成 docs/dev/contracts.md（${generated.length} 字符）`)
