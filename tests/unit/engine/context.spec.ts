/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 规格 0002 的上下文收集断言：AC-0002-08（只取人类 user）、AC-0002-09（20 条/32768
 * 字符上限）、AC-0002-10（文本同构与派生字段）、AC-0002-11（开关与读取面降级）、
 * AC-0002-12（跨 provider 默认不携带）。
 */

import { describe, expect, it } from 'vitest'
import {
  collectContext,
  createSessionReader,
  type CollectContextInput,
  type SessionReader,
} from '../../../src/host/engine/context'

interface TestSource {
  readonly kind?: string
  readonly provider?: string
  readonly model?: string
}

interface TestMessage {
  readonly role: string
  readonly content: unknown
  readonly source?: TestSource
}

const HUMAN_SOURCE: TestSource = { kind: 'user' }

function human(content: string): TestMessage {
  return {
    role: 'user',
    content: [{ type: 'text', text: content }],
    source: HUMAN_SOURCE,
  }
}

function humanText(content: string): TestMessage {
  return { role: 'user', content, source: HUMAN_SOURCE }
}

function injected(content: string, kind: string): TestMessage {
  return {
    role: 'user',
    content: [{ type: 'text', text: content }],
    source: { kind },
  }
}

function assistant(provider: string): TestMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text: '上一轮回复' }],
    source: { kind: 'model', provider, model: 'test-model' },
  }
}

function system(content: string): TestMessage {
  return {
    role: 'system',
    content: [{ type: 'text', text: content }],
    source: { kind: 'system-prompt' },
  }
}

function run(
  messages: readonly unknown[],
  overrides: Partial<CollectContextInput> = {},
): { slice: ReturnType<typeof collectContext>; logs: string[]; reads: () => number } {
  const logs: string[] = []
  let reads = 0
  const reader: SessionReader = {
    currentMessages: () => {
      reads += 1
      return messages
    },
  }
  const slice = collectContext({
    enabled: true,
    routeProvider: 'deepseek',
    draft: '',
    reader,
    log: (message) => logs.push(message),
    ...overrides,
  })
  return { slice, logs, reads: () => reads }
}

describe('AC-0002-08 只取人类 user 消息', () => {
  it('排除 system、assistant、各类注入与 tool/developer 消息', () => {
    const { slice } = run([
      system('宿主系统提示'),
      human('第一条人类消息'),
      assistant('deepseek'),
      injected('运行时上下文注入', 'runtime-context'),
      injected('定时任务通知', 'schedule'),
      injected('目标续跑', 'goal'),
      { role: 'tool', content: '工具结果', source: { kind: 'tool' } },
      { role: 'developer', content: '开发者消息', source: { kind: 'model' } },
      human('第二条人类消息'),
    ])

    expect(slice.messages.map((message) => message.content)).toEqual([
      '第一条人类消息',
      '第二条人类消息',
    ])
    expect(slice.messages.every((message) => message.role === 'user')).toBe(true)
  })

  it('排除会话末端的当前草稿，但保留更早的同文消息', () => {
    const draft = '帮我把这段需求写清楚'
    const { slice } = run(
      [human('草稿同文'), human('中间消息'), human(draft)],
      { draft },
    )

    expect(slice.messages.map((message) => message.content)).toEqual(['草稿同文', '中间消息'])
  })

  it('草稿尚未写入会话时，不误删更早的同文历史消息', () => {
    const { slice } = run([human('同一句话'), assistant('deepseek')], {
      draft: '同一句话',
    })
    expect(slice.messages.map((message) => message.content)).toEqual(['同一句话'])
  })

  it('支持纯文本消息，跳过空消息与非消息形状', () => {
    const { slice } = run([
      null,
      '不是消息',
      42,
      humanText('纯文本人类消息'),
      humanText(''),
      { role: 'user', content: [{ type: 'image', data: 'base64' }], source: HUMAN_SOURCE },
      humanText('另一条'),
    ])

    expect(slice.messages.map((message) => message.content)).toEqual([
      '纯文本人类消息',
      '另一条',
    ])
  })

  it('没有 source 的普通 user 消息按人类消息处理', () => {
    const { slice } = run([{ role: 'user', content: '旧宿主消息' }])
    expect(slice.messages.map((message) => message.content)).toEqual(['旧宿主消息'])
  })
})

