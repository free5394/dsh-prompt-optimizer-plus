#!/usr/bin/env node
/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 门 4：客户端 bundle 的体积增量预算（PRD §3.4、规格 0004 §3.8、AC-0004-60 / AC-0004-61）。
 *
 * ## 口径：相对基线增量，不是绝对值
 *
 *   增量 = gzip9(dist/client/client.js).byteLength − 基线字节数
 *   增量 >= BUDGET_BYTES（60 × 1024 = 61440）即判红。
 *
 * ## 基线是什么
 *
 * 基线 = 同一 tsdown 客户端配置下，「同 profile 未启用本插件」时该 profile 仍会生成的
 * 那层模块外壳（banner + `return module.exports}});` footer）的 gzip -9 字节数。
 * 本插件打进产物的净增量就是这层外壳之上的部分；react / react-dom / react/jsx-runtime
 * 是 `deps.neverBundle`，进不了 bundle，也不在基线里。
 *
 * ## 基线数值的来源（可复算，不要凭空填）
 *
 *   node scripts/check-client-size.mjs --measure-baseline           # 现算，只打印
 *   node scripts/check-client-size.mjs --measure-baseline --write   # 现算并写回 JSON
 *
 * `--measure-baseline` 用同一份 tsdown 客户端配置（`tsdown.config.ts` 的 client 半区）
 * 构建一个空 entry，对产物做 gzip -9，因此基线与 `pnpm build` 的产物同构、可重复。
 * 完整步骤与含义见 docs/dev/client-size.md。
 *
 * ## 纪律
 *
 * - 基线缺失或损坏一律失败并给出复算命令，不静默通过。
 * - BUDGET_BYTES 是源码常量：不读环境变量、不接受命令行覆盖、没有跳过开关。
 *   要过门只能真的把 bundle 变小（削文案冗余与图标、不引入 UI 组件库）。
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..')
const BUNDLE = join(REPO_ROOT, 'dist', 'client', 'client.js')
const BASELINE_FILE = join(SCRIPT_DIR, 'client-size-baseline.json')
const TSDOWN_CONFIG = join(REPO_ROOT, 'tsdown.config.ts')

/** 预算：60 KiB，硬编码在此，无覆盖入口。 */
const BUDGET_BYTES = 60 * 1024

/** 基线的任何缺陷都指向同一条复算命令，避免让人手工填数。 */
const HINT_RECOMPUTE = '复算：node scripts/check-client-size.mjs --measure-baseline --write'
const GZIP_LEVEL = 9

const rel = (path) => relative(REPO_ROOT, path)

/** 失败即退出；两个参数都打到 stderr，便于 CI 与本地直接看到原因。 */
function fail(message, hint) {
  console.error(`✗ ${message}`)
  if (hint !== undefined) console.error(`  ${hint}`)
  process.exit(1)
}

const gzipBytesOf = (file) => gzipSync(readFileSync(file), { level: GZIP_LEVEL }).byteLength

/** 读基线；缺失、非法 JSON、字段不合法都显式失败。 */
function readBaseline() {
  if (!existsSync(BASELINE_FILE)) {
    fail(
      `找不到体积基线 ${rel(BASELINE_FILE)}。`,
      '基数是「同 profile 未启用本插件时」的 gzip -9 字节数，必须实测得出，不能凭空填。\n' +
        `  ${HINT_RECOMPUTE}`,
    )
  }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'))
  } catch (error) {
    fail(`体积基线 ${rel(BASELINE_FILE)} 不是合法 JSON：${error.message}`, HINT_RECOMPUTE)
  }
  const value = parsed?.gzipBytes
  if (!Number.isInteger(value) || value < 0) {
    fail(
      `体积基线 ${rel(BASELINE_FILE)} 的 gzipBytes 必须是非负整数，实际是 ${JSON.stringify(value)}。`,
      HINT_RECOMPUTE,
    )
  }
  return value
}

