/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 体积门的行为测试（规格 0004 §3.8、AC-0004-60 / AC-0004-61）。
 *
 * 口径：`增量 = 当前 client bundle 的 gzip -9 字节数 − 基线`，`增量 >= 61440` 判红。
 * 基线是「同 profile 未启用本插件时」的 gzip 字节数（`scripts/client-size-baseline.json`），
 * 缺失即失败，不静默通过，也不接受环境变量或参数改预算。
 *
 * 测试用临时仓库布局（把脚本复制到 `<tmp>/scripts/`，脚本以自身位置推 `REPO_ROOT`），
 * 因此不改动仓库里的真产物，也不需要在测试里先 `pnpm build`。
 */
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

import { afterEach, describe, expect, it } from 'vitest'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SCRIPT = join(REPO_ROOT, 'scripts', 'check-client-size.mjs')
const BUDGET_BYTES = 60 * 1024

const tempDirs: string[] = []

afterEach(() => {
  tempDirs.length = 0
})

/** 造一个不可压缩的 bundle，返回其 gzip -9 字节数（即脚本会读到的 current）。 */
function bundleOf(size: number): { bytes: Buffer; gzipBytes: number } {
  const bytes = randomBytes(size)
  return { bytes, gzipBytes: gzipSync(bytes, { level: 9 }).byteLength }
}

function fixture(options: { bundleSize?: number; baselineText?: string }): {
  root: string
  bundleGzipBytes: number
} {
  const root = mkdtempSync(join(tmpdir(), 'po-check-size-'))
  tempDirs.push(root)
  mkdirSync(join(root, 'scripts'), { recursive: true })
  mkdirSync(join(root, 'dist', 'client'), { recursive: true })
  copyFileSync(SCRIPT, join(root, 'scripts', 'check-client-size.mjs'))

  let bundleGzipBytes = 0
  if (options.bundleSize !== undefined) {
    const bundle = bundleOf(options.bundleSize)
    bundleGzipBytes = bundle.gzipBytes
    writeFileSync(join(root, 'dist', 'client', 'client.js'), bundle.bytes)
  }
  if (options.baselineText !== undefined) {
    writeFileSync(join(root, 'scripts', 'client-size-baseline.json'), options.baselineText)
  }
  return { root, bundleGzipBytes }
}

