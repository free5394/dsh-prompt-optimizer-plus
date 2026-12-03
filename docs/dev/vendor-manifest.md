# vendor 清单与指纹（vendor manifest）

状态：**M0 已定案**。上游 commit、逐文件 sha256 与行数均为实测值：可由
`pnpm sync-manifest` 重算、`pnpm check:vendor` 校验，重算不产生 diff。

## 1. 用途

本文件是 vendor 范围的唯一权威（single source of truth）：

- PRD 不写模板组数与文件名，只引用本文件；
- `vendor/prompt-optimizer/UPSTREAM.json` 是机器可读的同源清单，`scripts/sync-upstream.mjs` 按它校验；
- 发布前合规核对（AGPL §5 修改标注、NOTICE 内容）以本文件的文件清单为准。

取证用的本机克隆目录（`.scratch/prompt-optimizer`）不入库，也不作为依据。

## 2. 上游

| 字段 | 值 | 状态 |
| --- | --- | --- |
| 仓库 | `linshenkx/prompt-optimizer` | 已定案 |
| commit | `36879f09fa63af8b9df52d02a10ba125bcd919e4` | 已锁定 |
| commit 时间 | `2026-12-02T20:20:32+08:00` | 已锁定 |
| 抓取日期 | `2026-12-03` | 已记录 |
| 根版本 | `2.18.0`（上游 `package.json.version`） | 已复核 |
| 许可证 | `AGPL-3.0-only`：`LICENSE` 第 9–10 行为 GNU Affero GPL v3，抬头为 `Prompt Optimizer / Copyright (C) 2025 linshenkx`（无 SPDX 行） | 已复核原文 |
| 抓取方式 | 浅克隆 + 按清单取文件，不做子模块 | 既定 |

上游 `default-templates/` 共 160 个文件；本清单只取其中 34 个模板文件（三家族 × 双语）
与 3 个处理器，其余家族（evaluation / image / video / image-optimize 等）不 vendor。

## 3. 文件清单与指纹

指纹 = 文件内容的 sha256（小写十六进制），由 `pnpm sync-manifest` 从钉住的 commit 算出。
「逐字」= 与上游字节一致；任何修改必须在「修改说明」列写明改动与日期（AGPL §5）。

汇总（实测）：

| 分组 | 文件数 | 总行数 |
| --- | --- | --- |
| 处理器（逐字 vendor，零修改） | 3 | 426 |
| optimize 家族 | 16 | 2200 |
| user-optimize 家族 | 12 | 926 |
| iterate 家族（P1） | 6 | 547 |
| **合计** | **37** | **4099** |

### 3.1 处理器（逐字 vendor，零修改）

| 上游路径 | 用途 | 行数 | 指纹 |
| --- | --- | --- | --- |
| `packages/core/src/services/template/processor.ts` | `TemplateProcessor`：模板渲染入口，静态方法，无外部依赖 | 244 | `3c80e7591cac1fbc43401c563bcbf342113367ef9129ff4e819728f36e5d4420` |
| `packages/core/src/services/template/minimal.ts` | mustache 子集实现（Set Delimiter、`helpers.toJson`） | 11 | `3728ba2f3e7da6187b0048b0a979476b340adce3f3625bd689c72d2dc5e6c889` |
| `packages/core/src/services/template/types.ts` | zod schema 与 `MessageTemplate` 等类型定义 | 171 | `59edeaf5ab3f8d2c339aaf9d46739749f2a883c6231ada1ee553b4844abb4a78` |

### 3.2 optimize 家族（system 模式，content 为裸字符串；8 组 × 双语）