describe('AC-0002-09 20 条 / 32768 字符上限', () => {
  it('超过 20 条时保留最新的 20 条，cutBy 为 count', () => {
    const messages = Array.from({ length: 25 }, (_, index) =>
      human(`m${String(index + 1).padStart(2, '0')}`),
    )
    const { slice } = run(messages)

    expect(slice.messages).toHaveLength(20)
    expect(slice.messages[0]?.content).toBe('m06')
    expect(slice.messages[19]?.content).toBe('m25')
    expect(slice.cutBy).toBe('count')
  })

  it('正好 20 条且没有更早消息时 cutBy 为 null', () => {
    const messages = Array.from({ length: 20 }, (_, index) => human(`m${index}`))
    const { slice } = run(messages)
    expect(slice.messages).toHaveLength(20)
    expect(slice.cutBy).toBeNull()
  })

  it('按新到旧累计字符，超过 32768 时停止并记 chars', () => {
    const oldest = 'A'.repeat(12_768)
    const middle = 'B'.repeat(20_000)
    const newest = 'C'.repeat(100)
    const { slice } = run([human(oldest), human(middle), human(newest)])

    expect(slice.messages.map((message) => message.content.length)).toEqual([20_000, 100])
    expect(slice.messages[0]?.content.startsWith('B')).toBe(true)
    expect(slice.messages[1]?.content.startsWith('C')).toBe(true)
    expect(slice.cutBy).toBe('chars')
  })

  it('正好 32768 字符且没有更早消息时 cutBy 为 null', () => {
    const { slice } = run([human('A'.repeat(12_768)), human('B'.repeat(20_000))])
    expect(slice.messages).toHaveLength(2)
    expect(slice.cutBy).toBeNull()
  })

  it('单条超过 32768 字符时整条保留，不截断并记 chars', () => {
    const content = '超'.repeat(40_000)
    const { slice } = run([human(content)])

    expect(slice.messages).toHaveLength(1)
    expect(slice.messages[0]?.content).toBe(content)
    expect(slice.messages[0]?.content.length).toBe(40_000)
    expect(slice.text).toBe(`USER: ${content}`)
    expect(slice.cutBy).toBe('chars')
  })

  it('单条超长后不再尝试更早消息', () => {
    const { slice } = run([human('更早的消息'), human('超'.repeat(40_000))])
    expect(slice.messages).toHaveLength(1)
    expect(slice.messages[0]?.content).toBe('超'.repeat(40_000))
    expect(slice.cutBy).toBe('chars')
  })
})

describe('AC-0002-10 文本格式与派生字段', () => {
  it('text 与 formatConversationAsText 同构：ROLE: content、段间空行', () => {
    const { slice } = run([human('第一行\n第二行'), human('最后一条')])

    expect(slice.text).toBe('USER: 第一行\n第二行\n\nUSER: 最后一条')
    expect(slice.text).toBe(
      slice.messages.map((message) => `${message.roleLabel}: ${message.content}`).join('\n\n'),
    )
  })

  it('序号从 1 起，roleLabel/name/contentPreview 可直接用于渲染', () => {
    const longContent = '长'.repeat(250)
    const { slice } = run([human('第一条'), human(longContent)])

    expect(slice.messages.map((message) => message.index)).toEqual([1, 2])
    expect(slice.messages.map((message) => message.role)).toEqual(['user', 'user'])
    expect(slice.messages.map((message) => message.roleLabel)).toEqual(['USER', 'USER'])
    expect(slice.messages.map((message) => message.name)).toEqual(['USER', 'USER'])
    expect(slice.messages[0]?.contentPreview).toBe('第一条')
    expect(slice.messages[1]?.contentPreview).toHaveLength(200)
    expect(slice.messages[1]?.contentPreview).toBe('长'.repeat(200))
    expect(slice.messages.map((message) => message.isSelected)).toEqual([true, true])
    expect(slice.messages.map((message) => message.selectedMessage)).toEqual([true, true])
  })

  it('没有可携带消息时返回空切片，text 为空串', () => {
    const { slice } = run([system('只有系统提示'), assistant('deepseek')])

    expect(slice).toEqual({
      included: false,
      messages: [],
      text: '',
      cutBy: null,
      withheldBy: null,
    })
  })
})

