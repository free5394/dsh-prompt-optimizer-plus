/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 用户配置契约（PRD §7 十六键）。注意 `templateLanguage` 与 `uiLocale` 不是配置键：
 * 前者是「界面语言缺省时取宿主 locale、缺失回退 en」的派生值，后者就是宿主 locale 本身，
 * 所以它们不出现在这里，也不出现在设置页。这里只固化「键名 + 类型 + 默认值」这一层形状：
 * 宿主侧 Config 必须由 schemastery 声明且每个字段 `.volatile()`（ADR-0002），
 * 那个实现不在契约源里 —— 契约源零运行时依赖。
 */

export type TemplateMode = 'system' | 'user'

export type OutputLanguage = 'auto' | 'zh' | 'en'

/** lowest = 该模型支持的最低推理档；session = 跟随会话已选档位。 */
export type ReasoningEffortSetting = 'lowest' | 'session'

export interface Config {
  /** system / user 决定模板家族；设置是唯一权威，请求体同名参数 P0 忽略。 */
  mode: TemplateMode
  /** 内置模板 id；失效时落到该 mode 的默认模板，并在 meta 事件上标 templateFallback。 */
  templateId: string
  /** 输出语言；auto 按草稿 CJK 占比（≥20% 判 zh）检测。 */
  outputLanguage: OutputLanguage
  /** 开启独立优化模型；provider / model 必须同时给出或同时为空。 */
  useCustomModel: boolean
  provider: string
  model: string
  /** 回退模型对：只在主路由零产出失败时启用一次，与 fallbackModel 成对。 */
  fallbackProvider: string
  fallbackModel: string
  /** 携带会话近期 user 消息；路由落在非当前会话 provider 时默认 false。 */
  includeContext: boolean
  temperature: number
  /** 输出预算；是否包含 reasoning tokens 待 M0 实测，实测前按「包含」处理。 */
  maxTokens: number
  /**
   * 按输入长度上浮预算。用户手动改过 maxTokens 即视为「显式设置」，设置页同时把它置 false，
   * 否则无法区分「默认 8192」与「用户就要 8192」。
   */
  autoMaxTokens: boolean
  timeoutSeconds: number
  reasoningEffort: ReasoningEffortSetting
  /** P1 预留字段，P0 不渲染。 */
  shortcutEnabled: boolean
  /** profile 层调试日志：只记正文长度与模板 id，不落盘正文。 */
  debugLog: boolean
}

export const CONFIG_DEFAULTS = {
  mode: 'user',
  templateId: '',
  outputLanguage: 'auto',
  useCustomModel: false,
  provider: '',
  model: '',
  fallbackProvider: '',
  fallbackModel: '',
  includeContext: true,
  temperature: 0.2,
  maxTokens: 8192,
  autoMaxTokens: true,
  timeoutSeconds: 120,
  reasoningEffort: 'lowest',
  shortcutEnabled: false,
  debugLog: false,
} as const satisfies Config

/** 取值范围（PRD §7 括号内约束），宿主侧 Config 校验与设置页控件共用。 */
export const CONFIG_RANGES = {
  temperature: { min: 0, max: 2 },
  maxTokens: { min: 1024, max: 32768 },
  timeoutSeconds: { min: 10, max: 600 },
} as const

/**
 * 每个键的设置页文案与一句释义。设置页控件标签与 docs/dev/contracts.md 的说明列
 * 都从这里取，避免两处各写一套措辞（PRD §7 只写语义，不写界面用词）。
 */
export const CONFIG_META = {
  mode: { label: '优化模式', hint: 'system 用系统提示词模板，user 用用户提示词模板' },
  templateId: { label: '模板', hint: '留空按模式取默认模板' },
  outputLanguage: { label: '输出语言', hint: 'auto 按草稿的中日韩字符占比判断' },
  useCustomModel: { label: '使用独立优化模型', hint: '关闭时跟随会话默认模型' },
  provider: { label: '优化模型 provider', hint: '与模型成对填写' },
  model: { label: '优化模型', hint: '与 provider 成对填写' },
  fallbackProvider: { label: '回退模型 provider', hint: '主路由零产出失败时用一次' },
  fallbackModel: { label: '回退模型', hint: '与回退 provider 成对填写' },
  includeContext: { label: '携带会话上下文', hint: '只带近期 user 消息，默认开启' },
  temperature: { label: '温度', hint: '模型不支持该参数时会被省略' },
  maxTokens: { label: '输出预算', hint: '是否含 reasoning token 待实测确认' },
  autoMaxTokens: { label: '自动上浮预算', hint: '不覆盖手动设置的输出预算' },
  timeoutSeconds: { label: '超时（秒）', hint: '超时按 E_TIMEOUT 收尾，草稿不变' },
  reasoningEffort: { label: '推理档位', hint: 'lowest 取该模型最低档，session 跟随会话' },
  shortcutEnabled: { label: '快捷键', hint: 'P1 预留，P0 不渲染' },
  debugLog: { label: '调试日志', hint: '只记长度与模板 id，不落盘正文' },
} as const satisfies Record<keyof Config, { label: string; hint: string }>
