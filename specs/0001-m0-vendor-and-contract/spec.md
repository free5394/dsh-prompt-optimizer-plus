# 规格 0001：M0 定案——vendor 固化与契约落地

- 规格切片：`specs/0001-m0-vendor-and-contract/`（M0 全部准备项的载体）
- 状态：已实现（M0 完成，实现期偏差见 §8）
- 关联：ADR-0001、ADR-0002、ADR-0003；PRD §3.4、§5、§6、§9、§11、§12

## 1. 目标与用户可见结果

M0 不交付任何用户可见功能：宿主行为、composer 界面与包的对外能力，在 M0 结束时与开始时一致。
本切片交付的是「继续开发不再是猜」这件事本身，可观察的结果有四条：

1. 任何人 clone 仓库后按 `docs/dev/dev-setup.md` 能在一次会话内跑通 `pnpm verify`；
2. vendor 内容可被机械证伪：`--check` 对着锁定的上游 commit 逐字节比对指纹；
3. 契约形状有唯一源（`contracts/`），M1 的宿主与客户端实现都从它取类型；
4. rc.5 的实测结论落到 `docs/dev/compat-matrix.md` 首行，后续版本有对比基线。

判据是一句话：**M1 开工第一周不需要回头改 M0 的产物**。做不到，就说明本切片没做完。

## 2. 范围（含不做）

做（20 项，编号沿用 PRD 与既有清单）：

- **D1** `AGENTS.md` 口径：规格正文归 `specs/`，issue 只承载执行状态与评审记录；
  `docs/agents/issue-tracker.md` 同步改写。
- **D2** `GLOSSARY.md`：补「规格切片」「AC id」「契约源」「兼容矩阵」「就绪门」五词，
  并写明版权人。
- **D3** 三份 ADR（选择性 vendoring、最小硬依赖、AGPL 履约形态）与
  `docs/agents/domain.md` 的 ADR 触发条件。
- **D4** `specs/TEMPLATE.md`：固定八节与 AC 四列表。
- **D5** 本规格。
- **D6** vendor 清单固化：`docs/dev/vendor-manifest.md` 与
  `vendor/prompt-optimizer/UPSTREAM.json` 锁死同一 commit 与逐文件指纹。
- **D7** `docs/dev/dev-setup.md`：环境、命令、六道门、冒烟隔离。
- **D8** `LICENSE`（AGPL-3.0 全文）与 `NOTICE`。
- **D9a** `contracts/` 四模块契约源（生成脚本与 CI 校验属 M1）。
- **D12** `docs/dev/compat-matrix.md` 首行 rc.5 记录。
- **R1** 仓库元数据与 main 分支保护。
- **R2** `package.json` 骨架：exports、`dsh` 字段、`engines`、`files` 白名单。
- **R3** `cordis.patch.yml` 与客户端 ModuleLoader 工厂。
- **R4** `tsconfig.json` 与 tsdown 双产物（宿主 + 客户端）。
- **R5** oxlint 与 vitest 双 project。
- **R6** 目录骨架：`src/host`、`src/client`、`contracts`、`scripts`、`tests`、`locale`、`vendor`。
- **R7** `scripts/sync-upstream.mjs` 与 `UPSTREAM.json`（`--update`/`--manifest`/`--check`）。
- **R8** CI 六道门骨架（许可白名单与契约一致性在 M1 补齐，骨架期显式 SKIP）。
- **R11** 冒烟隔离：临时 profile 与 `.scratch/`，不进仓库。
- **R12** 依赖基线：运行时依赖最小集与 peer 白名单。

不做（边界与归属）：

