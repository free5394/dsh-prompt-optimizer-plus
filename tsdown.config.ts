/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * 双产物构建：
 * - 宿主半区：ESM + 类型声明，产出 dist/host/index.js / .d.ts
 * - 客户端半区：CJS 体 + DSH 的 window.__ModuleLoader__.load 外壳，
 *   产出 dist/client/client.js。外壳由 banner/footer 拼出，等价于
 *   dsh 自带客户端包（如 dsh-better-sidebar）的 module.exports 交付形态；
 *   客户端不能走 ESM，因为外壳是普通脚本而非模块图的一环。
 */
import { defineConfig } from 'tsdown'

const PACKAGE_ID = 'dsh-prompt-optimizer-plus'

/** 打开 DSH 客户端的模块容器，body 由 bundler 以 CJS 形式写入 module.exports。 */
const clientBanner = `window.__ModuleLoader__.load({id:${JSON.stringify(PACKAGE_ID)},factory:(require)=>{var module={exports:{}};var exports=module.exports;`

/** 把 module.exports（含 apply / inject / name）交回 __ModuleLoader__。 */
const clientFooter = 'return module.exports}});'

export default defineConfig([
  {
    entry: { 'host/index': 'src/host/index.ts' },
    outDir: 'dist',
    format: 'esm',
    platform: 'node',
    target: 'node22',
    dts: true,
    sourcemap: true,
    clean: true,
    minify: false,
    // 宿主半区不打包 cordis：它由宿主提供，声明里的 Context 只应是类型引用，
    // 否则 d.ts 会把整棵 cordis 类型树内联进来（实测 49 KB）。
    deps: { neverBundle: ['@deepseek-ai/cordis'] },
    // 包是 "type": "module"，默认产出 .mjs/.d.mts；对外只承诺 .js/.d.ts 一种后缀。
    outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
  },
  {
    entry: { 'client/client': 'src/client/index.tsx' },
    outDir: 'dist',
    format: 'cjs',
    // CJS 格式下 rolldown 会强制按 Node 平台处理，而这段代码最终跑在浏览器沙箱里。
    platform: 'neutral',
    target: 'es2022',
    dts: false,
    sourcemap: true,
    clean: false,
    minify: true,
    deps: { neverBundle: ['react', 'react-dom', 'react/jsx-runtime'] },
    banner: { js: clientBanner },
    footer: { js: clientFooter },
    // 包是 "type": "module"，CJS 默认产出 .cjs；客户端入口按 DSH 约定必须是 .js。
    outExtensions: () => ({ js: '.js' }),
  },
])