describe('AC-0002-11 开关关闭与读取面降级', () => {
  it('开关关闭时返回 disabled，且完全不读取宿主', () => {
    const { slice, reads, logs } = run([human('不应被读取')], { enabled: false })

    expect(slice.withheldBy).toBe('disabled')
    expect(slice.included).toBe(false)
    expect(slice.messages).toEqual([])
    expect(reads()).toBe(0)
    expect(logs).toEqual([])
  })

  it('读取面缺席时降级为 unavailable，不抛错', () => {
    const logs: string[] = []
    const slice = collectContext({
      enabled: true,
      routeProvider: 'deepseek',
      draft: '',
      log: (message) => logs.push(message),
    })

    expect(slice.withheldBy).toBe('unavailable')
    expect(slice.included).toBe(false)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('读取面')
  })

  it('读取面抛异常时降级为 unavailable，并记录异常原因', () => {
    const logs: string[] = []
    const slice = collectContext({
      enabled: true,
      routeProvider: 'deepseek',
      draft: '',
      reader: {
        currentMessages: () => {
          throw new Error('session store closed')
        },
      },
      log: (message) => logs.push(message),
    })

    expect(slice.withheldBy).toBe('unavailable')
    expect(slice.messages).toEqual([])
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('session store closed')
  })

  it('读取面返回非数组时降级为 unavailable', () => {
    const logs: string[] = []
    const slice = collectContext({
      enabled: true,
      routeProvider: 'deepseek',
      draft: '',
      reader: { currentMessages: () => null as unknown as readonly unknown[] },
      log: (message) => logs.push(message),
    })

    expect(slice.withheldBy).toBe('unavailable')
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('不是消息数组')
  })

  it('createSessionReader 把 Session.deriveMessages 包成窄接口', () => {
    const reader = createSessionReader({
      deriveMessages: () => [human('来自 deriveMessages')],
    })
    expect(reader).toBeDefined()
    expect(reader!.currentMessages()).toHaveLength(1)
    expect(createSessionReader(undefined)).toBeUndefined()
  })
})

describe('AC-0002-12 跨 provider 默认不携带', () => {
  it('同 provider 时正常携带', () => {
    const { slice, logs } = run([human('第一轮'), assistant('deepseek'), human('第二轮')])
    expect(slice.included).toBe(true)
    expect(slice.withheldBy).toBeNull()
    expect(slice.messages.map((message) => message.content)).toEqual(['第一轮', '第二轮'])
    expect(logs).toEqual([])
  })

  it('跨 provider 时返回 cross-provider、不携带正文并记录原因', () => {
    const { slice, logs } = run([
      human('机密背景'),
      assistant('openai'),
      human('另一个问题'),
    ])

    expect(slice.included).toBe(false)
    expect(slice.withheldBy).toBe('cross-provider')
    expect(slice.messages).toEqual([])
    expect(slice.text).toBe('')
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('openai')
    expect(logs[0]).toContain('deepseek')
    expect(logs[0]).not.toContain('机密背景')
  })

  it('以最近一条 assistant 的 provider 为准', () => {
    const { slice } = run([
      assistant('openai'),
      human('旧问题'),
      assistant('deepseek'),
      human('新问题'),
    ])
    expect(slice.included).toBe(true)
    expect(slice.withheldBy).toBeNull()
  })

  it('没有 assistant 可判定 provider 时按同 provider 携带', () => {
    const { slice } = run([human('第一条'), human('第二条')])
    expect(slice.included).toBe(true)
    expect(slice.withheldBy).toBeNull()
  })

  it('routeProvider 为空时不做跨 provider 判定', () => {
    const { slice } = run([human('背景'), assistant('openai')], { routeProvider: '' })
    expect(slice.included).toBe(true)
    expect(slice.withheldBy).toBeNull()
  })
})