function runIn(root: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'check-client-size.mjs')], { encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

const baselineJson = (gzipBytes: number): string =>
  JSON.stringify({ gzipBytes, rawBytes: 159, definition: '同 profile 未启用本插件时的模块外壳', how: '见 docs/dev/client-size.md' })

describe('体积门：相对基线增量口径（AC-0004-60）', () => {
  it('增量低于预算时通过，并打印 current / 基线 / 增量 / 预算', () => {
    const probe = bundleOf(70000)
    const { root } = fixture({ bundleSize: 70000, baselineText: baselineJson(probe.gzipBytes - (BUDGET_BYTES - 1)) })
    const { status, stdout } = runIn(root)
    expect(status).toBe(0)
    expect(stdout).toContain('增量')
    expect(stdout).toContain('基线')
    expect(stdout).toContain(String(BUDGET_BYTES))
  })

  it('增量恰好等于预算（61440）即判红，不再放过边界', () => {
    const probe = bundleOf(70000)
    const { root } = fixture({ bundleSize: 70000, baselineText: baselineJson(probe.gzipBytes - BUDGET_BYTES) })
    const { status, stderr } = runIn(root)
    expect(status).toBe(1)
    expect(stderr).toContain(String(BUDGET_BYTES))
    expect(stderr).toContain('增量')
  })

  it('增量超过预算 1 字节即判红', () => {
    const probe = bundleOf(70000)
    const { root } = fixture({ bundleSize: 70000, baselineText: baselineJson(probe.gzipBytes - (BUDGET_BYTES + 1)) })
    expect(runIn(root).status).toBe(1)
  })

  it('bundle 比基线还小时（负增量）通过', () => {
    const probe = bundleOf(1000)
    const { root } = fixture({ bundleSize: 1000, baselineText: baselineJson(probe.gzipBytes + 5000) })
    const { status, stdout } = runIn(root)
    expect(status).toBe(0)
    expect(stdout).toContain('-')
  })
})

describe('体积门：基线缺失与损坏必须显式失败（AC-0004-60）', () => {
  const RECOMPUTE = '复算：node scripts/check-client-size.mjs --measure-baseline --write'

  it('基线文件缺失 → 失败，并给出复算命令', () => {
    const { root } = fixture({ bundleSize: 1000 })
    const { status, stderr } = runIn(root)
    expect(status).toBe(1)
    expect(stderr).toContain('client-size-baseline.json')
    expect(stderr).toContain('--measure-baseline')
    expect(stderr).toContain(RECOMPUTE)
  })

  it('基线文件不是合法 JSON → 失败、点名文件并给出同一复算命令', () => {
    const { root } = fixture({ bundleSize: 1000, baselineText: '{ not json' })
    const { status, stderr } = runIn(root)
    expect(status).toBe(1)
    expect(stderr).toContain('client-size-baseline.json')
    expect(stderr).toContain('--measure-baseline')
    expect(stderr).toContain(RECOMPUTE)
  })

  it('基线缺 gzipBytes 或不是非负整数 → 失败并给出复算命令', () => {
    for (const text of [JSON.stringify({ rawBytes: 1 }), JSON.stringify({ gzipBytes: -1 }), JSON.stringify({ gzipBytes: 1.5 }), JSON.stringify({ gzipBytes: '141' })]) {
      const { root } = fixture({ bundleSize: 1000, baselineText: text })
      const { status, stderr } = runIn(root)
      expect(status, text).toBe(1)
      expect(stderr, text).toContain('gzipBytes')
      expect(stderr, text).toContain('--measure-baseline')
    }
  })

  it('构建产物缺失 → 失败并提示先 build', () => {
    const { root } = fixture({ baselineText: baselineJson(141) })
    const { status, stderr } = runIn(root)
    expect(status).toBe(1)
    expect(stderr).toContain('dist/client/client.js')
  })
})

describe('体积门：阈值不可豁免（AC-0004-61）', () => {
  const source = readFileSync(SCRIPT, 'utf8')

  it('脚本里 BUDGET_BYTES 仍是 60 * 1024 = 61440', () => {
    expect(source).toMatch(/const BUDGET_BYTES = 60 \* 1024/)
    expect(BUDGET_BYTES).toBe(61440)
  })

  it('没有环境变量或命令行开关能改预算 / 跳过判定', () => {
    expect(source).not.toMatch(/process\.env/)
    expect(source).not.toMatch(/--budget|--skip|--force|--allow|--ignore/)
  })

  it('仓库里的基线文件自洽：整数、非负、小于预算，且写明来源', () => {
    const file = join(REPO_ROOT, 'scripts', 'client-size-baseline.json')
    expect(existsSync(file)).toBe(true)
    const baseline = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    expect(Number.isInteger(baseline.gzipBytes)).toBe(true)
    expect(baseline.gzipBytes as number).toBeGreaterThan(0)
    expect(baseline.gzipBytes as number).toBeLessThan(BUDGET_BYTES)
    expect(typeof baseline.definition).toBe('string')
    expect((baseline.definition as string).trim()).not.toBe('')
    expect(typeof baseline.how).toBe('string')
    expect((baseline.how as string).trim()).not.toBe('')
  })

  it('基线可复算：--measure-baseline 现算的值与文件记录一致', () => {
    const file = join(REPO_ROOT, 'scripts', 'client-size-baseline.json')
    const recorded = (JSON.parse(readFileSync(file, 'utf8')) as { gzipBytes: number }).gzipBytes
    const measured = spawnSync(process.execPath, [SCRIPT, '--measure-baseline'], { encoding: 'utf8' })
    expect(measured.status, measured.stderr).toBe(0)
    const value = Number(/gzip9=(\d+)/.exec(measured.stdout)?.[1])
    expect(value).toBe(recorded)
  })
})

describe('体积门：真实仓库一次完整运行', () => {
  it('产物存在时真实门通过（未 build 则跳过，由 pnpm build && pnpm check:size 覆盖）', () => {
    if (!existsSync(join(REPO_ROOT, 'dist', 'client', 'client.js'))) return
    const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })
    expect(result.status, result.stderr).toBe(0)
  })
})
