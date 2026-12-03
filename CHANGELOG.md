# 变更记录

格式按 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 组织，版本号按
[语义化版本](https://semver.org/lang/zh-CN/)。

`0.0.x` 是内部态：不打 tag、不发布到 npm。首个可安装版本是 `0.1.0`。

## [Unreleased]

### 计划中

- 规格 0002–0005：引擎适配、宿主路由、客户端交互、设置与 i18n
- vendor 正文入库与 golden 快照
- 发布 checklist 的逐项核对

## [0.0.1] - 2026-12-03

内部态，未发布。M0「规格载体、许可归属与插件骨架」：

### 新增

- 规格载体：`specs/TEMPLATE.md` 八节模板与 `specs/0001-m0-vendor-and-contract/spec.md`
- 契约源 `contracts/`（错误码、NDJSON 事件、路由、配置）与生成表 `docs/dev/contracts.md`
- 许可归属：`LICENSE`（AGPL-3.0-only）、`NOTICE`、`GLOSSARY.md` 的权利归属段
- vendor 清单与指纹：`vendor/prompt-optimizer/UPSTREAM.json`、`scripts/sync-upstream.mjs`
- 插件骨架：`src/host/index.ts`、`src/client/index.tsx`、`cordis.patch.yml`、`package.json`
- 工具链：tsdown 双产物、vitest 双 project、oxlint、六道门 CI
- 文档：`docs/dev/dev-setup.md`、`docs/dev/test-plan.md`、`docs/dev/compat-matrix.md`、
  `docs/dev/release-checklist.md`、`docs/adr/0001`–`0003`

### 说明

- 本版本不含可用的优化功能：宿主路由与界面属于规格 0003 / 0004。