- 契约文档生成脚本与 CI 一致性门（D9b，M1）：M0 只落源，不落生成物。
- 错误码与 NDJSON 事件表迁进 PRD（D10，M1）、PRD 验收标准改写为五份规格（D11，M1）。
- 发布 checklist 全文（D13 完成态，M3）、`CHANGELOG.md`（D15，M1）、PR 模板（R9b，首个 PR 前）。
- issue 模板（R9a，触发式：第二条 issue 出现时建）。
- 社区文件 CONTRIBUTING / SECURITY / CODE_OF_CONDUCT（D16，明确不做）。
- 上游模板正文入库：M0 只固清单与指纹，正文随 M1 首次集成进入 `vendor/`
  （理由：正文入库即触发指纹与打包白名单的连锁改动，先锁清单可独立验收）。
- 任何宿主或客户端功能代码：M0 的 `src/` 只有可加载的空插件。

## 3. 契约（只写形状，不写实现）

### 3.1 仓库布局（目录即契约）

```text
src/host/index.ts        宿主插件入口，导出 name / inject / apply
src/client/index.tsx     客户端工厂，经 window.__ModuleLoader__.load 交付
contracts/               契约源四模块，零运行时依赖
scripts/                 构建与同步脚本
tests/                   单元与契约测试
locale/                  界面文案 zh / en
vendor/prompt-optimizer/ UPSTREAM.json 与逐字上游文件
docs/adr/                架构决定（NNNN-<slug>.md）
docs/dev/                prd / dev-setup / compat-matrix / vendor-manifest
specs/NNNN-<slug>/       规格切片，一份一目录
```

上游逐字文件在 `vendor/prompt-optimizer/` 内保持上游相对路径的子集形：

```text
vendor/prompt-optimizer/template/{processor,minimal,types}.ts
vendor/prompt-optimizer/templates/{optimize,user-optimize,iterate}/...
```

`vendor/` 内不加任何文件头，也不进 lint 与 SPDX 检查（ADR-0003）。

### 3.2 `package.json` 对外形状

- `name`、`version`（M0 为 `0.0.1`，内部态）、`license` 为 `AGPL-3.0-only`、`type` 为 `module`；
- `engines`：`node >=22`、`dsh >=0.2.2-rc.5 <0.3.0`；
- `exports` 五键：`.`、`./client`、`./locale/*.json`、`./icon`、`./package.json`；
- `dsh.bundle.patch` 指向 `./cordis.patch.yml`；
- `dsh.client` 四字段：`platform`、`immediately`、`inject`、`external`；
- `files` 白名单必须含可构建源码：`src`、`vendor`、`contracts`、`scripts`、构建配置、
  `LICENSE`、`NOTICE`、`pnpm-lock.yaml`（AGPL 随包源码义务，ADR-0003）；
- `scripts` 必含：`build`、`typecheck`、`lint`、`test`、`check:vendor`、`verify`。

### 3.3 `cordis.patch.yml` 形状

一组 `insert` 条目，`name` 等于包名，不写实现细节、不写条件分支。

### 3.4 `contracts/` 四模块形状

| 模块 | 导出 | 内容边界 |
| --- | --- | --- |
| `error-codes.ts` | `ERROR_CODES`、`ErrorCode` | 错误码常量与联合类型 |
| `ndjson-events.ts` | `ServerEvent` | 五类事件：ready / delta / meta / error / done |
| `routes.ts` | `ROUTES`、请求与响应类型 | 三条路由：optimize / cancel / templates |
| `config.ts` | `Config` | 配置字段名与默认值 |

本切片只固定模块名、导出名与「零运行时依赖」约束；字段级定义随 0002 / 0003 规格落
（实现期已在 M0 落定，理由与裁决见 §8 实现记录第 1 条）。

### 3.5 `UPSTREAM.json` 形状

顶层字段：`repo`、`commit`、`commitDate`、`upstreamVersion`、`license`、`fileCount`、
`files`；`files[]` 每项含 `path`（上游仓库相对路径）、`sha256`（全量）、`role`。
另有两类派生字段由脚本写入、不手维护：顶层 `licenseNote`、`generatedBy`（来源与生成方式，
供人读）；`files[]` 的 `family`、`id`、`lang`、`context`（从 `path` 解析，供按家族/语言筛查）。

