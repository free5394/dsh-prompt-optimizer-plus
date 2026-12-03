/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * sync-upstream.mjs 的行为测试。M0 的 vendor 内没有上游正文（正文随 M1 引入），
 * 所以「篡改一字节必须变红」这条能力用临时夹具证明，而不是靠在仓库里改真文件。
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SCRIPT = join(REPO_ROOT, 'scripts', 'sync-upstream.mjs')

const COMMIT = '36879f09fa63af8b9df52d02a10ba125bcd919e4'
const UPSTREAM_PREFIX = 'packages/core/src/services/template/'
const PROCESSOR = `${UPSTREAM_PREFIX}processor.ts`
const TEMPLATE = `${UPSTREAM_PREFIX}default-templates/optimize/zh/general-optimize.ts`
const UPSTREAM_FILES: Record<string, string> = {
  [PROCESSOR]: 'export class TemplateProcessor {}\n',
  [TEMPLATE]: 'export default "系统提示词"\n',
}

/** 上游路径 → vendor 落点，规则同规格 §3.1，测试侧独立实现一份以免与脚本同错。 */
function vendorPathOf(upstreamPath: string): string {
  const rest = upstreamPath.slice(UPSTREAM_PREFIX.length)
  return rest.startsWith('default-templates/')
    ? join('templates', rest.slice('default-templates/'.length))
    : join('template', rest)
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function manifestFor(files: Record<string, string>) {
  return {
    repo: 'linshenkx/prompt-optimizer',
    commit: COMMIT,
    commitDate: '2026-12-02T20:20:32+08:00',
    upstreamVersion: '2.18.0',
    license: 'AGPL-3.0-only',
    fileCount: Object.keys(files).length,
    files: Object.entries(files).map(([path, content]) => ({
      path,
      sha256: sha256(content),
      role: path.startsWith(`${UPSTREAM_PREFIX}default-templates/`) ? 'template' : 'processor',
    })),
  }
}

interface Workspace {
  root: string
  upstream: string
  vendor: string
  manifestPath: string
}

function prepare(files: Record<string, string> = UPSTREAM_FILES): Workspace {
  const root = mkdtempSync(join(tmpdir(), 'sync-upstream-'))
  const upstream = join(root, 'upstream')
  const vendor = join(root, 'vendor')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(upstream, path)), { recursive: true })
    writeFileSync(join(upstream, path), content)
    const vendorPath = join(vendor, vendorPathOf(path))
    mkdirSync(dirname(vendorPath), { recursive: true })
    writeFileSync(vendorPath, content)
  }
  const manifestPath = join(vendor, 'UPSTREAM.json')
  writeFileSync(manifestPath, `${JSON.stringify(manifestFor(files), null, 2)}\n`)
  return { root, upstream, vendor, manifestPath }
}

function run(workspace: Workspace, args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args, '--vendor', workspace.vendor], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
}

