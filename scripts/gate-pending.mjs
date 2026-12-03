#!/usr/bin/env node
/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * M0 占位门：依赖许可白名单与契约一致性的真实实现属 M1（D9b / D13）。
 * 本脚本刻意以退出码 1 结束，并在 stdout/stderr/GitHub Step Summary 三处写 SKIP，
 * 因为静默通过会让 M1 误以为门已在（规格 0001 §6）。
 *
 * CI 里这两个步骤带 continue-on-error: true，所以骨架期不会把主线打红；
 * 补齐真实实现时，删掉 continue-on-error 并把命令换成真实脚本即可。
 */
const GATES = {
  licenses: '依赖许可白名单（AGPL 兼容性核对）',
  contracts: '契约一致性（contracts/ → docs/dev/contracts.md 生成物零 diff）',
}

const name = process.argv[2]
const label = GATES[name]
if (label === undefined) {
  console.error(`✗ 未知门：${name}；可选：${Object.keys(GATES).join(' / ')}`)
  process.exit(2)
}

const line = `SKIP: 门「${label}」在 M0 未实现（M1 补齐）`
console.error(`\n==============================================`)
console.error(line)
console.error(`这不是通过，是明确的未实现标记；详见 docs/dev/dev-setup.md §4。`)
console.error(`==============================================\n`)

if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs')
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ⚠️ ${line}\n`)
}
process.exit(1)