### 3.6 兼容矩阵行形状

`docs/dev/compat-matrix.md` 每行四列：版本、组合、结论、证据。结论只写「通过 / 不通过 /
未执行」，未执行不得写通过。

### 3.7 规格形状

八节固定，第 4 节四列表头一字不差，AC id 形如 `AC-0001-01`（见 `specs/TEMPLATE.md`）。

## 4. 验收标准

| ID | 验收标准 | 验证方式（命令/人工项） | 证据落点 |
| --- | --- | --- | --- |
| AC-0001-01 | AGENTS.md 不再把规格放 issue | `grep -n specs/ AGENTS.md` 有命中 | `AGENTS.md` |
| AC-0001-02 | issue-tracker 写明二分 | 人工项：规格在仓库、状态在 issue | issue-tracker.md |
| AC-0001-03 | GLOSSARY 含五个新词 | `grep -c` 每词命中至少一次 | `GLOSSARY.md` |
| AC-0001-04 | 版权人三处一致 | 人工项：LICENSE/NOTICE/GLOSSARY 逐字比对 | 三份文件 |
| AC-0001-05 | 三份 ADR 齐备 | `ls docs/adr/*.md` 计数为 3 | `docs/adr/` |
| AC-0001-06 | domain.md 有 ADR 触发条件 | 人工项：四类触发各有一句判据 | `docs/agents/domain.md` |
| AC-0001-07 | 模板八节齐备 | `grep -c '^## '` 输出 8 | `specs/TEMPLATE.md` |
| AC-0001-08 | 模板四列表头一字不差 | `grep -cF` 命中表头整行 | `specs/TEMPLATE.md` |
| AC-0001-09 | 本规格八节齐备 | `grep -c '^## '` 输出 8 | 本文件 |
| AC-0001-10 | AC id 连续不跳号 | `grep -o 'AC-0001-[0-9][0-9]'` 去重排序后连续 | 本文件 |
| AC-0001-11 | 清单可重生成无漂移 | `pnpm check:vendor` 退出 0（离线）；有上游检出时再跑 `pnpm sync-manifest && git diff --exit-code vendor/` | CI 日志（门 3） |
| AC-0001-12 | 上游元数据锁死单一 commit | `node -p` 读 commit 与版本 | `UPSTREAM.json` |
| AC-0001-13 | 文档含六道门与隔离说明 | 人工项：两个小节可检索到 | `docs/dev/dev-setup.md` |
| AC-0001-14 | 干净环境按文档可跑通 | 人工项：新建目录照做至 `pnpm verify` | issue 评论 |
| AC-0001-15 | LICENSE 为 AGPL-3.0 全文 | `wc -l LICENSE` 大于 600 且含抬头 | `LICENSE` |
| AC-0001-16 | 上游版权声明保留 | `grep -F` 命中上游版权行 | `NOTICE` |
| AC-0001-17 | SPDX 头只加自有源码 | 人工项：`src/` 有、`vendor/` 无 | CI 日志 |
| AC-0001-18 | contracts 四文件可类型检查 | `pnpm typecheck` 退出码 0 | CI 日志 |
| AC-0001-19 | contracts 零运行时依赖 | `grep -c '^import' contracts/*.ts` 为 0 | `contracts/` |
| AC-0001-20 | 兼容矩阵首行为 rc.5 | `grep -F 0.2.2-rc.5` 命中首行 | 兼容矩阵 |
| AC-0001-21 | 矩阵行四列齐全 | 人工项：结论限定三种取值 | 兼容矩阵 |
| AC-0001-22 | main 分支保护开启 | `gh api` 查 protection 返回 200 | issue 评论 |
| AC-0001-23 | 仓库元数据齐备 | `gh repo view --json` 含描述与许可 | issue 评论 |
| AC-0001-24 | package.json 关键字段齐备 | `node -p` 逐字段断言 | CI 日志 |
| AC-0001-25 | 版本为内部态且未发布 | `node -p version` 为 0.0.1；npm 无同名版本 | issue 评论 |
| AC-0001-26 | patch 文件指向本包 | `grep -F` 命中包名 | `cordis.patch.yml` |
| AC-0001-27 | 客户端为 ModuleLoader 工厂 | `grep -F __ModuleLoader__` 命中 | `src/client/` |
| AC-0001-28 | 构建出宿主与客户端双产物 | `pnpm build` 后两文件存在 | CI 日志 |
| AC-0001-29 | 类型声明随产物生成 | `pnpm build` 后 d.ts 存在 | CI 日志 |
| AC-0001-30 | lint 零告警 | `pnpm lint` 退出码 0 | CI 日志 |
| AC-0001-31 | vitest 双 project 可跑 | `pnpm test` 退出码 0 | CI 日志 |
| AC-0001-32 | 目录骨架齐备 | `ls -d` 断言七个目录存在 | `src/` 等 |
| AC-0001-33 | 指纹校验可用 | `node scripts/sync-upstream.mjs --check` 为 0 | CI 日志 |
| AC-0001-34 | 同步脚本幂等 | `tests/unit/sync-upstream.spec.ts` 的「连跑两次不产生 diff」 | CI 日志（门 2） |
| AC-0001-35 | CI 六道门全部执行 | 人工项：改坏一处看是否被拦 | CI 日志链接 |
| AC-0001-36 | 本地一次复现全部门 | `pnpm verify` 退出码 0（门 5、门 6 在 M0 显式 SKIP，见 §6） | CI 日志（门 1–4） |
| AC-0001-37 | 冒烟产物不进仓库 | `.gitignore` 含 `.scratch/` | `.gitignore` |
| AC-0001-38 | boot 冒烟可执行 | 人工项：临时 profile 装包后启动，HTTP 可达且日志无 error/warn | `docs/dev/compat-matrix.md` §3 + issue 评论 |
| AC-0001-39 | 依赖基线为最小集 | `node -p` 断言 dependencies 键集合 | CI 日志 |
| AC-0001-40 | 安装可复现 | `pnpm install --frozen-lockfile` 为 0 | CI 日志 |

