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
const UPSTREAM_FILES: Record<string, string> = {
  'template/processor.ts': 'export class TemplateProcessor {}\n',
  'templates/optimize/zh/system-default.md': '# 系统提示词\n',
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
      role: path.startsWith('template/') ? 'processor' : 'template',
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
    mkdirSync(dirname(join(vendor, path)), { recursive: true })
    writeFileSync(join(vendor, path), content)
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

  it('清单结构不合法（fileCount 不符）即退出 1', () => {
    const manifest = JSON.parse(readFileSync(workspace.manifestPath, 'utf8'))
    manifest.fileCount = manifest.files.length + 1
    writeFileSync(workspace.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    const result = run(workspace, ['--check'])
    expect(result.status).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain('fileCount')
  })

  it('commit 不是十六进制即退出 1', () => {
    const manifest = JSON.parse(readFileSync(workspace.manifestPath, 'utf8'))
    manifest.commit = 'main'
    writeFileSync(workspace.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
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
    writeFileSync(join(workspace.upstream, 'template/processor.ts'), updated)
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
    rmSync(join(workspace.upstream, 'template/processor.ts'))
    const result = run(workspace, ['--manifest', '--from', workspace.upstream])
    expect(result.status).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain('template/processor.ts')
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
