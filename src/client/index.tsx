/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 客户端半区入口。M0 不注册槽位、不画界面：只证明「经 __ModuleLoader__ 交付的插件对象」
 * 能被宿主加载。槽位挂载与交互状态机在规格 0004 落地后加入。
 *
 * 交付形态：tsdown 以 CJS 打包本文件，并用 banner/footer 包成
 * window.__ModuleLoader__.load({ id, factory }) —— 因此这里只导出普通的
 * name / inject / apply，不自己调用 load（见 module-loader.d.ts）。
 */

export const name = 'dsh-prompt-optimizer-plus'

/** 客户端只用宿主已注入的服务；M0 为空，M1 起按规格 0004 增加槽位依赖。 */
export const inject: readonly string[] = []

export function apply(_ctx: unknown): void {
  // M0：空实现。
}
