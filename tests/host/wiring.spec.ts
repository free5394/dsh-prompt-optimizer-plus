/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * `apply()` 接线（规格 0002 §3.2、规格 0003 §3、规格 0005 §3.1）：
 * 配置热读、模型能力缓存、消息与流映射、信任栅栏、会话读取。
 */

import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { CONFIG_DEFAULTS, type Config as Settings } from '../../contracts/config'
import { Config, apply } from '../../src/host/index'

// ---------------------------------------------------------------------------
// 测试替身
// ---------------------------------------------------------------------------

class FakeRes {
  statusCode = 200
  writableEnded = false
  destroyed = false
  chunks: string[] = []
  headers = new Map<string, string>()
  #listeners = new Map<string, (() => void)[]>()

  setHeader(name: string, value: number | string): this {
    this.headers.set(name.toLowerCase(), String(value))
    return this
  }

  getHeader(name: string): string | undefined {
    return this.headers.get(name.toLowerCase())
  }

  write(chunk: string): boolean {
    this.chunks.push(chunk)
    return true
  }

  end(chunk?: string): this {
    if (chunk !== undefined) this.chunks.push(chunk)
    this.writableEnded = true
    this.emit('finish')
    return this
  }

  on(event: string, fn: () => void): this {
    const list = this.#listeners.get(event) ?? []
    list.push(fn)
    this.#listeners.set(event, list)
    return this
  }

  off(event: string, fn: () => void): this {
    this.#listeners.set(event, (this.#listeners.get(event) ?? []).filter((f) => f !== fn))
    return this
  }

  emit(event: string): void {
    for (const fn of this.#listeners.get(event) ?? []) fn()
  }

  lines(): unknown[] {
    return this.chunks
      .join('')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as unknown)
  }
}

interface FakeReqOptions {
  method?: string
  body?: string
  headers?: Record<string, string>
}

function makeReq(options: FakeReqOptions = {}): IncomingMessage {
  const stream = Readable.from(options.body ? [Buffer.from(options.body)] : [])
  return Object.assign(stream, {
    method: options.method ?? 'POST',
    url: '/prompt-optimizer-plus/optimize',
    headers: options.headers ?? {},
    socket: { remoteAddress: '127.0.0.1' },
  }) as unknown as IncomingMessage
}

function body(payload: unknown): string {
  return JSON.stringify(payload)
}

/** 可改的 volatile 配置：验证「设置改了，下一次请求立即生效」。 */
function makeConfig(overrides: Partial<Settings> = {}): {
  config: ReturnType<typeof Config>
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void
} {
  const values: Record<string, unknown> = { ...CONFIG_DEFAULTS, ...overrides }
  const cells = {} as Record<string, { get(): unknown }>
  for (const key of Object.keys(CONFIG_DEFAULTS)) {
    cells[key] = { get: () => values[key] }
  }
  return {
    config: cells as unknown as ReturnType<typeof Config>,
    set: (key, value) => {
      values[key] = value
    },
  }
}

interface FakeWebServer {
  routes: Map<string, (req: IncomingMessage, res: ServerResponse) => void | Promise<void>>
  carrier: { register: (route: { kind: 'exact'; path: string; handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void> }) => () => void }
}

function makeWebServer(): FakeWebServer {
  const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void | Promise<void>>()
  return {
    routes,
    carrier: {
      register: (route) => {
        routes.set(route.path, route.handler)
        return () => {
          routes.delete(route.path)
        }
      },
    },
  }
}

interface FakeLlm {
  calls: unknown[]
  llm: {
    listProviders: () => readonly { id: string; name: string }[]
    listModels: (provider: string) => Promise<readonly { provider: string; id: string; name: string }[]>
    resolveModelInfo: (provider: string, model: string) => Promise<unknown>
    stream: (options: unknown) => AsyncIterable<unknown>
  }
}

function makeLlm(
  chunks: readonly unknown[] | ((options: unknown) => readonly unknown[]),
): FakeLlm {
  const calls: unknown[] = []
  return {
    calls,
    llm: {
      listProviders: () => [{ id: 'p', name: 'Provider' }],
      listModels: async () => [{ provider: 'p', id: 'm', name: 'Model' }],
      resolveModelInfo: async () => ({
        provider: 'p',
        id: 'm',
        name: 'Model',
        context: { contextWindow: 128_000 },
        reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }] },
      }),
      stream: async function* (options) {
        calls.push(options)
        for (const chunk of typeof chunks === 'function' ? chunks(options) : chunks) {
          yield chunk
        }
      },
    },
  }
}

interface FakeCtx {
  ctx: unknown
  dispose: () => void
  injected: string[][]
}

function makeCtx(services: Record<string, unknown>): FakeCtx {
  const disposers: (() => void)[] = []
  const injected: string[][] = []
  const ctx = {
    get: (name: string) => services[name],
    inject: (names: string[], callback: (scope: unknown) => void) => {
      injected.push(names)
      // 测试里服务要么已在、要么永远不在：立刻回调由调用方决定。
      callback(ctx)
    },
    effect: (fn: () => () => void) => {
      disposers.push(fn())
    },
    logger: () => ({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }),
  }
  return {
    ctx,
    dispose: () => {
      for (const dispose of disposers) dispose()
    },
    injected,
  }
}

