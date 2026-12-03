/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 文本装配：把模板正文、草稿与会话上下文折成 `ctx.llm.stream` 的 messages。
 * 规则来源：规格 0002 §2.2–2.4、§3.4；上游 `vendor/prompt-optimizer/template/processor.ts`。
 */

import type { TemplateMode } from '../../../contracts/config'
import type { TemplateFamily } from '../../../contracts/routes'
import { catalog as defaultCatalog, type Catalog, type TemplateLang } from './catalog'
import { EMPTY_CONTEXT, type ContextSlice } from './context-types'
import { buildScope, renderTemplate } from './render'

export interface RequestMessage {
  readonly role: 'system' | 'user'
  readonly content: string
}

export interface PromptAssembly {
  readonly templateId: string
  readonly family: TemplateFamily
  readonly messages: readonly RequestMessage[]
  readonly templateFallback: boolean
  readonly context: ContextSlice
}

export interface AssembleInput {
  readonly draft: string
  readonly mode: TemplateMode
  readonly templateId?: string
  readonly lang: TemplateLang
  readonly context?: ContextSlice
}

/** 上下文变体的命名规律：`context-<基模板 id>`（上游目录如此，不另设映射表）。 */
export function contextVariantOf(id: string): string {
  return `context-${id}`
}

export function assemble(input: AssembleInput, catalog: Catalog = defaultCatalog): PromptAssembly {
  const context = input.context ?? EMPTY_CONTEXT
  const resolved = catalog.resolve(input.templateId, input.mode, input.lang)
  const family = resolved.entry.family

  const wantContext = context.included && context.text !== ''
  const variant = wantContext ? catalog.get(contextVariantOf(resolved.entry.id)) : undefined
  const useVariant = variant && variant.family === family ? variant : undefined
  const template = useVariant ?? resolved.entry
  const content = template.content[resolved.lang]

  if (typeof content !== 'string') {
    // 消息数组形态（全部 context 变体）：逐条渲染，草稿由数组里的 user 消息自己承载。
    const scope = buildScope(input.draft, context)
    return {
      templateId: template.id,
      family,
      messages: content.map((m) => ({ role: m.role === 'assistant' ? 'system' : m.role, content: renderTemplate(m.content, scope) })),
      templateFallback: resolved.templateFallback,
      context,
    }
  }

  if (family === 'optimize') {
    // 上游对字符串形态的 optimize 模板不渲染：正文原样进 system，草稿作 raw user 追加。
    return {
      templateId: template.id,
      family,
      messages: [
        { role: 'system', content },
        { role: 'user', content: input.draft },
      ],
      templateFallback: resolved.templateFallback,
      context,
    }
  }

  const rendered = renderTemplate(content, buildScope(input.draft, context))
  const messages: RequestMessage[] = [{ role: 'system', content: rendered }]

  // 草稿已替换进正文（`{{originalPrompt}}`）时不再追加 user 消息，避免同段文本重复两次。
  if (!content.includes('{{originalPrompt}}')) messages.push({ role: 'user', content: input.draft })

  return {
    templateId: template.id,
    family,
    messages,
    templateFallback: resolved.templateFallback,
    context,
  }
}