# 客户端体积门：口径与复算

`pnpm check:size`（`scripts/check-client-size.mjs`）守 PRD §3.4 与规格 0004 §3.8 的体积预算。
本文说明它到底在测什么、基线从哪来、怎么复算，以及判红之后允许做什么。

对应的验收标准：AC-0004-60（未判红）、AC-0004-61（判红条件仍是 `>=` 61440、不改阈值、不加豁免）。

## 1. 口径：相对基线的增量

```text
增量 = gzip9(dist/client/client.js).byteLength − 基线字节数
增量 >= 61440（60 × 1024）  →  判红
```

不是绝对值。PRD §3.4 要的是「与同 profile 未启用本插件的基线对比，增量 < 60 KB」；
规格 0001 §8 第 3 条与规格 0004 §7-6 记的都是这条欠账，M1 已收口成本口径。

`gzip -9` 由脚本内的 `node:zlib` 完成，不依赖系统 `gzip`，跨平台一致。

## 2. 基线是什么

基线是**同一 tsdown 客户端配置下，空 entry 产出的模块外壳**的 `gzip -9` 字节数。
也就是「这个 profile 即使没启用本插件，也会因加载客户端模块而付出的那层壳」：

- `dist/client/client.js` 是 `window.__ModuleLoader__.load({ id, factory })` 外壳，外壳来自
  `tsdown.config.ts` 的 banner + `return module.exports}});` footer；
- `react` / `react-dom` / `react/jsx-runtime` 是 `deps.neverBundle`，不进 bundle，也不进基线；
- 因此「当前 bundle − 外壳」就是本插件打进产物的净增量。

基线不取 0：模块外壳是任何客户端插件都躲不开的固定开销，算在插件头上会虚高增量；
也不取「完整 profile 双构建」的差值：那需要两个 profile 各装一次插件、成本高且不可离线复算，
而外壳口径与 `pnpm build` 产物同构，一条命令就能重算。

基线数值记在 `scripts/client-size-baseline.json`：

| 字段 | 含义 |
| --- | --- |
| `gzipBytes` | 基线字节数（判定用这个） |
| `rawBytes` | 外壳未压缩字节数，便于核对 |
| `definition` | 基线的定义（见上） |
| `how` | 复算命令 |
| `measuredAt` | 最近一次实测日期 |

## 3. 复算步骤

前置：仓库已 `pnpm install`。

```bash
# 1) 现算基线，只打印，不落盘
node scripts/check-client-size.mjs --measure-baseline
# 期望输出：gzip9=141 raw=159（空 entry = 同 profile 未启用本插件时的模块外壳）

# 2) 现算并写回 scripts/client-size-baseline.json
node scripts/check-client-size.mjs --measure-baseline --write

# 3) 正常过门（先构建出 dist/client/client.js）
pnpm build && pnpm check:size
```

`--measure-baseline` 用 `tsdown.config.ts` 的客户端半区配置，把 entry 换成一个
`export {}` 的空文件构建一次，再对产物做 `gzip -9`。改了 banner / footer / `PACKAGE_ID`
或升级了 tsdown 都可能让基线上浮几字节——重跑第 2 步即可，不要手改 JSON 里的数字。

基线缺失、JSON 损坏或 `gzipBytes` 不是非负整数时，脚本一律失败并打印复算命令，**不静默通过**。

## 4. 判红之后

只允许真的把增量降下来：砍文案冗余、精简图标、不引入 UI 组件库（规格 0004 §6 的处置）。
**不许改 `BUDGET_BYTES`、不许加豁免开关**——`BUDGET_BYTES` 是源码常量，脚本不读环境变量、
不接受覆盖预算的参数，也没有 skip 开关，`tests/unit/client-size.spec.ts` 会盯着这三点。

## 5. 相关文件

- `scripts/check-client-size.mjs`：门本体与 `--measure-baseline`
- `scripts/client-size-baseline.json`：基线数值
- `tests/unit/client-size.spec.ts`：判红边界（`61439` 过、`61440` 红）、基线缺失/损坏、阈值不可豁免
- `docs/dev/dev-setup.md`：命令与六道门的位置
