#!/usr/bin/env node
/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 门 4：客户端 bundle 的 gzip 增量预算（PRD §3.4 要求 < 60 KB）。
 *
 * 为什么把「本 bundle 的 gzip 体积」当作增量：客户端产物在 tsdown 里对
 * react / react-dom / react/jsx-runtime 做了 neverBundle，宿主外壳已提供这些运行时，
 * 因此打进 dist/client/client.js 的部分就是相对宿主基线的净增量。
 *
 * 退出码：0 未超预算，1 超预算或产物缺失。
 */
import { existsSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BUNDLE = join(REPO_ROOT, 'dist', 'client', 'client.js')
const BUDGET_BYTES = 60 * 1024

if (!existsSync(BUNDLE)) {
  console.error(`✗ 找不到 ${BUNDLE}；先跑 pnpm build`)
  process.exit(1)
}

const raw = readFileSync(BUNDLE)
const gzipped = gzipSync(raw, { level: 9 })
const kib = (n) => (n / 1024).toFixed(2)

if (gzipped.byteLength >= BUDGET_BYTES) {
  console.error(
    `✗ 客户端 bundle gzip ${kib(gzipped.byteLength)} KiB 已达或超出预算 ${kib(BUDGET_BYTES)} KiB（原始 ${kib(raw.byteLength)} KiB）`,
  )
  process.exit(1)
}

console.log(
  `✓ 客户端 bundle gzip ${kib(gzipped.byteLength)} KiB / 预算 ${kib(BUDGET_BYTES)} KiB（原始 ${kib(raw.byteLength)} KiB）`,
)