function mount(options: {
  chunks: readonly unknown[] | ((options: unknown) => readonly unknown[])
  config?: Partial<Settings>
  services?: Record<string, unknown>
}): {
  routes: FakeWebServer['routes']
  llm: FakeLlm
  config: ReturnType<typeof makeConfig>
  dispose: () => void
  ctx: FakeCtx
} {
  const llm = makeLlm(options.chunks)
  const web = makeWebServer()
  const config = makeConfig(options.config)
  const services: Record<string, unknown> = {
    llm: llm.llm,
    webServer: web.carrier,
    connection: { requestRejection: () => undefined },
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
    ...options.services,
  }
  const fake = makeCtx(services)
  apply(fake.ctx as never, config.config as never)
  return { routes: web.routes, llm, config, dispose: fake.dispose, ctx: fake }
}

async function callOptimize(
  routes: FakeWebServer['routes'],
  payload: unknown,
  headers: Record<string, string> = {},
): Promise<FakeRes> {
  const handler = routes.get('/prompt-optimizer-plus/optimize')
  if (handler === undefined) throw new Error('optimize 路由未注册')
  const res = new FakeRes()
  await handler(makeReq({ body: body(payload), headers }), res as unknown as ServerResponse)
  return res
}


/** 会话读取面的最小替身：一条人类消息。 */
const fakeDeriveMessages = (): readonly unknown[] => [
  {
    role: 'user',
    content: [{ type: 'text', text: '上一轮的诉求' }],
    source: { kind: 'user' },
  },
]

const OK_CHUNKS = [
  { type: 'text-delta', index: 0, text: '优化' },
  { type: 'text-delta', index: 0, text: '结果' },
  {
    type: 'usage',
    usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 5, cacheWriteTokens: 1 },
  },
  { type: 'finish', reason: { kind: 'stop' } },
]

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

describe('AC-0005-01/02/03 Config schema', () => {
  it('dict 键集合与 CONFIG_DEFAULTS 相等', () => {
    expect(Object.keys(Config.dict ?? {}).toSorted()).toEqual(Object.keys(CONFIG_DEFAULTS).toSorted())
  })

  it('十六个字段都是可读的 volatile cell，默认值等于契约源', () => {
    const resolved = Config({}) as unknown as Record<string, { get(): unknown }>
    for (const key of Object.keys(CONFIG_DEFAULTS)) {
      expect(typeof resolved[key]?.get).toBe('function')
      expect(resolved[key]?.get()).toEqual(CONFIG_DEFAULTS[key as keyof typeof CONFIG_DEFAULTS])
    }
  })
})

// ---------------------------------------------------------------------------
// 路由挂载与信任
// ---------------------------------------------------------------------------

describe('apply 路由挂载', () => {
  it('注册 optimize / cancel / templates 三条 exact 路由', () => {
    const { routes, dispose } = mount({ chunks: OK_CHUNKS })
    expect([...routes.keys()].toSorted()).toEqual([
      '/prompt-optimizer-plus/cancel',
      '/prompt-optimizer-plus/optimize',
      '/prompt-optimizer-plus/templates',
    ])
    dispose()
  })

  it('没有 webServer 时不抛错，并等 webServer 就绪后再挂载', () => {
    const web = makeWebServer()
    const config = makeConfig()
    const fake = makeCtx({ llm: makeLlm(OK_CHUNKS).llm, agentDefaultModel: undefined })
    // 第一次：没有载体；inject 回调再给一次，仍然没有 → 只告警。
    apply(fake.ctx as never, config.config as never)
    expect(fake.injected).toEqual([['webServer']])

    fake.dispose()

    const services: Record<string, unknown> = {
      llm: makeLlm(OK_CHUNKS).llm,
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
    }
    let ready = false
    let deferred: ((scope: unknown) => void) | undefined
    const late = {
      get: (name: string) => (name === 'webServer' && !ready ? undefined : name === 'webServer' ? web.carrier : services[name]),
      inject: (_names: string[], callback: (scope: unknown) => void) => {
        deferred = callback
      },
      effect: (fn: () => () => void) => {
        fn()
      },
      logger: () => ({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }),
    }
    apply(late as never, makeConfig().config as never)
    expect(web.routes.size).toBe(0)
    ready = true
    deferred?.(late)
    expect(web.routes.size).toBe(3)
  })

  it('信任栅栏经 connection.requestRejection 适配：拒绝时 401 且不进入引擎', async () => {
    const { routes } = mount({
      chunks: OK_CHUNKS,
      services: { connection: { requestRejection: () => 401 } },
    })
    const res = await callOptimize(routes, { draft: 'x' })
    expect(res.statusCode).toBe(401)
    expect(res.lines()).toEqual([
      { type: 'error', code: 'E_TRUST_REJECTED', message: expect.any(String) },
    ])
  })
})