| 模板 id | 语言 | 上游路径 | 行数 | 指纹 |
| --- | --- | --- | --- | --- |
| `analytical-optimize` | `zh` | `packages/core/src/services/template/default-templates/optimize/analytical-optimize.ts` | 148 | `b8a63b6fbdb262bb6b41aec9edc5aaee66849eeb242f5cdea923071baee83337` |
| `analytical-optimize` | `en` | `packages/core/src/services/template/default-templates/optimize/analytical-optimize_en.ts` | 122 | `6df16d268a17bb54f709347a11916b4be4901deba0e10b52188befb7ad25b31f` |
| `context-analytical-optimize` | `zh` | `packages/core/src/services/template/default-templates/optimize/context/context-analytical-optimize.ts` | 185 | `0ef71cb23f7e20897f80e0c8b9f970475992650800d2e490930d2be0b926232c` |
| `context-analytical-optimize` | `en` | `packages/core/src/services/template/default-templates/optimize/context/context-analytical-optimize_en.ts` | 175 | `d637af1c4fdc7b8f31787ebeeefe94656904d17c64bab15639487d24e72db2cb` |
| `context-message-optimize` | `zh` | `packages/core/src/services/template/default-templates/optimize/context/context-message-optimize.ts` | 141 | `71a4464952882f50fd61cdc0e40f2817a4d92ebef9962d3760c2c2fef05baa97` |
| `context-message-optimize` | `en` | `packages/core/src/services/template/default-templates/optimize/context/context-message-optimize_en.ts` | 137 | `278ecee078401ca416e8978bd37ac8a7bde7409cd9bab1c023b6d009fd11943f` |
| `context-output-format-optimize` | `zh` | `packages/core/src/services/template/default-templates/optimize/context/context-output-format-optimize.ts` | 225 | `cd3ba70312e20b943eaa6af5320c39dfe64860990fd999793bbdd94aed31d5b2` |
| `context-output-format-optimize` | `en` | `packages/core/src/services/template/default-templates/optimize/context/context-output-format-optimize_en.ts` | 215 | `19877e62a513f447648bb76773c35f8ed29aab0345d895284e0f87af71835256` |
| `general-optimize` | `zh` | `packages/core/src/services/template/default-templates/optimize/general-optimize.ts` | 79 | `0bbb5954aa470c68c695844b4b27d0ef3dba28bf44561f7bf325dab5ad34424b` |
| `general-optimize` | `en` | `packages/core/src/services/template/default-templates/optimize/general-optimize_en.ts` | 79 | `94bb38a4b46001e4b85876d88048e24e5de1e5846b06bccb7e5599aa71aee778` |
| `output-format-optimize` | `zh` | `packages/core/src/services/template/default-templates/optimize/output-format-optimize.ts` | 109 | `b921bbb3f5ac031266b9a1d901e653818349e85c9995eb573419cceee7ed4ccf` |
| `output-format-optimize` | `en` | `packages/core/src/services/template/default-templates/optimize/output-format-optimize_en.ts` | 109 | `563efec18a32f55e9f41927909e919ec0c4516f76c66350b50de55e3fd790ecd` |
| `soul-hermes-compose` | `zh` | `packages/core/src/services/template/default-templates/optimize/soul-hermes-compose.ts` | 118 | `93b3023d558900094d791be6353927b723450dcfbec0a52e01291272e910aa32` |
| `soul-hermes-compose` | `en` | `packages/core/src/services/template/default-templates/optimize/soul-hermes-compose_en.ts` | 118 | `3e67de0ef8b9801ca8de5718d8ca20d52aeb9aadf5863e0773ccaeb5f4209119` |
| `soul-openclaw-compose` | `zh` | `packages/core/src/services/template/default-templates/optimize/soul-openclaw-compose.ts` | 120 | `61461fe1fd5b727cefdb37b56cf0c338fc23914986da9127648d56dc41cc709f` |
| `soul-openclaw-compose` | `en` | `packages/core/src/services/template/default-templates/optimize/soul-openclaw-compose_en.ts` | 120 | `89d5b167280cebfbf41c8ebb95d4c1868cdeaaf980a6183dff11cafc18b2053c` |

> 组数以本表实际行数为准（本表 8 组）；PRD 不再声明「8 组」。

### 3.3 user-optimize 家族（`MessageTemplate[]`，逐条渲染；6 组 × 双语）

| 模板 id | 语言 | 上游路径 | 行数 | 指纹 |
| --- | --- | --- | --- | --- |
| `context-user-prompt-basic` | `zh` | `packages/core/src/services/template/default-templates/user-optimize/context/context-user-prompt-basic.ts` | 70 | `15df202ae30f98570d87ddf6116c34b92b4d9ecff47738a8751860e8e25d9d27` |
| `context-user-prompt-basic` | `en` | `packages/core/src/services/template/default-templates/user-optimize/context/context-user-prompt-basic_en.ts` | 70 | `92d15ba65102c875720f30cfb24d16112d400b27c16ad23d36347dd36f7848f6` |
| `context-user-prompt-planning` | `zh` | `packages/core/src/services/template/default-templates/user-optimize/context/context-user-prompt-planning.ts` | 56 | `4a533e71afcf3a51918928056c0f7ce15f78ee184781566042e8ff4ba3234d91` |
| `context-user-prompt-planning` | `en` | `packages/core/src/services/template/default-templates/user-optimize/context/context-user-prompt-planning_en.ts` | 56 | `d4ad90f8e1b30833738f859ce9a310d8ba098659247d8fa119a36b0675253c54` |
| `context-user-prompt-professional` | `zh` | `packages/core/src/services/template/default-templates/user-optimize/context/context-user-prompt-professional.ts` | 57 | `d1b1e02094ef5c875f93c2f221a7e6b766e034759eb7332848d9af3da37caefb` |
| `context-user-prompt-professional` | `en` | `packages/core/src/services/template/default-templates/user-optimize/context/context-user-prompt-professional_en.ts` | 57 | `ca5e443d5f97cbe1975138c78adade5cde772ed55fc00bdc994c112883e5e6b0` |
| `user-prompt-basic` | `zh` | `packages/core/src/services/template/default-templates/user-optimize/user-prompt-basic.ts` | 90 | `d9242265f0f2d3fc2c5a88d835288fd85e596cba8d15d6feb6b8b9f5db1cee9d` |
| `user-prompt-basic` | `en` | `packages/core/src/services/template/default-templates/user-optimize/user-prompt-basic_en.ts` | 83 | `4ff575f6badd6ca0cd8662b69f2d51db5993fa744a0c5ab9259d4b61024256d4` |
| `user-prompt-planning` | `zh` | `packages/core/src/services/template/default-templates/user-optimize/user-prompt-planning.ts` | 107 | `54d2098e4255420b45a7cb393460f909143182894b2d83b6e5132ce369152dc2` |
| `user-prompt-planning` | `en` | `packages/core/src/services/template/default-templates/user-optimize/user-prompt-planning_en.ts` | 108 | `e34f5ec60dd122d3effc2a5bcbb517b36d780bb35ffe5b227df5b5022e5b86f2` |
| `user-prompt-professional` | `zh` | `packages/core/src/services/template/default-templates/user-optimize/user-prompt-professional.ts` | 86 | `dfae86cd959790436a88b2cc3f65aac2607a1bd46513f54d85d5ef14955de3e3` |
| `user-prompt-professional` | `en` | `packages/core/src/services/template/default-templates/user-optimize/user-prompt-professional_en.ts` | 86 | `408b8def8296f5dbf51a76dc1ba6c58621c517ba2d431dad1ee6e54dd3c1c2e0` |