/** 门本体：读基线 + 现测 bundle，按增量判定。 */
function check() {
  if (!existsSync(BUNDLE)) {
    fail(`找不到 ${rel(BUNDLE)}；先跑 pnpm build。`)
  }
  const baseline = readBaseline()
  const current = gzipBytesOf(BUNDLE)
  const increment = current - baseline
  const summary =
    `客户端体积增量 ${increment} B（current ${current} B − 基线 ${baseline} B）` +
    ` / 预算 ${BUDGET_BYTES} B（${(BUDGET_BYTES / 1024).toFixed(2)} KiB）`

  if (increment >= BUDGET_BYTES) {
    fail(
      `${summary}：已达或超出预算。`,
      '处置：先砍文案冗余与图标、不引入 UI 组件库；不得改 BUDGET_BYTES 或加豁免（AC-0004-61）。',
    )
  }
  console.log(`✓ ${summary}`)
  console.log(`  原始 bundle ${statSync(BUNDLE).size} B；基线的含义与复算见 ${rel(BASELINE_FILE)} 与 docs/dev/client-size.md。`)
}

/**
 * 现算基线：用同一份 tsdown 客户端配置构建一个空 entry，测它的 gzip -9。
 * 只有 `--measure-baseline` 才会走到这里；日常门禁不构建、不联网。
 */
function measureBaseline() {
  const dir = mkdtempSync(join(tmpdir(), 'po-client-size-baseline-'))
  try {
    const entry = join(dir, 'empty-entry.ts')
    writeFileSync(entry, 'export {}\n')
    const outDir = join(dir, 'out')
    const configPath = join(dir, 'tsdown.baseline.mjs')
    writeFileSync(
      configPath,
      [
        `import configs from '${pathToFileURL(TSDOWN_CONFIG).href}'`,
        "const client = configs.find((c) => JSON.stringify(c.entry ?? {}).includes('client/client'))",
        "if (client === undefined) throw new Error('tsdown.config.ts 里找不到客户端半区配置')",
        `export default { ...client, entry: { 'client/client': ${JSON.stringify(entry)} }, outDir: ${JSON.stringify(outDir)}, clean: true }`,
        '',
      ].join('\n'),
    )

    const binary = join(REPO_ROOT, 'node_modules', '.bin', 'tsdown')
    if (!existsSync(binary)) fail(`找不到 ${rel(binary)}；先在仓库里装好依赖。`)
    const built = spawnSync(binary, ['--config', configPath], { cwd: REPO_ROOT, encoding: 'utf8' })
    if (built.status !== 0) {
      fail('用空 entry 构建基线产物失败：', `${built.stdout ?? ''}${built.stderr ?? ''}`.trim())
    }
    const artifact = join(outDir, 'client', 'client.js')
    if (!existsSync(artifact)) fail(`空 entry 构建没有产出 ${artifact}。`)

    const rawBytes = statSync(artifact).size
    const gzipBytes = gzipBytesOf(artifact)
    // 第一段就是数值，便于外部脚本取值。
    console.log(`gzip9=${gzipBytes} raw=${rawBytes}（空 entry = 同 profile 未启用本插件时的模块外壳）`)

    if (process.argv.includes('--write')) {
      const record = {
        gzipBytes,
        rawBytes,
        definition: '同一 tsdown 客户端配置下，空 entry（同 profile 未启用本插件）产出的模块外壳的 gzip -9 字节数',
        how: 'node scripts/check-client-size.mjs --measure-baseline --write（构建空 entry 后 gzip -9，步骤见 docs/dev/client-size.md）',
        measuredAt: new Date().toISOString().slice(0, 10),
      }
      writeFileSync(BASELINE_FILE, `${JSON.stringify(record, null, 2)}\n`)
      console.log(`已写入 ${rel(BASELINE_FILE)}`)
    }
    return gzipBytes
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const args = process.argv.slice(2)
const allowed = new Set(['--measure-baseline', '--write'])
const unknown = args.filter((arg) => !allowed.has(arg))
if (unknown.length > 0) {
  fail(`未知参数：${unknown.join(' ')}。只接受 --measure-baseline [--write]。`)
}
if (args.includes('--measure-baseline')) measureBaseline()
else check()
