/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 输出归一化：把模型产出削成「可直接回填输入框」的正文。
 * 规则来源：规格 0002 §2.8、AC-0002-23。
 *
 * 两条路径共用一套规则：
 * - `normalizeOutput(raw)`：离线整段处理（测试与日志复核用）；
 * - `StreamingNormalizer`：边收边发（AC-0002-21 要求不攒包），只在开头与结尾做缓冲。
 */

export interface NormalizeResult {
  readonly text: string
  /** 剥掉的东西，按发生顺序记录，便于 debug 日志（不含正文本身）。 */
  readonly stripped: readonly string[]
}

/** 常见的前缀寒暄。匹配时不区分大小写，允许后接冒号或换行。 */
const PREFIXES: readonly RegExp[] = [
  /^(?:优化后的|改写后的|改进后的)(?:提示词|prompt)\s*[:：]\s*/i,
  /^(?:以下是|这里是)(?:优化|改写|改进)(?:后|过的)(?:的)?(?:提示词|prompt)\s*[:：]\s*/i,
  /^here(?:'s| is) the (?:optimized|improved|rewritten) prompt\s*[:：]\s*/i,
]

/** 尾部可能构成闭合围栏的最短缓冲区：三个反引号 + 前面可能的一个换行。 */
const TAIL_SIZE = 4

/**
 * 剥离成对围栏与固定前缀。只剥一层：模型多包一层是噪声，无限剥会吃掉正文里的代码块。
 * 产出为空时由调用方报 `E_EMPTY_OUTPUT` —— 这里不替调用方做失败决策。
 */
export function normalizeOutput(raw: string): NormalizeResult {
  const stripped: string[] = []
  let text = raw.trim()

  const fenced = stripFence(text)
  if (fenced) {
    text = fenced.text.trim()
    stripped.push(`fence:${fenced.lang || 'none'}`)
  }

  for (const prefix of PREFIXES) {
    if (!prefix.test(text)) continue
    text = text.replace(prefix, '').trim()
    stripped.push('prefix')
    break
  }

  return { text, stripped }
}

function stripFence(text: string): { text: string; lang: string } | null {
  const open = /^```([\w+-]*)\r?\n/.exec(text)
  if (!open) return null
  if (!text.endsWith('```')) return null

  const body = text.slice(open[0].length, -3)
  // 正文里还有未配对的围栏时不吃：那多半是用户内容本身，剥了会改坏。
  if (body.includes('```')) return null
  return { text: body.trim(), lang: open[1] ?? '' }
}

/**
 * 流式归一化：开头缓冲到第一行结束再决定剥不剥前缀/围栏，结尾留 4 个字符等收尾。
 * `push` 返回此刻可以安全下发的正文（可能为空串）。
 */
export class StreamingNormalizer {
  readonly #stripped: string[] = []
  #pending = ''
  #tail = ''
  #fenced = false
  #started = false

  get stripped(): readonly string[] {
    return this.#stripped
  }

  /** 已经下发过的正文字数，用来判断是否发生了「零产出」。 */
  emitted = 0

  push(chunk: string): string {
    this.#pending += chunk
    const out: string[] = []

    if (!this.#started) {
      const decided = this.#decideStart()
      if (decided === null) return ''
      out.push(decided)
    } else if (this.#pending !== '') {
      out.push(this.#pending)
      this.#pending = ''
    }

    let body = out.join('')
    if (body === '') return ''

    // 保留尾部几个字符，等结尾再判断是不是闭合围栏
    const keep = this.#fenced ? TAIL_SIZE : 0
    this.#tail = (this.#tail + body).slice(-keep) || ''
    if (keep > 0) {
      body = body.slice(0, Math.max(0, body.length - (this.#fenced ? this.#tail.length : 0))) + ''
      if (body === '') return ''
    }
    return this.#release(body)
  }

  finish(): string {
    if (!this.#started) {
      const decided = this.#decideStart(true)
      this.#pending = ''
      if (decided) this.#tail += decided
      this.#started = true
    }

    let rest = this.#tail
    if (this.#fenced) {
      const trimmed = rest.replace(/```\s*$/, '')
      if (trimmed !== rest) this.#stripped.push('closing-fence')
      rest = trimmed
    }
    this.#tail = ''
    return this.#release(rest.trimEnd())
  }

  #decideStart(force = false): string | null {
    if (!force && this.#pending.length < 512 && !this.#pending.includes('\n')) return null

    let text = this.#pending
    this.#pending = ''

    const fence = /^\s*```([\w+-]*)\r?\n/.exec(text)
    if (fence) {
      this.#fenced = true
      this.#stripped.push(`fence:${fence[1] || 'none'}`)
      text = text.slice(fence[0].length)
    }

    for (const prefix of PREFIXES) {
      if (!prefix.test(text)) continue
      text = text.replace(prefix, '')
      this.#stripped.push('prefix')
      break
    }

    this.#started = true
    this.#tail = text.slice(-(this.#fenced ? TAIL_SIZE : 0)) || ''
    return this.#fenced ? text.slice(0, Math.max(0, text.length - this.#tail.length)) : text
  }

  #release(text: string): string {
    if (text === '') return ''
    this.emitted += text.length
    return text
  }
}