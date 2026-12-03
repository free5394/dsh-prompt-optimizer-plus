/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 依赖许可白名单门（门 5）。只检查生产依赖：devDependencies 不进发布物，
 * 它们出现在用户 profile 里的机会为零，检查它们只会制造噪音。
 *
 * 白名单是许可**表达式**维度的，不是包维度的。需要放行白名单外的包时，
 * 在 EXCEPTIONS 里逐条写理由，让放行留痕，而不是把整个表达式加进白名单。
 *
 *   pnpm check:licenses
 */

import { spawnSync } from 'node:child_process'

/** 可接受的生产依赖许可：全部是宽松许可，或明确等价于公有领域。 */
const ALLOWED = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'BlueOak-1.0.0',
  'Unlicense',
  'CC0-1.0',
  'Python-2.0',
  'Zlib',
])

/**
 * 逐包豁免：`包名` → 理由。仅在没有替代依赖时使用，并在 PR 里说明。
 * 例：{ 'left-pad': 'MIT 缺失声明，作者在 issue #12 确认' }
 * @type {Record<string, string>}
 */
const EXCEPTIONS = {}

const result = spawnSync('pnpm', ['licenses', 'list', '--prod', '--json'], {
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024,
})

if (result.status !== 0) {
  console.error('✗ 无法读取依赖许可清单')
  console.error(result.stderr.trim() || `pnpm 退出码 ${result.status}`)
  process.exit(1)
}

/** @type {Record<string, { name: string, versions: string[], license: string }[]>} */
const byLicense = JSON.parse(result.stdout)

const violations = []
const unknown = []

for (const [expression, packages] of Object.entries(byLicense)) {
  for (const pkg of packages) {
    const declaration = pkg.license || expression
    if (EXCEPTIONS[pkg.name]) continue
    if (ALLOWED.has(declaration)) continue
    if (declaration.startsWith('UNKNOWN') || declaration === '') {
      unknown.push(`${pkg.name}@${pkg.versions.join(',')}`)
      continue
    }
    violations.push(`${pkg.name}@${pkg.versions.join(',')}：${declaration}`)
  }
}

const packageCount = Object.values(byLicense).reduce((sum, list) => sum + list.length, 0)

if (violations.length === 0 && unknown.length === 0) {
  const summary = Object.entries(byLicense)
    .map(([expression, list]) => `${expression}×${list.length}`)
    .join('、')
  console.log(`✓ 生产依赖 ${packageCount} 个，许可全部在白名单内（${summary}）`)
  process.exit(0)
}

if (violations.length > 0) {
  console.error(`✗ ${violations.length} 个生产依赖的许可不在白名单内：`)
  for (const item of violations) console.error(`  - ${item}`)
}
if (unknown.length > 0) {
  console.error(`✗ ${unknown.length} 个生产依赖缺少可识别的许可声明：`)
  for (const item of unknown) console.error(`  - ${item}`)
}
console.error('处理方式：换用宽松许可的替代依赖，或在 scripts/check-licenses.mjs 的 EXCEPTIONS 里写理由')
process.exit(1)
