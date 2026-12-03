# vendor 清单与指纹（vendor manifest）

状态：**骨架（M0 第一交付物）**。表中 `<待填>` 必须在 M0 用真实克隆补齐；补齐前本文件不得作为合规依据、回归基准或发布门禁的判据。

## 1. 用途

本文件是 vendor 范围的唯一权威（single source of truth）：

- PRD 不写模板组数与文件名，只引用本文件；
- `scripts/sync-upstream.mjs` 按本文件的 repo + commit 拉取并比对；
- 发布前合规核对（AGPL §5 修改标注、NOTICE 内容）以本文件的文件清单为准。

取证时的本机临时克隆目录（`.scratch/` 下）不入库，也不作为依据。

## 2. 上游

| 字段 | 值 | 状态 |
| --- | --- | --- |
| 仓库 | `linshenkx/prompt-optimizer` | 已知 |
| commit | `<待填>` | M0 锁定 |
| 抓取日期 | `<待填>` | M0 |
| 根版本 | 2.17.0-beta.2（取证日观察值，随 commit 复核） | 待 M0 复核 |
| 许可证 | 主项目 LICENSE 首行为 AGPL-3.0-only（GitHub API 显示 NOASSERTION，属自定义抬头） | 待 M0 复核原文 |
| 抓取方式 | 浅克隆 + 按清单取文件，不做子模块 | 既定 |

## 3. 文件清单与指纹

指纹 = 文件内容的 sha256（小写十六进制）。「逐字」列为「是」表示与上游字节一致；任何修改必须在「修改说明」列写明改动与日期（AGPL §5）。

### 3.1 处理器（逐字 vendor）

| 上游路径 | 用途 | 指纹 | 逐字 | 修改说明 |
| --- | --- | --- | --- | --- |
| `packages/core/src/services/template/processor.ts` | TemplateProcessor（静态方法，无外部依赖） | `<待填>` | 是 | — |
| `packages/core/src/services/template/minimal.ts` | mustache 子集（Set Delimiter、helpers.toJson） | `<待填>` | 是 | — |
| `packages/core/src/services/template/types.ts` | zod schema 与类型 | `<待填>` | 是 | — |

### 3.2 optimize 家族（system 模式，content 为裸字符串）

| 模板 id | 语言 | 上游路径 | 指纹 | 逐字 |
| --- | --- | --- | --- | --- |
| `<待填>` | zh | `default-templates/optimize/<待填>` | `<待填>` | 是 |
| `<待填>` | en | `default-templates/optimize/<待填>` | `<待填>` | 是 |

> 组数以本表实际行数为准；PRD 不再声明「8 组」。

### 3.3 user-optimize 家族（MessageTemplate[]，逐条渲染）

| 模板 id | 语言 | 上游路径 | 指纹 | 逐字 |
| --- | --- | --- | --- | --- |
| `<待填>` | zh | `default-templates/user-optimize/<待填>` | `<待填>` | 是 |
| `<待填>` | en | `default-templates/user-optimize/<待填>` | `<待填>` | 是 |

### 3.4 iterate 家族（MessageTemplate[]，P1 使用）

| 模板 id | 语言 | 上游路径 | 指纹 | 逐字 |
| --- | --- | --- | --- | --- |
| `<待填>` | zh | `default-templates/iterate/<待填>` | `<待填>` | 是 |
| `<待填>` | en | `default-templates/iterate/<待填>` | `<待填>` | 是 |

### 3.5 明确不 vendor

evaluation、image、variable 家族，以及 `PromptService` / `LLMService` / `adapters` / `TemplateManager` / 存储与历史模块。

## 4. 生成与校验

1. `vendor/UPSTREAM.json` 由 M0 从此表生成：`{repo, commit, capturedAt, files:[{path, sha256}]}`。
2. `scripts/sync-upstream.mjs` 读取 `UPSTREAM.json`，按钉住的 commit 拉取同路径文件，逐文件比对 sha256。
3. CI 跑同一脚本：任一文件漂移即红灯，输出漂移文件清单与上游新 commit。
4. golden 快照（PRD §11.1）：对每条模板 × 固定样例渲染，比对结果哈希；与指纹校验互补——指纹保字节，快照保语义。

## 5. 生态取证仓（12 个同类插件）

仅作设计依据引用，不 vendor、不引用其代码（PRD §9.7）。逐仓结论见 PRD 附录 A。

| # | 仓库 | npm 包 | 版本（取证日） | 许可证 |
| --- | --- | --- | --- | --- |
| A1 | `benrong2048-boop/dsh-prompt-polish` | `@benrong/dsh-prompt-polish` | 0.2.6 | AGPL-3.0-or-later |
| A2 | `rongxingda/dsh-prompt-enhance` | `dsh-prompt-enhance` | 0.3.4 | Apache-2.0 |
| A3 | `huaguoxingkong/dsh-prompt-rewriter` | `dsh-prompt-rewriter` | 1.9.1-dev.1 | MIT |
| A4 | `Y1X1n/dsh-prompt-optimizer` | `@y1x1n/dsh-prompt-optimizer` | 0.6.6 | MIT |
| A5 | `surfishs/dsh-prompt-enhance` | `@surfishs/dsh-prompt-enhance` | 0.1.10 | Apache-2.0 |
| A6 | `seven282/oss-prompt-optimizer` | `oss-prompt-optimizer` | 1.13.4 | MIT |
| A7 | `ViewWay/dsh-prompt-optimizer` | `@yimiliya/*` | 1.0.4 | Apache-2.0 |
| A8 | `Arrosam/dsh-smart-prompt` | `dsh-smart-prompt` | 1.3.0 | MIT |
| A9 | `qwh15622336051/dsh-prompt-optimizer` | `@huanhuan123/dsh-prompt-optimizer` | 1.2.3 | MIT |
| A10 | `JianYiAG/dsh-prompt-enhancer` | `@jianyiagi/dsh-prompt-enhancer` | 1.1.2 | MIT |
| A11 | `AZ-666316/dsh-prompt-optimizer-button` | `dsh-prompt-optimizer-button` | 0.5.2 | MIT |
| A12 | `Stijnus/dsh-prompt-optimizer` | `dsh-prompt-rewrite` | 0.2.5 | MIT |

## 6. 更新流程

1. 新 commit → 单独 PR，改动仅限本文件与 `vendor/` + `UPSTREAM.json`；
2. PR 内附 golden 快照 diff（渲染结果变化逐条列出）；
3. 许可证或版权抬头变更 → 先复核再合并，不与其他改动混在一个 PR；
4. 合并后在临时 profile 上跑 boot + 真实模型冒烟，结果回填本文件「状态」列。
