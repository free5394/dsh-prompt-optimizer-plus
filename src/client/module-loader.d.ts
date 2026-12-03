/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * DSH 客户端模块容器契约。这不是自造的抽象：打包产物 dist/client/client.js 的首尾
 * 就是 window.__ModuleLoader__.load({ id, factory })，外壳由 tsdown 的 banner/footer 生成
 * （见 tsdown.config.ts），与 dsh 自带客户端包的交付形态一致。
 *
 * M0 只声明本插件用得到的最小面；客户端服务的完整类型随规格 0004 引入。
 */

export interface ModuleLoaderEntry {
  id: string
  factory: (require: (id: string) => unknown) => unknown
}

export interface ModuleLoader {
  load: (entry: ModuleLoaderEntry) => void
}

declare global {
  interface Window {
    __ModuleLoader__: ModuleLoader
  }
}
