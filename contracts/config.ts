/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 用户配置契约（PRD §7 十六键）。这里只固化「键名 + 类型 + 默认值」这一层形状：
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
  /** 按输入长度上浮预算；用户显式设置的 maxTokens 不被覆盖。 */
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
