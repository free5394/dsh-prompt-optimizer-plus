/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * AC-0002-23：围栏与前缀剥离；剥后为空则交调用方报 `E_EMPTY_OUTPUT`。
 */

import { describe, expect, it } from 'vitest'
import { normalizeOutput } from '../../../src/host/engine/normalize'

describe('AC-0002-23 输出归一化', () => {
  it('剥掉单层围栏，保留正文', () => {
    const out = normalizeOutput('```markdown\n# 角色\n你是复盘教练\n```')
    expect(out.text).toBe('# 角色\n你是复盘教练')
    expect(out.stripped).toContain('fence:markdown')
  })

  it('围栏正文里还有未配对围栏时不剥（避免吃掉用户内容）', () => {
    const raw = '```\n示例：\n```js\nconst a = 1\n```\n```'
    const out = normalizeOutput(raw)
    expect(out.stripped).not.toContain('fence:none')
    expect(out.text).toContain('const a = 1')
  })

  it('剥中文前缀与冒号', () => {
    expect(normalizeOutput('优化后的提示词：\n# 步骤\n1. 收集数据').text).toBe('# 步骤\n1. 收集数据')
    expect(normalizeOutput('以下是优化后的提示词：内容').text).toBe('内容')
  })

  it('剥英文前缀', () => {
    expect(normalizeOutput("Here's the optimized prompt: do it").text).toBe('do it')
  })

  it('围栏与前缀叠在一起时都剥', () => {
    const out = normalizeOutput('```markdown\n优化后的提示词：完成\n```')
    expect(out.text).toBe('完成')
    expect(out.stripped).toEqual(['fence:markdown', 'prefix'])
  })

  it('剥成空时返回空串，由调用方判 E_EMPTY_OUTPUT', () => {
    expect(normalizeOutput('```\n\n```').text).toBe('')
    expect(normalizeOutput('   ').text).toBe('')
    expect(normalizeOutput('优化后的提示词：').text).toBe('')
  })

  it('不剥正文中间的前缀与围栏', () => {
    const text = '第一段\n优化后的提示词：这不是前缀\n```code```'
    expect(normalizeOutput(text).text).toContain('优化后的提示词：这不是前缀')
  })
})