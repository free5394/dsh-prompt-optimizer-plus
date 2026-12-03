/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 发布前把 lockfile 放进包内。
 *
 * 为什么需要这一步：npm 打包时**无条件丢弃** `pnpm-lock.yaml`（npm-packlist 的默认排除项，
 * 与 `files` 白名单无关 —— 已用最小样例确认）。而 AGPL §4 要求包内附可构建源码，lockfile 是
 * 「可构建」的一部分，所以只能换个文件名放进来：`pack/pnpm-lock.yaml`。
 *
 * 目录是生成物，已进 .gitignore；`prepack` 每次跑，保证它与仓库根的文件逐字节相同。
 */

import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const REPO_ROOT = new URL('..', import.meta.url).pathname
const SOURCE = join(REPO_ROOT, 'pnpm-lock.yaml')
const TARGET_DIR = join(REPO_ROOT, 'pack')

const bytes = await readFile(SOURCE)
const digest = createHash('sha256').update(bytes).digest('hex')

await mkdir(TARGET_DIR, { recursive: true })
await copyFile(SOURCE, join(TARGET_DIR, 'pnpm-lock.yaml'))
await writeFile(
  join(TARGET_DIR, 'README.md'),
  [
    '# 包内 lockfile',
    '',
    '`pnpm-lock.yaml` 是仓库根 `pnpm-lock.yaml` 的逐字副本（npm 打包会丢弃同名文件，故放在这里）。',
    '复现构建：把它复制到仓库根，然后 `pnpm install --frozen-lockfile`。',
    '',
    `- sha256：\`${digest}\``,
    '- 生成方式：`prepack` 钩子执行 `scripts/stage-pack.mjs`，不要手改本目录。',
    '',
  ].join('\n'),
  'utf8',
)

console.log(`✓ pack/pnpm-lock.yaml 已就位（sha256 ${digest.slice(0, 12)}）`)