## 5. 依赖与前置

- **ADR-0001**（选择性 vendoring、vendor 零修改、改造点只有 orchestrator）→ 约束 D6、
  R6、R7、D8 的修改标注形态。
- **ADR-0002**（`inject: ['llm']`、软依赖懒读、`schemastery` 进 dependencies、
  字段全 `.volatile()`）→ 约束 R2、R3、R12 的依赖与字段形态；也是 D9a 的 `config.ts` 形状依据。
- **ADR-0003**（随包源码、SPDX 头二分、`NOTICE` 内容）→ 约束 D8 与 R2 的 `files` 白名单。
- **PRD §3.4**（bundle 增量 <60 KB、请求体 256 KB、并发 ≤2、兼容范围）→ 约束 R2、R12 的声明值。
- **PRD §5.2 / §5.3**（内嵌范围、同步脚本职责）→ 约束 D6 与 R7。
- **PRD §6**（rc.5 七条契约：插件形态、依赖策略、设置契约、客户端半区、信任栅栏、
  模型调用纪律、版本声明）→ 约束 R2、R3、R4、D12。
- **PRD §9**（AGPL 七条义务）→ 约束 D8、R2 `files`、R8 许可白名单门。
- **PRD §11.1**（golden 快照与指纹互补）→ 决定 M0 只做指纹，快照随 M1 模板正文本体落。
- **PRD §12**（M0 三天）→ 决定本切片的砍项顺序，见 6 节。
- 外部前置：上游 commit `36879f0` 可达、npm registry 可达、本机 `dsh 0.2.2-rc.5`、
  GitHub 仓库写权限（R1 需要）。

## 6. 风险与降级

- **上游 commit 消失或分支被重写**（`--check` 报漂移）：影响只落在升级动作上。
  降级：以 `UPSTREAM.json` 里的 sha256 为离线基线，正文已在 `vendor/`，不改指纹、不追新。
