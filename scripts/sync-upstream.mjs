#!/usr/bin/env node
/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * vendor 上游同步脚本（规格 0001 §3.5、PRD §5.3）。三个模式，全部离线运行：
 *
 *   --check                   校验 vendor/prompt-optimizer/UPSTREAM.json 自洽，
 *                             并对 vendor 内已存在的上游正文逐字节比对指纹。
 *                             漂移即退出 1，并列出漂移文件（AC-0001-33）。
 *   --manifest --from <dir>   按清单里的路径从上游检出目录重算 sha256，重写清单。
 *                             连续跑两次不再产生 diff（AC-0001-11 / AC-0001-34）。
 *   --update   --from <dir>   升级入口：先做 --manifest 的事，再从 <dir> 的 git 检出
 *                             取 HEAD / 提交时间 / 上游版本写回清单头三字段。
 *
 * 为什么不联网拉取：M0/M1 的上游升级是低频人工动作（§6 更新流程），由维护者准备
 * 一份检出目录即可，CI 不该为了「检查」去访问第三方仓库。
 *
 * 退出码：0 通过，1 漂移或不合法，2 用法错误。
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_VENDOR_DIR = join(REPO_ROOT, 'vendor', 'prompt-optimizer')
const MANIFEST_NAME = 'UPSTREAM.json'

const USAGE = `用法：
  node scripts/sync-upstream.mjs --check [--vendor <dir>]
  node scripts/sync-upstream.mjs --check [--from <上游检出目录>] [--vendor <dir>]
  node scripts/sync-upstream.mjs --manifest --from <上游检出目录> [--vendor <dir>]
  node scripts/sync-upstream.mjs --update   --from <上游检出目录> [--vendor <dir>]

  --check     校验清单自洽与正文指纹（默认模式）
  --manifest  按清单路径重算 sha256，重写 ${MANIFEST_NAME}
  --update    重算指纹并刷新 commit / commitDate / upstreamVersion
  --from      上游仓库检出目录（--manifest / --update 必填；--check 给了则额外做逐字节比对）
  --vendor    vendor 目录，默认 vendor/prompt-optimizer`

function fail(message) {
  console.error(`✗ ${message}`)
  process.exitCode = 1
}

function usage(message) {
  console.error(`✗ ${message}\n\n${USAGE}`)
  process.exit(2)
}

function parseArgs(argv) {
  const options = { mode: 'check', vendor: DEFAULT_VENDOR_DIR, from: undefined }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--check') options.mode = 'check'
    else if (arg === '--manifest') options.mode = 'manifest'
    else if (arg === '--update') options.mode = 'update'
    else if (arg === '--from') options.from = argv[++index]
    else if (arg === '--vendor') options.vendor = argv[++index]
    else if (arg === '--help' || arg === '-h') options.mode = 'help'
    else usage(`未知参数：${arg}`)
  }
  if (options.mode === 'help') {
    console.log(USAGE)
    process.exit(0)
  }
  if (options.from === undefined && options.mode !== 'check') {
    usage(`${options.mode === 'update' ? '--update' : '--manifest'} 必须配合 --from <上游检出目录>`)
  }
  if (options.from !== undefined) options.from = resolve(options.from)
  return options
}

/** 上游仓库路径 → vendor 内落点，规则见规格 §3.1。 */
const UPSTREAM_TEMPLATE_PREFIX = 'packages/core/src/services/template/'

function vendorRelPath(upstreamPath) {
  if (!upstreamPath.startsWith(UPSTREAM_TEMPLATE_PREFIX)) {
    throw new Error(`清单路径不在规格 §3.1 的映射范围内：${upstreamPath}`)
  }
  const rest = upstreamPath.slice(UPSTREAM_TEMPLATE_PREFIX.length)
  return rest.startsWith('default-templates/')
    ? join('templates', rest.slice('default-templates/'.length))
    : join('template', rest)
}

/** 读文件并算指纹；三处调用都要「读 + 算」，收在这里免得各写一遍。 */
async function digestOf(path) {
  return sha256(await readFile(path))
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

async function readManifest(vendorDir) {
  const manifestPath = join(vendorDir, MANIFEST_NAME)
  if (!existsSync(manifestPath)) {
    throw new Error(`找不到 ${manifestPath}；先确认 vendor 目录，或按 docs/dev/vendor-manifest.md 生成清单`)
  }
  const raw = await readFile(manifestPath, 'utf8')
  let manifest
  try {
    manifest = JSON.parse(raw)
  } catch (error) {
    throw new Error(`${manifestPath} 不是合法 JSON：${error.message}`, { cause: error })
  }
  return { manifest, manifestPath, raw }
}

/** 清单自洽：不依赖任何外部输入，纯结构校验。 */
function inspectManifest(manifest) {
  const problems = []
  if (typeof manifest.repo !== 'string' || manifest.repo.length === 0) problems.push('repo 缺失')
  if (typeof manifest.commit !== 'string' || !/^[0-9a-f]{40,64}$/.test(manifest.commit)) {
    problems.push(`commit 不是 40–64 位小写十六进制：${JSON.stringify(manifest.commit)}`)
  }
  if (typeof manifest.commitDate !== 'string' || Number.isNaN(Date.parse(manifest.commitDate))) {
    problems.push(`commitDate 不是可解析时间：${JSON.stringify(manifest.commitDate)}`)
  }
  if (typeof manifest.upstreamVersion !== 'string' || manifest.upstreamVersion.length === 0) {
    problems.push('upstreamVersion 缺失')
  }
  if (typeof manifest.license !== 'string' || manifest.license.length === 0) problems.push('license 缺失')
  if (!Array.isArray(manifest.files)) {
    problems.push('files 不是数组')
    return { problems, paths: [] }
  }
  if (manifest.fileCount !== manifest.files.length) {
    problems.push(`fileCount=${manifest.fileCount} 与 files.length=${manifest.files.length} 不一致`)
  }
  const seen = new Set()
  const paths = []
  for (const [index, file] of manifest.files.entries()) {
    const label = `files[${index}]`
    if (typeof file?.path !== 'string' || file.path.length === 0) {
      problems.push(`${label}.path 缺失`)
      continue
    }
    if (seen.has(file.path)) problems.push(`${label}.path 重复：${file.path}`)
    seen.add(file.path)
    if (typeof file?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256)) {
      problems.push(`${label}.sha256 不是 64 位小写十六进制：${file.path}`)
    }
    if (typeof file?.role !== 'string' || file.role.length === 0) {
      problems.push(`${label}.role 缺失：${file.path}`)
    }
    paths.push(file.path)
  }
  return { problems, paths }
}