function writeManifest(workspace: Workspace, mutate: (manifest: Record<string, unknown>) => void) {
  const manifest = JSON.parse(readFileSync(workspace.manifestPath, 'utf8'))
  mutate(manifest)
  writeFileSync(workspace.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
}

describe('sync-upstream --check', () => {
  let workspace: Workspace

  beforeEach(() => {
    workspace = prepare()
  })

  afterEach(() => {
    rmSync(workspace.root, { recursive: true, force: true })
  })

  it('干净 vendor 通过', () => {
    const result = run(workspace, ['--check'])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('自洽')
  })

  it('篡改一字节即退出 1 并点出文件', () => {
    writeFileSync(join(workspace.vendor, 'template/processor.ts'), 'export class TemplateProcessor { }\n')
    const result = run(workspace, ['--check'])
    expect(result.status).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain('template/processor.ts')
  })

  it('正文只有按规格 §3.1 布局落位才参与比对', () => {
    // 把正文放到上游原路径下（而不是 vendor 布局下），既不算已比对，也不该报错：
    // 照上游路径去 join，M1 引入正文后永远匹配不上，这条测试就是防那个坑。
    rmSync(join(workspace.vendor, 'template/processor.ts'))
    mkdirSync(join(workspace.vendor, UPSTREAM_PREFIX), { recursive: true })
    writeFileSync(join(workspace.vendor, PROCESSOR), UPSTREAM_FILES[PROCESSOR] ?? '')
    const result = run(workspace, ['--check'])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('1 个待 M1 引入正文')
  })

  it('清单路径不在映射范围内即退出 1，而不是静默跳过', () => {
    writeManifest(workspace, (manifest) => {
      const files = manifest.files as { path: string }[]
      if (files[0]) files[0].path = 'template/processor.ts'
    })
    const result = run(workspace, ['--check'])
    expect(result.status).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain('映射范围')
  })

  it('给 --from 时对着上游检出逐字节核对，上游漂移即退出 1', () => {
    const clean = run(workspace, ['--check', '--from', workspace.upstream])
    expect(clean.status, clean.stderr).toBe(0)
    expect(clean.stdout).toContain('上游检出逐字节核对')

    writeFileSync(join(workspace.upstream, PROCESSOR), 'export class TemplateProcessor { v2 = 1 }\n')
    const drifted = run(workspace, ['--check', '--from', workspace.upstream])
    expect(drifted.status).toBe(1)
    expect(`${drifted.stdout}${drifted.stderr}`).toContain('上游')
  })

  it('给 --from 但上游检出缺文件即退出 1', () => {
    rmSync(join(workspace.upstream, PROCESSOR))
    const result = run(workspace, ['--check', '--from', workspace.upstream])
    expect(result.status).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain('上游检出不完整')
  })

  it('清单结构不合法（fileCount 不符）即退出 1', () => {
    writeManifest(workspace, (manifest) => {
      manifest.fileCount = (manifest.files as unknown[]).length + 1
    })
    const result = run(workspace, ['--check'])
    expect(result.status).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain('fileCount')
  })

  it('commit 不是十六进制即退出 1', () => {
    writeManifest(workspace, (manifest) => {
      manifest.commit = 'main'
    })
    const result = run(workspace, ['--check'])
    expect(result.status).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain('commit')
  })
})

describe('sync-upstream --manifest', () => {
  let workspace: Workspace

  beforeEach(() => {
    workspace = prepare()
  })

  afterEach(() => {
    rmSync(workspace.root, { recursive: true, force: true })
  })

  it('上游内容变更后重算指纹，--check 恢复通过（等价于一次重新 vendor）', () => {
    const updated = 'export class TemplateProcessor { version = 2 }\n'
    writeFileSync(join(workspace.upstream, PROCESSOR), updated)
    writeFileSync(join(workspace.vendor, 'template/processor.ts'), updated)

    // 清单还停在旧指纹：这时必须红，否则「重新 vendor 但忘了同步清单」会被放行。
    expect(run(workspace, ['--check']).status).toBe(1)
    const fixed = run(workspace, ['--manifest', '--from', workspace.upstream])
    expect(fixed.status, fixed.stderr).toBe(0)
    expect(run(workspace, ['--check']).status).toBe(0)
  })

  it('连跑两次不产生 diff（幂等）', () => {
    const first = run(workspace, ['--manifest', '--from', workspace.upstream])
    expect(first.status, first.stderr).toBe(0)
    const afterFirst = readFileSync(workspace.manifestPath, 'utf8')

    const second = run(workspace, ['--manifest', '--from', workspace.upstream])
    expect(second.status, second.stderr).toBe(0)
    expect(readFileSync(workspace.manifestPath, 'utf8')).toBe(afterFirst)
    expect(second.stdout).toContain('无变化')
  })

  it('清单文件在上游缺失时明确报缺，不静默跳过', () => {
    rmSync(join(workspace.upstream, PROCESSOR))
    const result = run(workspace, ['--manifest', '--from', workspace.upstream])
    expect(result.status).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain(PROCESSOR)
  })

  it('缺少 --from 按用法错误退出 2', () => {
    const result = getUsageError(workspace)
    expect(result.status).toBe(2)
  })
})

function getUsageError(workspace: Workspace) {
  return spawnSync(process.execPath, [SCRIPT, '--manifest', '--vendor', workspace.vendor], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
}