// ---------------------------------------------------------------------------
// 请求 → GenerateOptions 映射
// ---------------------------------------------------------------------------

describe('请求映射', () => {
  it('system 消息折成 GenerateOptions.system，草稿折成 user 文本块', async () => {
    const { routes, llm } = mount({ chunks: OK_CHUNKS, config: { templateId: 'general-optimize' } })
    await callOptimize(routes, { draft: '帮我改一下' })

    const call = llm.calls[0] as {
      provider: string
      model: string
      system?: string
      messages: readonly { role: string; content: readonly { type: string; text: string }[] }[]
    }
    expect(call.provider).toBe('p')
    expect(call.model).toBe('m')
    // 缺省模板 user-prompt-basic 是「system 正文 + user 证据」两段形态：
    // 模板正文进 system，草稿以 JSON 证据的形式进唯一一条 user 消息。
    expect(call.system).toContain('# Role: 用户提示词基础优化助手')
    expect(call.messages).toHaveLength(1)
    expect(call.messages[0]?.role).toBe('user')
    expect(call.messages[0]?.content[0]?.text).toContain('帮我改一下')
  })

  it('usage 三段输入相加为 promptTokens', async () => {
    const { routes } = mount({ chunks: OK_CHUNKS })
    const res = await callOptimize(routes, { draft: 'x' })
    const done = res.lines().find((line) => (line as { type: string }).type === 'done')
    expect(done).toMatchObject({ type: 'done', usage: { promptTokens: 16, completionTokens: 2 } })
  })

  it('设置改动对下一次请求立即生效（不重载插件）', async () => {
    const { routes, llm, config } = mount({
      chunks: OK_CHUNKS,
      config: { autoMaxTokens: false, maxTokens: 1024 },
    })
    await callOptimize(routes, { draft: 'x' })
    config.set('maxTokens', 2048)
    await callOptimize(routes, { draft: 'x' })

    expect((llm.calls[0] as { maxTokens?: number }).maxTokens).toBe(1024)
    expect((llm.calls[1] as { maxTokens?: number }).maxTokens).toBe(2048)
  })
})

// ---------------------------------------------------------------------------
// StreamChunk → LlmChunk 映射
// ---------------------------------------------------------------------------

describe('流映射', () => {
  it('tool-calls 终结映射成 tool_call，引擎报 E_EMPTY_OUTPUT', async () => {
    const { routes } = mount({
      chunks: [{ type: 'finish', reason: { kind: 'tool-calls' } }],
    })
    const res = await callOptimize(routes, { draft: 'x' })
    expect(res.statusCode).toBe(200)
    expect(res.lines().at(-1)).toMatchObject({ type: 'error', code: 'E_EMPTY_OUTPUT' })
  })

  it('finish:error 携带 status 时映射成对应错误码（401 → E_PROVIDER_AUTH）', async () => {
    const { routes } = mount({
      chunks: [
        {
          type: 'finish',
          reason: { kind: 'error', failure: { message: 'bad key', code: 'invalid_api_key', status: 401 } },
        },
      ],
    })
    const res = await callOptimize(routes, { draft: 'x' })
    expect(res.lines().at(-1)).toMatchObject({ type: 'error', code: 'E_PROVIDER_AUTH' })
  })
})

// ---------------------------------------------------------------------------
// 会话读取与推理档
// ---------------------------------------------------------------------------

describe('会话接线', () => {
  it('按请求 sessionId 读取会话消息并放进上下文', async () => {
    const deriveMessages = fakeDeriveMessages
    const { routes, llm } = mount({
      chunks: OK_CHUNKS,
      config: { includeContext: true },
      services: {
        sessions: {
          get: (id: string) => (id === 's1' ? { deriveMessages } : undefined),
        },
      },
    })
    await callOptimize(routes, { draft: '这一轮的草稿', sessionId: 's1' })

    const call = llm.calls[0] as {
      messages: readonly { content: readonly { text: string }[] }[]
      system?: string
    }
    const userText = call.messages.map((message) => message.content[0]?.text ?? '').join('\n')
    // 上下文变体把会话证据放在 system 正文里，草稿仍是唯一一条 user 证据。
    expect(call.system).toContain('上一轮的诉求')
    expect(userText).toContain('这一轮的草稿')
  })

  it('reasoningEffort=session 且会话模型与主路由一致时取会话档位', async () => {
    const { routes, llm } = mount({
      chunks: OK_CHUNKS,
      config: { reasoningEffort: 'session' },
      services: {
        agents: {
          get: (id: string) =>
            id === 's1'
              ? { model: { current: () => ({ provider: 'p', model: 'm', reasoningEffort: 'medium' }) } }
              : undefined,
        },
      },
    })
    await callOptimize(routes, { draft: 'x', sessionId: 's1' })
    expect((llm.calls[0] as { reasoningEffort?: string }).reasoningEffort).toBe('medium')
  })
})
