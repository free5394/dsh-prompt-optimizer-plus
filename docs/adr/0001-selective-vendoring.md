# ADR-0001：选择性 vendoring（逐字内嵌 + 薄适配层）

- 状态：已接受
- 日期：2026-12-03
- 关联：PRD §5、§9、§11；ADR-0002、ADR-0003

## 背景

上游 `linshenkx/prompt-optimizer`（commit `36879f09fa63af8b9df52d02a10ba125bcd919e4`，根版本 2.18.0，
AGPL-3.0-only）是 monorepo，核心能力在 `@prompt-optimizer/core`：该包 `private: true`，未发布 npm。

可复用的纯逻辑只有三处：`services/template/processor.ts`（TemplateProcessor，静态方法，无外部依赖）、
`services/template/minimal.ts`（mustache 子集，支持 Set Delimiter 与 helpers.toJson）、
`default-templates` 下的双语模板文本。其余部分（PromptService / LLMService / adapters /
TemplateManager / 存储与历史）强依赖运行时管理器，搬进插件等于连模型调用与历史存储一起重写。

本插件要的是「上游模板语义保真」，不是「上游产品形态」。选择范围因此落在：拿多少代码，怎么拿。

## 决策

**按文件选择性 vendor，逐字保留，改造集中在一个薄适配层。**

- 逐字内嵌：`packages/core/src/services/template/{processor,minimal,types}.ts`，以及
  optimize / user-optimize / iterate 三家族的双语模板文本（清单与指纹见
  `docs/dev/vendor-manifest.md`，该文件是唯一权威）。
- 不内嵌：evaluation / image / variable 家族，PromptService、LLMService、adapters、TemplateManager、
  存储与历史模块。
- 唯一改造点：`src/host/orchestrator.ts`，实现「模板解析 → Message[] → `ctx.llm.stream`」的编排，
  等价上游 `resolveOptimizationMessages` 的语义。vendor 文件本身零修改；如必须修改，按 AGPL §5
  在文件头标注修改说明与日期，并同步更新指纹。
- 模板注册表在构建期由 vendor 文本生成（`template-catalog.ts`），运行时不搬 TemplateManager。

**为什么不 fork 整个仓库。** fork 之后要跟上游持续合并，而本插件不需要上游的 90%——web/ui/extension/
desktop/mcp-server 六个包与 core 里的服务层全部无用。这部分会变成永久 diff 噪音：每次上游改动
都要判断「这段与我们有关吗」，且判断成本随上游活跃度线性上升。fork 同样受 AGPL 约束，许可上不换来
任何自由度。真正需要的只是「上游这几个文件在某 commit 的样子」，那正是 pin 一个 commit 能解决的事。

**为什么不整体搬运（copy core 进仓库）。** core 未发布 npm，所以「整体搬运」实际是复制整个
services 层并补齐运行时。PromptService 依赖 modelManager / llmService / templateManager /
historyManager 四个管理器，搬进来就要在 DSH 侧实现等价物，等于重写一套模型路由与历史存储——
与本插件「硬依赖只有 `llm`、历史留 P1」的最小面决策（ADR-0002）直接冲突，也让零落盘承诺变得难以
证明。搬运还会把 dexie、diff、jsonrepair 等上游依赖一起引入仓库。

**为什么不自研 mustache 实现。** 生态里已有先例（`benrong2048-boop/dsh-prompt-polish`）自行实现了
mustache 子集，风险是它与上游语义悄悄分叉——Set Delimiter 与 helpers.toJson 是上游模板的实际用法，
不是可选语法糖。自研等于重新定义语义，golden 快照就失去了「与上游一致」这个基准，只剩下「与上次
自己一致」。逐字内嵌 + 快照比对是唯一能让「语义一致」变成可判定命题的做法。

## 后果

**正面**

- 上游语义保真可双重验证：指纹保字节（`sync-upstream --check`），golden 快照保渲染语义。
- 合规义务收敛：修改标注只可能发生在 orchestrator 这个自有文件，vendor 目录永远是零修改区。
- 改造面小且集中：DSH 适配的全部风险落在一个文件，评审可以逐行读。
- 上游升级是一次显式 PR：改 commit、重生成快照、看 diff，不影响其他代码。

**负面与代价**

- vendor 文件事实上不可改。真要改，就同时失去指纹基线与 golden 基准，且触发 §5 标注义务，
  所以「顺手改一下 vendor」这条路是封死的，适配只能写在外层。
- `types.ts` 带入 zod，zod 因此成为运行依赖（放 `dependencies`，不放 peer）。
- 上游漂移不会自动跟：上游 develop 活跃，本插件按 pin 的 commit 停滞，安全与质量改进要靠人工同步。
- 许可证被锁死为 AGPL-3.0-only（见 ADR-0003），且不得引用 MIT 插件实现代码，只能借鉴设计。
- 模板文本进入包体，包体积与上游模板规模挂钩；重型模板对 DSH 场景可能过长，默认必须选轻量档。