async function check(options) {
  const { manifest, manifestPath } = await readManifest(options.vendor)
  const { problems, paths } = inspectManifest(manifest)
  for (const problem of problems) fail(`清单不合法：${problem}`)

  const drifted = []
  let verified = 0
  for (const file of manifest.files ?? []) {
    if (typeof file?.path !== 'string') continue
    const localPath = join(options.vendor, vendorRelPath(file.path))
    if (!existsSync(localPath)) continue
    const digest = await digestOf(localPath)
    verified += 1
    if (digest !== file.sha256) drifted.push(`${file.path}（清单 ${file.sha256} ≠ vendor ${digest}）`)
  }

  // 给了上游检出目录时，再对着锁定的 commit 逐字节核对一次清单本身。
  let upstreamChecked = 0
  if (options.from) {
    if (!existsSync(options.from)) fail(`--from 目录不存在：${options.from}`)
    for (const file of manifest.files ?? []) {
      if (typeof file?.path !== 'string') continue
      const sourcePath = join(options.from, file.path)
      if (!existsSync(sourcePath)) {
        drifted.push(`${file.path}（上游检出不完整：文件不存在）`)
        continue
      }
      const digest = await digestOf(sourcePath)
      upstreamChecked += 1
      if (digest !== file.sha256) drifted.push(`${file.path}（清单 ${file.sha256} ≠ 上游 ${digest}）`)
    }
  }

  if (drifted.length > 0) {
    for (const file of drifted) console.error(`✗ 指纹漂移：${file}`)
    fail(`共 ${drifted.length} 处漂移；清单 ${paths.length} 个文件，vendor 内比对 ${verified} 个，上游比对 ${upstreamChecked} 个。`)
  }

  const pending = paths.length - verified
  console.log(
    `✓ ${manifest.repo}@${manifest.commit.slice(0, 12)}：清单 ${paths.length} 个文件自洽` +
      (verified > 0 ? `，${verified} 个 vendor 正文指纹一致` : '，vendor 内暂无正文') +
      (pending > 0 ? `，${pending} 个待 M1 引入正文` : '') +
      (options.from ? `，${upstreamChecked} 个已与上游检出逐字节核对` : '') +
      `（${manifestPath}）`,
  )
}

/** 重算指纹；返回重写后的清单对象与是否发生变化的标记。 */
async function recompute(options, { refreshMeta }) {
  const { manifest } = await readManifest(options.vendor)
  const { problems } = inspectManifest(manifest)
  const blocking = problems.filter((problem) => !problem.startsWith('fileCount='))
  if (blocking.length > 0) throw new Error(`清单不合法，先修清单再重算：${blocking.join('；')}`)
  if (!existsSync(options.from)) throw new Error(`--from 目录不存在：${options.from}`)

  const files = []
  const missing = []
  for (const file of manifest.files) {
    const sourcePath = join(options.from, file.path)
    if (!existsSync(sourcePath)) {
      missing.push(file.path)
      continue
    }
    files.push({ ...file, sha256: await digestOf(sourcePath) })
  }
  if (missing.length > 0) {
    throw new Error(`上游检出目录里缺少 ${missing.length} 个清单文件：\n  ${missing.join('\n  ')}`)
  }

  const next = { ...manifest, files, fileCount: files.length }
  if (refreshMeta) {
    next.commit = git(options.from, ['rev-parse', 'HEAD']).trim()
    next.commitDate = git(options.from, ['show', '-s', '--format=%cI', 'HEAD']).trim()
    next.upstreamVersion = readUpstreamVersion(options.from)
    if (next.commit !== manifest.commit) {
      console.log(`· 上游 commit：${manifest.commit.slice(0, 12)} → ${next.commit.slice(0, 12)}`)
    }
  }
  return { manifest: next, previous: manifest }
}

function git(cwd, args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
  } catch (error) {
    throw new Error(`git ${args.join(' ')} 失败（${cwd}）：${error.message}`, { cause: error })
  }
}

function readUpstreamVersion(from) {
  const packagePath = join(from, 'package.json')
  if (!existsSync(packagePath)) return 'unknown'
  try {
    return JSON.parse(readFileSync(packagePath, 'utf8')).version ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

async function write(options, manifest) {
  const { manifestPath, raw } = await readManifest(options.vendor)
  const next = `${JSON.stringify(manifest, null, 2)}\n`
  if (next === raw) {
    console.log(`✓ 清单无变化（${manifestPath}）`)
    return
  }
  await writeFile(manifestPath, next, 'utf8')
  console.log(`✓ 已重写 ${manifestPath}（${manifest.fileCount} 个文件）`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.mode === 'check') {
    await check(options)
    return
  }
  const { manifest } = await recompute(options, { refreshMeta: options.mode === 'update' })
  await write(options, manifest)
}

main().catch((error) => {
  console.error(`✗ ${error.message}`)
  process.exitCode = 1
})
