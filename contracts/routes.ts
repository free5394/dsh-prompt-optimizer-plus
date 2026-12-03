/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 路由与请求/响应形状（规格 0001 §3.4：三条路由 optimize / cancel / templates）。
 * 契约源约束：零运行时依赖。
 *
 * 与 PRD §8.1 的差异：PRD 另写了 `GET /prompt-optimizer-plus/models`（可路由模型清单）。
 * 规格 0001 只固化三条，故本文件不含 models 路由；它是否保留、形状如何，属规格 0003
 * 的判据，M0 不先定死。
 */

export const ROUTES = {
  optimize: '/prompt-optimizer-plus/optimize',
  cancel: '/prompt-optimizer-plus/cancel',
  templates: '/prompt-optimizer-plus/templates',
} as const

export type RouteName = keyof typeof ROUTES

/** 模板家族与 vendor 清单里的三家族一一对应。 */
export type TemplateFamily = 'optimize' | 'user-optimize' | 'iterate'

/**
 * optimize 请求体。P0 不接受 mode / templateId / outputLanguage —— 它们只认设置，
 * 避免请求侧绕过钳制（PRD §8.1）。provider / model 仅 P1 多模型对比使用。
 */
export interface OptimizeRequest {
  draft: string
  /** 草稿修订号：替换前用于判断草稿是否已被外部改动。 */
  draftRev: number
  includeContext?: boolean
  sessionId?: string
  provider?: string
  model?: string
}

/** 取消请求体：按会话终止当前在飞请求；形状随规格 0003 定稿。 */
export interface CancelRequest {
  sessionId?: string
}

export interface TemplateName {
  zh: string
  en: string
}

/** 模板元数据，不含模板正文（正文只在 vendor 与渲染层）。 */
export interface TemplateSummary {
  id: string
  family: TemplateFamily
  name: TemplateName
  /** 该家族在设置缺省或 templateId 失效时选用的模板。 */
  default: boolean
}

export type TemplatesResponse = readonly TemplateSummary[]