- **CI 六道门中两道依赖 M1 产物**（许可白名单、契约一致性）：骨架期允许该步显式输出
  `SKIP` 并以非零退出提醒，不得静默通过——静默通过会让 M1 误以为门已在。
- **rc.5 冒烟缺真实模型凭据**：boot 冒烟用假 key 照跑；模型调用结论写「未执行」，
  不写「通过」（见 3.6 的结论取值）。
- **临时 profile 泄漏进仓库**：路径固定在 `.scratch/` 并已在 `.gitignore`；
  冒烟脚本只写该目录，不写仓库任何位置。
- **工期超出 PRD §12 的三天**：砍项顺序固定为 R8 骨架细节 → D9a 脚本化说明 →
  D7 的六道门小节。**不可砍**：D8、D6、R7——这三项是「vendor 定案」本身。
- **`contracts/` 在 M0 就被 M1 依赖，字段先定后改**：降级为只固定导出名与边界，
  字段级定义留给 0002 / 0003；改字段时按规格变更记录走，不静默改。

## 7. 未决问题（含收口人）

| 问题 | 收口人 | 取证手段 |
| --- | --- | --- |
| 上游 `maxTokens` 是否含 reasoning token | 引擎适配实现者 | 真实模型请求回包 usage 对比 |
| DSH 会话级模型选择的可读面 | 宿主路由实现者 | dsh 配置 schema 导出与 cordis 服务检索 |
| P1 持久化历史用谁的存储 | 产品负责人 | 确认是否复用 DSH 自身持久化 |
| `/po` 是否可为纯 UI 命令 | 命令层实现者 | 查 commands 服务能力与提交语义 |

四项都不阻塞 M0：M0 只落形状与骨架，不写路由与命令实现。任何一项在本切片内取证完成，
结论回写对应规格与 `docs/dev/compat-matrix.md`，不改本切片的验收标准。

## 8. 变更记录

- 2026-12-03 · v0 · 本版为 M0 首次落盘，覆盖 20 项交付与 40 条验收标准 ·
  依据 PRD §12 与 ADR-0001 / 0002 / 0003
- 2026-12-03 · 实现记录 · 20 项交付落盘，`pnpm verify` 通过。三处实现期偏差，前两处已回写正文，
  第三处是尚未达成的外部口径，转 M1 收口：
  1. `contracts/` 的字段级定义提前到 M0 落定（错误码 16 条、事件五类、路由三条、配置十六键），
     这是对 §3.4「字段级定义随 0002 / 0003 落」的一次**边界改写**，不是无害补充：字段级内容
     本属后两个切片。改的理由是 PRD §7 / §8.1 / §10 的表格已定稿，字段集合不需要新设计，
     推迟只会让 0002 / 0003 各抄一遍，与 GLOSSARY「文档只从契约源生成，不手抄」相悖；
     §3.4 末尾已加指针。若后续切片要改字段，改 `contracts/` 而不是改这份规格。
  2. 路由只落三条：PRD §8.1 另有 `GET /prompt-optimizer-plus/models`，与本切片 §3.4「三条路由」
     不一致；按本切片落三条，`contracts/routes.ts` 头部注明该差异，`/models` 的去留留给规格 0003。
  3. 客户端体积门**未完全达成** PRD §3.4 的「与同 profile 未启用本插件的基线对比，增量 < 60 KiB」：
     当前 `scripts/check-client-size.mjs` 测的是本 bundle 的 gzip 绝对值（预算 60 KiB，取 `>=` 判红），
     并未减去宿主基线。react 三件是 neverBundle，所以「打进产物的部分」约等于增量，但这只是近似，
     不是测量。M1 改成同 profile 双次构建对比（关/开本插件各构建一次，取差值），在此之前本门保留，
     但要按近似理解，不得在发布清单里写成「已满足 §3.4 增量口径」。收口人：宿主路由实现者。
