/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 宿主半区入口。M0 只交付一个可加载的空插件：注入 llm（ADR-0002 的唯一硬依赖），
 * 不注册服务、路由或槽位。路由、编排与命令在规格 0003 落地后加入。
 */
import type { Context } from '@deepseek-ai/cordis'

export const name = 'dsh-prompt-optimizer-plus'

/**
 * ADR-0002：唯一硬依赖是 llm。
 * webServer / command / settings 等按需懒读，不进 inject —— 缺失它们的 profile 仍应能启动。
 */
export const inject = ['llm']

export function apply(_ctx: Context): void {
  // M0：空实现。此处注册的任何行为都属规格 0003 / 0004 的范围。
}