### 3.4 iterate 家族（`MessageTemplate[]`，P1 使用；3 组 × 双语）

| 模板 id | 语言 | 上游路径 | 行数 | 指纹 |
| --- | --- | --- | --- | --- |
| `context-iterate` | `zh` | `packages/core/src/services/template/default-templates/iterate/context/context-iterate.ts` | 68 | `73001dfae9adf85a17dd185b4536a1875e15ebae3811a230ce40f2fbda34e066` |
| `context-iterate` | `en` | `packages/core/src/services/template/default-templates/iterate/context/context-iterate_en.ts` | 73 | `7e4916aa9f2a3ebaeaca44d9b65c6e683b6d4fd55ee833170d751fc2c6b56fff` |
| `iterate` | `zh` | `packages/core/src/services/template/default-templates/iterate/iterate.ts` | 82 | `15d8899af45b299aa1c295a342439b023562a2cee9b4715e29579479b0818b86` |
| `iterate` | `en` | `packages/core/src/services/template/default-templates/iterate/iterate_en.ts` | 82 | `cc7bd477a119d20d40f7e329c5a506033a652b5c5ba9d5690168fc936f184fec` |
| `soul-iterate` | `zh` | `packages/core/src/services/template/default-templates/iterate/soul-iterate.ts` | 121 | `5df824515795e12513832386b9cc4e1f0675ce1168ca0ce5d2d1a3d78e9f6be7` |
| `soul-iterate` | `en` | `packages/core/src/services/template/default-templates/iterate/soul-iterate_en.ts` | 121 | `b1c5fe0fe447c9688d8a059c22c194b087786300895c857c0e12b0b69f9ab242` |

### 3.5 明确不 vendor

evaluation、image、video、image-optimize 家族，以及 `PromptService` / `LLMService` / `adapters` /
`TemplateManager` / 存储与历史模块。理由见 ADR-0001：只取「渲染」这一段纯函数，不取服务与 IO。

## 4. 生成与校验

1. `vendor/prompt-optimizer/UPSTREAM.json` 是本文件的机器可读版本：
   `{repo, commit, commitDate, upstreamVersion, license, fileCount, files:[{path, sha256, role, family, id, lang, context}]}`。
2. `node scripts/sync-upstream.mjs --manifest --from <上游检出目录>` 按清单路径重算 sha256；
   连续跑两次不产生 diff（幂等）。
3. `node scripts/sync-upstream.mjs --check` 校验清单自洽（commit 形态、path 无重复、fileCount 一致），
   并按 §3.1 的落点规则（`template/…`、`templates/…`）找到 `vendor/` 内已存在的上游正文逐字节比对；
   任一漂移即列出文件并退出 1。加上 `--from <上游检出目录>` 时，再对着锁定的 commit 逐字节核对清单本身。
   **不要**用上游原路径去 join：上游路径是 `packages/core/src/services/template/…`，与 vendor 落点不是同一棵树。
4. M0 的 `vendor/` 内只有 `UPSTREAM.json`，没有上游正文（正文随 M1 首次集成引入），
   因此 `--check` 此时报告「37 个待 M1 引入正文」；正文按 §3.1 布局入库后，同一命令自动变成真正的指纹门。
5. golden 快照（PRD §11.1）：对每条模板 × 固定样例渲染，比对结果哈希；与指纹校验互补——指纹保字节，快照保语义。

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
4. 合并后在临时 profile 上跑 boot + 真实模型冒烟，结果回填 `docs/dev/compat-matrix.md`
   与 `specs/0001-m0-vendor-and-contract/spec.md` 的未决问题表。
