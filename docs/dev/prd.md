# PRD：dsh-prompt-optimizer-plus —— 将 linshenkx/prompt-optimizer 集成到 DSH 0.2.2-rc.5 的提示词优化插件

- 版本：v1.1（评审修订稿）
- 日期：2026-12-03（首版 2026-11-24）
- 目标平台：DeepSeek Harness（DSH）`0.2.2-rc.5`，Web GUI profile
- 许可证：**AGPL-3.0-only**（因内嵌 AGPL 上游代码，整插件继承，见 §9）
- npm 包名：`dsh-prompt-optimizer-plus`（已核实可用；`dsh-prompt-optimizer` 已被占用）
- 取证基线：13 个仓库（12 个同类插件 + 1 个上游）的清单、commit 与文件指纹固化在 `docs/dev/vendor-manifest.md`，该文件是唯一权威；`.scratch/` 仅为本机临时目录，不入库。DSH 契约取自本机 `@deepseek-ai/dsh@0.2.2-rc.5` 的 subsystem 文档与各插件源码交叉验证。
- 标记约定：「⚠ 待取证」表示结论尚未由本机证据确认；无标记的需求视为已确认或已决定。术语以根目录 `GLOSSARY.md` 为准。

---

## 1. 背景与目标

### 1.1 背景

用户在 DSH composer（输入框）中写下的草稿往往缺少角色、目标、约束与输出规格，导致模型输出质量差。`linshenkx/prompt-optimizer`（TypeScript，42k+ stars，AGPL-3.0-only）是最成熟的开源提示词优化器，沉淀了系统/用户提示词优化模板、mustache 模板处理器、迭代优化与评估方法论。DSH 生态已有 12 个同类「composer 一键改写」插件（见附录 A），验证了集成路径，但均未完整承接 prompt-optimizer 的模板资产与迭代方法论。

### 1.2 目标

以**库内嵌（选择性 vendoring）**方式将 prompt-optimizer 的文本优化能力集成为 DSH Web GUI 插件：

1. composer 一键优化：system/user 双模式 + 内置双语模板库，结果流式预览，可替换/复制/撤回；替换不静默覆盖并发编辑，原草稿在本次页面会话内可恢复（F5）。
2. 零配置：默认复用 DSH 当前会话模型与凭据，浏览器不接触任何 API key。
3. 差异化：P1 提供迭代优化版本链、多模型对比与 `/po` 斜杠命令。
4. 合规开源发布：整插件 AGPL-3.0-only，履行全部 copyleft 义务。

### 1.3 非目标（明确不做）

- 不做 CLI/TUI 独立入口（P2 评估）；不做图像提示词优化（T2I/I2I）、竞技场、Function Calling 测试、提示词收藏/导入导出、MCP server、外部服务部署模式。
- 不重写上游模板文本；不自研 mustache 方言。
- 不做任何使用数据上报（零遥测）。

---

## 2. 目标用户与使用场景

| 用户          | 场景                    | 期望                              |
| ----------- | --------------------- | ------------------------------- |
| DSH 日常用户    | 输入「帮我写个周报」类模糊草稿       | 一键补全目标/依据/约束/输出格式，预览后自己决定发送     |
| Agent 任务派发者 | 给 agent 派活前写任务简报      | 草稿携带会话上下文优化，动作/输入/输出/验收可执行      |
| 提示词工程进阶用户   | 编写 system prompt、反复打磨 | 切换 system/user 模式与模板，迭代优化并对比版本链 |
| 成本敏感用户      | 不想为优化单独配 key          | 默认走会话模型；可选配便宜模型专用路由             |

---

## 3. 功能需求

### 3.1 P0（MVP，必须）

| #   | 需求              | 说明                                                                                                                                     |
| --- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | composer 优化按钮 | 注入 `conversation.input.right`（list 基数，可与同类插件并存），✨ 图标；守卫视见 §10（空/超 20k 字符/仅附件/命令 chip/忙）；进行中可点击取消 |
| F2  | system/user 双模式 | 对应上游 `optimize` / `user-optimize` 模板家族；设置项是唯一持久权威，请求体中的 `mode` 在 P0 被忽略（§8.1） |
| F3  | 内置模板库 | vendoring 上游三家族双语文本（清单与计数以 `docs/dev/vendor-manifest.md` 为准），P0 仅暴露 optimize / user-optimize 两家族；下拉元数据由 `GET /templates` 提供，模板正文只在宿主侧；默认 general-optimize / user-prompt-basic；`templateId` 失效时回退该 mode 默认模板并给 warning |
| F4  | 流式结果预览 | 结果坞（`conversation.input.dock`）流式上屏；显示模型名、耗时、token 用量（provider 未报告时显示「未提供」，不虚构 0） |
| F5  | 替换 / 复制 / 撤回 | 替换仅写回草稿不发送；替换前比对 `draftRev`，草稿已在等待期间被修改则不静默覆盖（二次确认后才覆盖）；原草稿入撤回栈（N=10 次，每次 ≤20k 字符，sessionStorage 持久，含 10 分钟内的刷新恢复）；撤回条一键还原；复制走剪贴板 |
| F6  | 模型路由 | P0 两级：设置独立模型对 → 宿主默认模型（`agentDefaultModel`）；会话级选择的可读面 ⚠ 待取证，取证通过后插为中间级；全部走 `ctx.llm.stream`，`provider`/`model` 成对必填，凭据留在宿主；命中非文本或不可用模型时继续回退并在 `meta.route` 标注降级原因 |
| F7  | 会话上下文增强 | 默认开启、可关；仅取 user 消息，从最近往前累加，命中 20 条或 32k 字符即停，不抽稀；排除当前草稿与宿主系统提示；路由落在非当前会话 provider 时默认关闭并需显式勾选（§3.4 隐私）；使用上游 context 模板变体 |
| F8  | 设置页 | schemastery `Config` 导出，全字段 `.volatile()`，宿主 SettingsForms 自动渲染；修改下一次请求生效（见 §6） |
| F9  | 错误处理与草稿安全 | 任何失败路径草稿不变；错误码按 §10 表映射为 zh/en 可读文案 |
| F10 | i18n | 界面文案保证 zh/en，缺失语言回退 en，走宿主 locale 服务；模板语言、输出语言、界面语言是三个独立概念（§7、`GLOSSARY.md`） |

### 3.2 P1

| #   | 需求         | 说明                                                   |
| --- | ---------- | ---------------------------------------------------- |
| F11 | 迭代优化 + 版本链 | 上游 `iterate` 家族；对上次结果附修订意见再优化；内存级版本链（原文/各版本并列查看），不落盘 |
| F12 | 多模型对比 | 同一草稿并发发往 2–3 个已配置模型，结果并列预览择优替换；每列独立取消；按「1 次用户动作 = 1 个并发额度」计，内部并行 ≤3，走对比专用上限（§3.4） |
| F13 | `/po` 斜杠命令 | Web GUI 聊天框内第二入口，经 `commands` 服务注册；目标态是结果只进预览、不入会话历史。⚠ 待取证：命令通道是否支持不提交消息的纯 UI 命令；不支持则降级为「结果填入草稿」 |
| F14 | 可选持久化历史 | 显式 opt-in（首次完成时询问，参照 polish 先例）；存储位置与机制 ⚠ 待取证（§14） |
| F15 | 快捷键 | 默认关闭，opt-in（避免全局按键惊扰，参照 rewriter 先例）；配置字段 `shortcutEnabled` 属 P1 预留，P0 不渲染 |

### 3.3 P2（远期评估）

CLI/TUI 入口（slash command 复用宿主路由）、变量提取与 `{{变量}}` 模板化（上游 variable-extraction 家族）、自定义模板导入。

### 3.4 非功能需求

- **性能**：按钮点击到首 token 目标 < 3s（取决于所配模型）。客户端 bundle 增量口径：干净 profile 下仅打包 client entry、gzip -9、与同 profile 未启用本插件的基线对比，增量 < 60 KB；该预算含 `/templates` 元数据，不含模板正文。宿主侧无新增常驻进程/端口。
- **安全**：宿主路由过 connection 信任栅栏 + loopback 兜底；请求体上限 256 KB；并发口径：1 次用户动作消耗 1 个额度，进程级同时在飞 ≤2，超限 429 不排队；多模型对比内部并行 ≤3，走对比专用上限，不占用该额度；浏览器零凭据。
- **隐私**：草稿（及开启时的会话上下文）仅发往本次路由选定的模型端点。路由落在非当前会话 provider 时，该 provider 上默认关闭上下文携带，用户需显式勾选并确认外发范围。**零落盘指插件自身不持久化任何草稿、结果或上下文**；优化结果写入草稿后由宿主既有的草稿持久化机制保存，属宿主行为，须在 README 明示。零遥测。
- **兼容**：`engines.dsh: ">=0.2.2-rc.5 <0.3.0"`；Node >= 22；无 webServer 的组合中路由缺席但插件不拖垮启动。
- **可维护**：vendor 目录逐字保留上游文本，清单与指纹见 `docs/dev/vendor-manifest.md`；语义一致性以 golden 快照为基准；上游漂移由同步脚本检测。

---

## 4. 插件整体架构与模块划分

单 npm 包、两半结构（生态 12 仓中 10 仓的已验证形态）：

```
dsh-prompt-optimizer-plus
├─ package.json            # dsh.bundle.patch + dsh.client(web) + engines + catalog
├─ cordis.patch.yml        # insert: { id: prompt-optimizer-plus, name: dsh-prompt-optimizer-plus }
├─ src/host/               # Node 半区（exports "."）
│  ├─ index.ts             # name/inject=['llm']/Config/apply；软依赖 ctx.inject 懒挂载
│  ├─ routes.ts            # POST .../optimize（NDJSON 流）; GET .../models; GET .../templates
│  ├─ template-catalog.ts  # 构建期生成的模板元数据注册表（id/family/双语名/默认），正文留在 vendor
│  ├─ trust.ts             # connection.requestRejection + loopback 兜底（surfishs 范本）
│  ├─ orchestrator.ts      # 组装 TemplateContext → 处理模板 → ctx.llm.stream → 归一化输出
│  ├─ model-route.ts       # 设置对 → 会话 → agentDefaultModel；推理档位钳低
│  ├─ context.ts           # sessions 近期 user 消息采集与截断
│  └─ command.ts           # P1 /po 命令
├─ src/client/             # 浏览器半区（exports "./client"，__ModuleLoader__ 工厂）
│  ├─ index.tsx            # 槽位注册：按钮(input.right) + 结果坞/撤回条(input.dock)
│  ├─ OptimizeButton.tsx / ResultDock.tsx / UndoBar.tsx / SettingsControls.tsx
│  └─ state.ts             # 撤回栈、流式状态、取消
├─ vendor/prompt-optimizer/ # AGPL vendoring（见 §5）
│  ├─ UPSTREAM.json        # 上游 repo/commit/日期/文件清单指纹
│  ├─ template/{processor,minimal,types}.ts
│  └─ default-templates/{optimize,user-optimize,iterate}/**（双语，逐字）
└─ scripts/sync-upstream.mjs # 上游同步与漂移检测
```

数据流（P0 主路径）：

```
草稿 → 客户端本地守卫(空/超长/仅附件/命令 chip/忙) → 记录 draftRev → POST .../optimize
  → trust 栅栏 → 读 volatile 设置快照 → 路由解析（可降级）→ (可选)上下文采集与裁剪
  → vendor TemplateProcessor.processTemplate(template, context) → Message[]
  → ctx.llm.stream({provider, model, messages, system?, temperature?, maxTokens, reasoningEffort, signal})
  → 输出归一化(去围栏/前缀/空结果拒绝/拒 tool-call) → NDJSON 事件(meta/delta/done/error)
  → 结果坞流式渲染 → 用户选择 替换|复制|丢弃
  → 替换前比对 draftRev（变更则二次确认）→ 原草稿入撤回栈 → 写回草稿
```

---

## 5. 与 prompt-optimizer 的集成方案（选择性 vendoring）

### 5.1 主项目分析结论（支撑本节决策）

- monorepo（pnpm workspace）：`packages/{core,ui,web,extension,desktop,mcp-server}`；根版本 2.17.0-beta.2，Node ^24.22.1；入口形态 Web/桌面/Chrome 扩展/Docker/MCP。
- `@prompt-optimizer/core`：`private:true` **未发布 npm**；tsup 构建 ESM+CJS；依赖 openai/@anthropic-ai/sdk/@google/genai/dexie/diff/jsonrepair/mustache/uuid/zod。
- 关键可复用纯逻辑：`services/template/processor.ts`（TemplateProcessor，静态方法，无外部依赖）+ `minimal.ts`（内置 mustache 子集，支持 Set Delimiter `{{=<% %>=}}` 与 helpers.toJson）+ `default-templates` 双语文本 + zod schema types。
- `PromptService` 强依赖 modelManager/llmService/templateManager/historyManager，不适合整体搬运。
- 上游语义（polish 移植注释与上游源码双重印证，**必须遵守**）：
  1. `optimizationMode: system|user` 选择模板家族，不是风格开关；
  2. `optimize` 家族 content 为裸字符串，**不渲染**直接作 system 消息，目标草稿作为独立 raw user 消息追加（保护 LangGPT 字面 `{{变量}}`）；
  3. `user-optimize`/`iterate` 家族为 MessageTemplate[]，逐条 mustache 渲染（含 `{{#hasFocus}}` 分支与 helpers.toJson）。

### 5.2 内嵌范围与改造点

| 上游模块                                                               | 处置                                                        |
| ------------------------------------------------------------------ | --------------------------------------------------------- |
| template/processor.ts、minimal.ts、types.ts                          | 逐字 vendoring；types 中 zod schema 保留（zod 进入插件 dependencies） |
| default-templates：optimize(8 组)/user-optimize(6 组)/iterate(3 组) 双语 | 逐字 vendoring；evaluation/image/variable 家族不搬               |
| PromptService/LLMService/adapters                                  | **不搬**。模型调用适配为注入 `ctx.llm`（DSH 侧 ILLMService 等价接口）        |
| TemplateManager                                                    | 不搬运行时；构建期由 vendor 文本生成静态只读注册表（P0 无自定义模板）                  |
| 存储/历史/收藏/preference                                                | 不搬（P0 零落盘；P1 历史另行设计）                                      |

改造点集中在一个薄适配层 `orchestrator.ts`：实现「模板解析 → Message[] → ctx.llm.stream」的编排，等价上游 `resolveOptimizationMessages` 语义；vendor 文件本身零修改（如必须修改，文件头标注修改说明与日期，履行 AGPL §5）。

### 5.3 上游同步

`scripts/sync-upstream.mjs`：按 `vendor/UPSTREAM.json`（与 `docs/dev/vendor-manifest.md` 同源）固定的 repo+commit 拉取清单文件、比对指纹、报告漂移；升级上游 = 显式改 commit + 重生成 golden 快照 + 跑模板回归（§11）。上游 develop 分支持续活跃，P0 锁定单一 commit。

---

## 6. 与 DSH 0.2.2-rc.5 的兼容性设计

以下契约均已从本机 rc.5 文档与 ≥2 个插件源码交叉验证：

1. **插件形态**：cordis 函数插件，named export `name`/`inject`/`apply(ctx, config)`；经 `dsh plugin --profile web add dsh-prompt-optimizer-plus` 安装，`dsh.bundle.patch` 指向 cordis.patch.yml 的 insert 行。
2. **依赖策略**：硬依赖仅 `inject: ['llm']`；`webServer`/`connection`/`sessions`/`commands`/`agentDefaultModel` 经 `ctx.inject`/`ctx.get` 懒读并优雅降级（rongxingda 教训：把 webServer 列硬依赖会让纯 CLI 组合中整个插件消失；Y1X1n 教训：HTTP 载体服务名历史漂移过 httpServer→webServer，需双名等待）。
3. **设置契约（rc.5 硬约束）**：导出 `Config`（schemastery）；**每个可调字段必须 `.volatile()`**，否则 SettingsForms.describe() 丢弃该项、write() 拒绝；volatile 字段运行时是引用 cell（`.get()`），**每次请求重新取值**，不得缓存启动快照；枚举字段用宽松 string + 使用处归一化（防旧配置值撞严格 union 导致整行解析失败）。schemastery 必须放 dependencies 而非 peer（profile autoInstallPeers:false，Y1X1n issue #5 实证）。
4. **客户端半区**：`dsh.client: { platform:"web", inject:[ "@deepseek-ai/dsh-client-ui-conversation", "@deepseek-ai/dsh-client-locale" ] }`；bundle 以 `window.__ModuleLoader__.load({id, factory(require)})` 形态交付，React 由宿主提供（peer optional）；槽位 `conversation.input.right`（按钮）与 `conversation.input.dock`（结果坞/撤回条）。
5. **信任栅栏**：路由先问 `ctx.connection.requestRejection`（Host/Origin + 会话 Cookie），再跑结构型 loopback 兜底；宿主已放行时不重复判 Origin/Sec-Fetch（桌面壳桥接 fetch 无这些头，surfishs trust.ts 范本）。
6. **模型调用纪律**：`ctx.llm.stream({provider, model, ...})`（两者成对必填）+ 截止时间 + 调用方取消双检 + 终止 finish 校验 + 拒绝 tool-call 输出（官方 session-title 辅助调用同款纪律）；推理档位默认取该模型支持的最低档（优化是格式化元任务），取不到则省略；模型不支持采样参数时省略 `temperature` 而非强行下发；`maxTokens` 是否含 reasoning tokens ⚠ 待取证（M0 实测），实测前按「含 reasoning」保守配置预算（polish 教训：预算不足推理模型只思考不产出）。
7. **版本声明**：`engines.dsh` 与 `dsh.compatibility` 写实测范围 `>=0.2.2-rc.5 <0.3.0`，附 `dshReleases` 实测矩阵（oss-prompt-optimizer 先例）；发布前在 rc.5 临时 profile 上做 boot 验证 + 真实模型冒烟。

---

## 7. 配置项（P0）

全部 `.volatile()`，宿主设置页热生效；profile 层可经 cordis.patch.yml `config:` 覆盖。

| 键                | 类型/默认                      | 说明                                                            |
| ---------------- | -------------------------- | ------------------------------------------------------------- |
| mode             | string / "user"            | "system" 或 "user"，选择模板家族；设置项是唯一权威，请求体同名参数 P0 忽略               |
| templateId       | string / ""（按 mode 取默认）    | 内置模板 id；失效时回退该 mode 默认模板并给 warning                            |
| outputLanguage   | string / "auto"            | 输出语言 auto/zh/en；auto 按草稿 CJK 占比检测（≥20% 判 zh，否则 en，混排取多数）     |
| useCustomModel   | boolean / false            | 开启独立优化模型                                                      |
| provider / model | string / ""                | 独立模型对：须同时给出或同时为空，只给一个视为配置错误                                   |
| fallbackProvider | string / ""                | 回退模型对的 provider，与 `fallbackModel` 成对                           |
| fallbackModel    | string / ""                | 回退模型对的 model，与 `fallbackProvider` 成对；仅在主路由零产出失败时启用一次         |
| includeContext   | boolean / true             | 携带会话近期 user 消息；路由落在非当前会话 provider 时默认 false                     |
| temperature      | number / 0.2 (0–2)         | 低温格式化任务；模型不支持采样参数时不下发该参数                                      |
| maxTokens        | number / 8192 (1024–32768) | 输出预算；是否包含 reasoning tokens ⚠ 待取证（M0 实测），实测前按包含处理                |
| autoMaxTokens    | boolean / true             | 按输入长度上浮：`clamp(4096 + ceil(inputChars / 2), 4096, min(modelContext * 0.5, 32768))`；用户显式设置的 maxTokens 不被覆盖 |
| timeoutSeconds   | number / 120 (10–600)      | 整调用截止                                                         |
| reasoningEffort  | string / "lowest"          | lowest / session；lowest = 该模型支持的最低档，取不到则不传                    |
| shortcutEnabled  | boolean / false            | P1 预留字段，P0 不渲染                                                |
| debugLog         | boolean / false            | profile 层调试日志：仅记正文长度与模板 id，不落盘正文                               |

运行上限（进程级在飞 2、对比并行 3、body 256 KB、草稿 20k 字符、上下文 20 条/32k 字符）不作为用户设置暴露，仅 profile 层可调（rewriter 先例：防暴露值被写入绕过钳制）。

模板语言（`templateLanguage`，zh/en）决定选用哪份模板正文，默认跟随宿主 locale、缺失回退 en；它与输出语言（`outputLanguage`）、界面语言（`uiLocale`）相互独立，不得互换使用。

---

## 8. 输入输出与交互流程

### 8.1 线协议

`POST /prompt-optimizer-plus/optimize`

请求：`{ draft, draftRev, includeContext?, sessionId?, provider?, model? }`

- `provider` / `model` 仅供 P1 多模型对比使用；P0 忽略该字段，路由一律由设置与宿主默认决定，服务端校验并禁止客户端指定任意 provider。
- `mode` / `templateId` / `outputLanguage` 以设置为准，P0 不进请求体。

响应：NDJSON 事件流

- `{type:"meta", provider, model, route:{source:"settings"|"default"|"fallback", degraded?, omittedParams?}, warning?}`
- `{type:"delta", text}` × N
- `{type:"done", usage?:{promptTokens?, completionTokens?}, elapsedMs}`
- `{type:"error", code, message}`

`usage` 字段缺失表示 provider 未报告（界面显示「未提供」，不补 0）；中途失败必须走 `error` 事件，不呈现为截断的假成功。

`GET /prompt-optimizer-plus/models`：可路由模型清单，形状 `{ provider, model, label, capabilities:{ text, reasoning } }[]`；会话可能选着图像模型，面板需自行选择（polish 先例）。

`GET /prompt-optimizer-plus/templates`：模板元数据 `{ id, family, name:{zh,en}, default }[]`，不含模板正文。

### 8.2 交互状态机

| 状态 | 事件 | 守卫 | 迁移 |
| --- | --- | --- | --- |
| idle | 点 ✨ | 守卫视通过（§10） | → streaming |
| idle | 草稿空 / 超 20k 字符 / 仅附件 / 命令 chip / 已有在飞请求 | — | 停留 idle，本地提示 |
| streaming | 点取消或 AbortSignal 触发 | — | → error(E_CANCELLED)，丢弃已收内容 |
| streaming | 点发送 | 发送键禁用 | 不迁移，tooltip「优化进行中」 |
| streaming | 收到 done 且正文非空 | 归一化后有正文 | → preview |
| streaming | 收到 error / 空产出 / tool-call 输出 | — | → error |
| preview | 点替换 | `draftRev` 未变 | → applied，原草稿入撤回栈 |
| preview | 点替换 | `draftRev` 已变 | 二次确认；确认后 → applied 并压栈，取消则停留 preview |
| preview | 点复制 / 丢弃 / 重新生成 | — | 停留 preview（重新生成回到 streaming） |
| preview | 草稿被外部修改（含另一标签页） | — | → idle，提示「草稿已变化，预览已丢弃」 |
| applied | 点撤回 | 栈非空 | 还原草稿 → idle，撤回条消失 |
| applied | 草稿被编辑或发送 | — | → idle，清空本次预览态（栈保留） |
| error | 点重试 | 参数快照仍有效 | → streaming（复用发起时快照，不重读设置） |

全部状态：草稿只由用户动作（替换/撤回）改写；任何失败路径草稿不变。

---

## 9. 许可证与合规义务清单（AGPL-3.0-only）

主项目 LICENSE 首行明示 "GNU Affero General Public License v3.0 only"（GitHub API 显示 NOASSERTION 系自定义抬头所致）。内嵌其代码/模板文本后整插件构成衍生作品：

1. 插件仓库与 npm 包整体以 **AGPL-3.0-only** 发布；package.json `license` 字段一致；随包分发完整 LICENSE 文本。
2. 保留上游版权声明（Copyright (C) 2025 linshenkx）；vendor 目录附 NOTICE：来源 repo、commit、文件清单、AGPL 声明。
3. 对上游文件的任何修改逐处标注修改说明与日期（AGPL §5）。
4. npm 分发即提供对应源码：包内附完整可构建源码（`src/`、`vendor/`、`scripts/`、构建配置与 lockfile），仓库公开；发布产物与仓库 tag 一一对应。不以「源码获取指引」单独履约。
5. AGPL §13 网络交互条款：若未来以托管服务形态提供修改版，须向网络用户提供修改版源码获取入口；P0 本地插件形态下随包源码即满足，PRD 记录该义务以防形态演化时遗漏。
6. 依赖合规：zod(MIT)、schemastery 等宽松许可依赖与 AGPL 兼容；不得引入许可冲突依赖（CI 加 license 检查）。
7. 不搬用任何 MIT 插件的实现代码（仅借鉴设计思想），避免混入额外声明义务；polish（AGPL-3.0-or-later）代码如引用需按其许可保留声明——P0 不引用其代码。

---

## 10. 错误处理、日志与异常场景

| 场景 | 处置 |
| --- | --- |
| 草稿空 / 超 20k 字符 / 仅附件 / 命令 chip / 已有在飞请求 | 客户端本地拒绝，不发请求，守卫视区分文案 |
| 无任何可用模型路由 | 宿主 503 + 引导文案「请先在设置中配置模型」（E_NO_ROUTE） |
| 路由命中非文本或不可用模型 | 按 F6 继续回退，`meta.route.degraded` 标注原因，结果坞提示「已改用 X」；全部不可用才 503 |
| 独立 provider 未授权携带上下文 | 该 provider 上 `includeContext` 强制 false，并在结果坞注明「未携带会话上下文」 |
| 上下文 + 草稿超出模型窗口 | 先按比例削减上下文至 0，仍超则 E_CONTEXT_TOO_LONG，不截断草稿 |
| 上游 401/403/429/5xx | 映射为 E_PROVIDER_AUTH / E_RATE_LIMIT / E_UPSTREAM_5XX；不自动重试计费调用（fallback 仅在零产出失败时启用一次） |
| 超时 / 用户取消 | AbortSignal 贯穿 stream；取消后草稿不变、面板显示已取消（E_TIMEOUT / E_CANCELLED） |
| 空产出 / 纯推理无正文 | 归一化层拒绝空结果，报 E_EMPTY_OUTPUT「模型未产出正文，建议提高 maxTokens 或换模型」 |
| 输出带围栏 / 标签前缀 | 归一化剥离（qwh 先例正则）；不因此拒绝好结果 |
| 模型返回 tool-call | 归一化层拒绝并报 E_EMPTY_OUTPUT，不把工具调用当正文 |
| 并发超限 | 429 不排队（Y1X1n 先例：排队只会让额度消耗更晚爆发） |
| 模板渲染失败 | TemplateValidationError → E_TEMPLATE_INVALID，文案指明模板 id |
| 模板 id 失效 | 回退该 mode 默认模板，`meta.warning` 提示，不报错 |
| 信任栅栏拒绝 | E_TRUST_REJECTED 直返，不消耗模型调用 |
| 插件加载失败 | 硬依赖仅 llm；软依赖缺席逐功能降级并 logger.warn 一次性告警 |

**错误码表**（实现与契约测试共用，文案随 `uiLocale` 输出 zh，缺失语言回退 en）：

| code | HTTP | 场景 | 文案要点 |
| --- | --- | --- | --- |
| E_DRAFT_EMPTY | 400 | 草稿为空 | 请先输入草稿 |
| E_DRAFT_TOO_LONG | 413 | 草稿 > 20k 字符 | 草稿过长，请精简后再试 |
| E_BODY_TOO_LARGE | 413 | 请求体 > 256 KB | 请求过大 |
| E_TRUST_REJECTED | 401/403 | 信任栅栏拒绝 | 请求来源不受信任 |
| E_NO_ROUTE | 503 | 无可用模型 | 请先在设置中配置模型 |
| E_CONTEXT_TOO_LONG | 413 | 草稿 + 上下文超模型窗口 | 上下文过长，请减少携带条数 |
| E_TEMPLATE_INVALID | 500 | 模板渲染失败 | 模板配置有误（含模板 id） |
| E_PROVIDER_AUTH | 502 | 上游 401/403 | 模型凭据无效或过期 |
| E_RATE_LIMIT | 429 | 上游 429 | 请求过于频繁，请稍后再试 |
| E_CONCURRENCY | 429 | 进程级在飞超限 | 同时进行的优化过多，请等待当前请求结束 |
| E_UPSTREAM_5XX | 502 | 上游 5xx | 模型服务暂时不可用 |
| E_TIMEOUT | 504 | 整调用超时 | 优化超时 |
| E_CANCELLED | 499 | 用户取消 | 已取消 |
| E_EMPTY_OUTPUT | 502 | 空产出 / 纯推理无正文 / tool-call | 模型未产出正文，建议提高 maxTokens 或换模型 |

日志：走宿主 `ctx.logger`；默认仅记录请求 id、路由、耗时、错误码，**不记录草稿与结果正文**；调试开关 `debugLog`（profile 层，默认 false）开启后可记录正文长度与模板 id，仍不落盘正文。零遥测。

---

## 11. 测试与验收标准

### 11.1 测试分层

1. **单元（vitest，node）**：vendor 处理器与上游语义一致性——基准为 golden 快照（每条模板 × 固定样例 → 渲染结果哈希，随 vendor commit 更新）。断言：system 家族不渲染直作 system 消息 + raw user 追加；user/iterate 家族 mustache 渲染（Set Delimiter、helpers.toJson、条件分支）；模板注册表完整性（三家族双语成对、id 校验）。
2. **契约测试**：Config 全字段 volatile；volatile cell 解包；旧枚举值宽松归一化；NDJSON 事件序列；错误码映射表全覆盖。
3. **宿主集成（临时 profile，rc.5）**：boot 组合挂载；无 webServer 组合中插件存活且路由缺席；信任栅栏（伪造 Origin/非 loopback 拒绝）；body 上限；并发 429；mock llm 的流式/超时/取消/空产出路径。
4. **客户端（jsdom + testing-library）**：按钮守卫、流式渲染、替换/撤回栈、失败草稿不变。
5. **真实模型冒烟（发布门槛，人工执行）**：CI 只跑 mock，不访问真实 provider。发布前在 rc.5 临时 profile + 至少 1 个真实 provider 上人工执行：中文草稿 user 模式、英文草稿 system 模式、上下文开关两态、取消、撤回、替换后刷新页面撤回、图像模型降级、空产出路径；结果（日期 / provider / model / 结论）记入发布 checklist，逐项核对草稿安全。
6. **上游漂移**：sync-upstream 脚本在 CI 跑指纹比对与 golden 快照比对，任一漂移即红灯。

### 11.2 P0 验收标准（全部满足方可发布）

- [ ] rc.5 上安装→重启→按钮出现→优化→替换→撤回全链路通过；全部失败路径草稿不变；替换后 10 分钟内刷新页面仍可撤回（F5 承诺口径）；preview 期间草稿被修改时不静默覆盖。
- [ ] 零配置：不填任何 key，跟随会话模型完成优化。
- [ ] 设置页所有字段可见可改，改后**下一次请求**生效（无需重启）。
- [ ] 三家族模板逐字与锁定 commit 一致（指纹校验），system/user 语义测试全绿。
- [ ] 浏览器侧抓包确认无凭据外泄；非 loopback/伪 Origin 请求被拒。
- [ ] LICENSE/NOTICE/源码指引齐备，npm 包 license 字段 AGPL-3.0-only。
- [ ] 客户端 bundle gzip 增量 < 60 KB；零遥测（网络请求审计仅有所配模型端点与同源路由）。

---

## 12. 实施里程碑（单人全职假设；人力与期限仍待产品方确认，见 §14）

| 里程碑   | 内容                                                       | 预估     |
| ----- | -------------------------------------------------------- | ------ |
| M0 定案 | `docs/dev/vendor-manifest.md` 固化清单与指纹、许可复核、rc.5 契约冒烟、maxTokens/推理语义实测 | 3 天    |
| M1 P0 | 宿主路由（含 `/templates`）+ 编排 + vendor 集成 + 客户端按钮/结果坞/撤回 + 设置 + i18n + 测试 | 10–12 天 |
| M2 P1 | 迭代版本链、多模型对比、`/po`、opt-in 历史、快捷键                        | 5–7 天  |
| M3 发布 | rc.5 实测矩阵、真实模型冒烟（人工）、合规清单核对、npm 发布 + GitHub 开源        | 2 天    |

---

## 13. 风险与缓解

| 风险                                | 等级    | 缓解                                                                  |
| --------------------------------- | ----- | ------------------------------------------------------------------- |
| 上游 develop 快速演进导致 vendor 漂移       | 中     | 锁定 commit + `vendor-manifest.md` + golden 快照 + CI 指纹门禁；升级走显式 PR    |
| DSH rc 线契约再漂移（服务名/设置 API 历史已漂移多次） | 中     | 硬依赖最小化 + 双名等待 + 结构型接口探测（smart-prompt 先例）+ 发布前 boot 验证             |
| AGPL 传染被误解为可宽松发布                  | 高（合规） | §9 义务清单进发布 checklist，CI license 检查                                  |
| 推理模型预算耗尽只产出思考                     | 中     | 预算覆盖 reasoning + 取最低推理档 + 空产出显式报错（E_EMPTY_OUTPUT）                     |
| 上游模板对 DSH 场景过长/过重                 | 低     | 默认选 basic/general 轻量模板；重型模板留给用户显式选择                                  |
| 与已装同类插件界面重复（槽位本身不冲突）           | 中     | 两个槽位均为 list 基数可并存；真实风险是多个 ✨ 按钮并列，README 给出共存说明与关闭建议                   |
| 会话内容经独立模型外发给第三方 provider          | 中（隐私） | 该 provider 上默认关闭上下文携带 + 首次开启需显式确认                                     |
| 模板元数据面缺失导致 F3 卡住                 | 低     | 以 `GET /templates` 为准，M1 首日完成联调                                        |

---

## 14. 待确认问题

1. **P1 持久化历史的宿主存储机制**：rc.5 是否向插件提供官方 KV/文件存储服务，抑或需插件自管 profile 目录文件——本机证据未覆盖，M2 前取证。
2. **多模型对比的模型清单来源**：`agentDefaultModel`/`settings` 中已配置 provider 清单的完整枚举面（polish 的 /models 路由实现可参考，但 rc.5 上的服务面需实测）。
3. **上游模板中依赖 conversationMessages/toolsContext 的 context 变体**在仅取 user 消息的裁剪上下文下的效果回归——M1 用真实模型评估，必要时 P0 仅启用非 context 变体。
4. **实施人力/期限**：本 PRD 里程碑为单人假设（M1 10–12 天），需产品方确认。
5. **DSH 官方插件市场收录要求**（catalog 字段已按 Stijnus 先例预留 summary/category）：收录审核流程待确认。
6. **会话级模型选择的可读面**：F6 中间级的前置条件；rc.5 是否有 per-session 模型选择的读取 API，取证通过才加该级。
7. **`maxTokens` 是否包含 reasoning tokens**：M0 用真实 provider 实测，结论回写 §7 与 §6.6。
8. **`/po` 命令通道能力**：`commands` 服务是否支持「不提交消息、只触发 UI 预览」的命令；不支持则 F13 降级为「结果填入草稿」。
9. **真实模型冒烟的执行人与凭据来源**：CI 不持有真实 key，需指定本机执行人与 provider。

---

## 附录 A：12 个同类插件逐仓分析（取证：2026-11-24 浅克隆源码）

### A1. benrong2048-boop/dsh-prompt-polish（@benrong/dsh-prompt-polish 0.2.6，AGPL-3.0-or-later，JS）

- **功能/用户**：composer ✨ 润色按钮；system/user/iterate 三模式、变量提取、opt-in 本地历史与版本链对比、token 成本展示。面向想完整承接 prompt-optimizer 能力的用户。
- **结构/数据流**：lib/{index,prompts,processor,mustache,extraction,templates-generated}.js；宿主三路由（optimize NDJSON 流 / models / extract-variables），inject=['webServer','connection','llm','agentDefaultModel']；浏览器不持凭据。
- **集成方式**：单包 bundle patch；**上游模板逐字移植 + 自实现 mustache 子集**（gen-templates.mjs 生成注册表），字段名对齐上游 OptimizationRequest。
- **优点**：本项目最直接先例——AGPL 移植合规路径、上游语义注释（system 不渲染/user 走 mustache）、预算覆盖推理 token 的教训。**局限**：自实现 mustache 有偏离上游风险；历史存浏览器侧。**复用**：移植语义口径、/models 路由动机、成本展示与 opt-in 历史交互。
- **rc.5 适配**：engines >=0.1.7-0，rc.5 实测状态待确认；其连接信任栅栏写法可直接借鉴。

### A2. rongxingda/dsh-prompt-enhance（dsh-prompt-enhance 0.3.4，Apache-2.0，TS）

- **功能**：一键结构化改写 + 原文/结果并排预览 + 回填/复制/撤回 + Ctrl+Alt+E 快捷键 + /enhance 命令。
- **结构**：src 宿主（enhance-routes/enhancer/orchestrate/sse/settings-source）+ src/client React 组件（EnhanceButton/ResultPanel/UndoBar/undo-stack）；esbuild 构建 lib。
- **集成**：inject=['llm']，webServer 懒挂载（注释明确记录硬依赖 webServer 曾导致 CLI 组合整插件消失的事故）；设置读三代 API（0.1.1 独立模块/0.1.2 installSection/0.2.x SettingsForms.describe），每请求现读。
- **优点**：工程化最完整的范本之一——README 记录逐版本 boot 验证与包 diff 方法论；模型路由三级优先级；辅助调用纪律（deadline/取消/finish 校验/拒 tool-call）。**局限**：单模板单策略，无模板库。**复用**：settings-source 兼容层思想、撤回栈、验证方法论。
- **rc.5 适配**：声明 <0.3.0，实测记录到 0.2.1-rc.5（与 0.2.2-rc.5 的差异需按 §11 冒烟复验）。

### A3. huaguoxingkong/dsh-prompt-rewriter（1.9.1-dev.1，MIT，JS，309 stars 生态最高）

- **功能**：原地改写不发送；三套内置规则集（legacy/intent-first/workbuddy）+ 自定义规则（JSON 字符串存储，上限 10 条）；上下文感知（有会话历史时注入已确认约束/已排除选项，防改写与已定结论矛盾）；引用图片/文件开关；opt-in 快捷键。
- **结构**：index.js（宿主，zstd 压缩内嵌资源）+ client.js（**ModuleLoader** 工厂，内嵌官方品牌 SVG/APNG）+ 三个 rules.mjs；路由 /api/prompt-enhance 注册在共享浏览器连接通道（继承宿主认证与中间件）。
- **优点**：规则集可切换与自定义规则的设置存储手法（volatile string 承载 JSON）；「只改不发送」的克制交互；上下文防矛盾设计。**局限**：无流式预览面板（原地改写）；规则文本非上游资产。**复用**：运行上限不进用户设置的钳制哲学、custom rules 存储形态。
- **rc.5 适配**：engines >=0.1.0；client.immediately:true + inject conversation/locale，与 rc.5 契约一致。

### A4. Y1X1n/dsh-prompt-optimizer（@y1x1n/dsh-prompt-optimizer 0.6.6，MIT，TS）

- **功能**：五维诊断 + 改写稿 SSE 流式上屏，替换/复制/撤回；full/fast 双模式（fast 仅优化稿，等待减半）；模板/意图双策略（有无上下文自动切换）。
- **结构**：src/index.ts（宿主路由 /dsh-prompt-optimizer/optimize + test-model）+ prompt.ts（纯函数元提示词/输出解析，标记分段 <<<ANALYSIS>>>/<<<OPTIMIZED>>>）+ client React（OptimizeButton/ResultDock/SettingsCard/controller）。
- **优点**：**明确声明适配 0.2.2-rc.5 含官方桌面端**；注释级 rc.5 契约证据（schemastery 必须 dependencies、volatile cell 解包、宽松枚举、HTTP 服务名双名等待、429 不排队、fallbackModel、推理钳低、autoMaxTokens、优化稿先于分析流式到达）。**局限**：模板为自研元提示词，非上游资产；无模板库。**复用**：本 PRD §6/§7/§10 大量口径直接源于此仓实证。
- **rc.5 适配**：devDependencies 锁 0.2.2-rc.5 类型包，upstream-contract 测试守护契约。

### A5. surfishs/dsh-prompt-enhance（@surfishs/dsh-prompt-enhance 0.1.10，Apache-2.0，TS）

- **功能**：A2 同描述（明显同源分叉），另加右键快捷设置菜单、推理档位选择（reasoning-efforts/reasoning-cache）、设置页完整控件、结果坞对齐。
- **结构**：在 A2 骨架上新增 admission.ts（准入）、trust.ts（**双层信任栅栏范本**：connection.requestRejection 优先 + loopback 结构兜底；宿主放行后不重复判浏览器形头部，兼容桌面壳无 Origin 的桥接 fetch）、provider-catalog/llm-catalog。
- **优点**：trust.ts 是 rc.5 安全接入的最佳参考；NOTICE 文件合规意识。**局限**：与 A2 高度同构，差异化在设置与推理档位。**复用**：trust 分层、快捷设置菜单交互。
- **rc.5 适配**：devDeps 0.2.2-rc.3，engines <0.3.0；rc.5 需复验。

### A6. seven282/oss-prompt-optimizer（1.13.4，MIT，TS）

- **功能**：Role/Task/Context/Format 结构化优化；诊断、评估、bandit 学习（温度臂选择）、语义缓存、自动优化 hook、元优化建议、/命令、工具面。生态中功能最重。
- **结构**：src 30+ 模块（optimizer/meta/learning/cache/hook/compat/...）；compat/ 能力探测层输出降级报告；inject=['llm']，其余按功能 ctx.inject（1.8.2 从 4 硬依赖减到 1 的事故修复）。
- **优点**：**dsh.compatibility.dshReleases 逐版本实测矩阵先例**；能力探测+显式降级报告（describeDegradations）；volatile 握手纯函数化导出便于测试。**局限**：学习/缓存/自动 hook 复杂度远超 composer 插件必要面，隐私面大（持久化学习状态）。**复用**：兼容矩阵声明、降级报告模式；其 buildOptimizePrompt 被 A12 复用证明「引擎/接线分离」可行。**不采纳**：bandit/自动 hook（偏离已确认的 P0 克制范围）。
- **rc.5 适配**：dshReleases 明确标 0.2.2-rc.5 compatible。

### A7. ViewWay/dsh-prompt-optimizer（@yimiliya/\* 1.0.4，Apache-2.0，TS monorepo）

- **功能**：多轮 rewrite→self-review→fix；角色库（rolesDir 下 <slug>.md + 推荐）；技能感知（匹配已装 skills 折入元提示词，exact-name 约束防幻觉）；验收命令模板实测（verifyTimeoutMs）；领域先验注入。
- **结构**：四包 family——prompt-optimizer（宿主服务）/api-prompt-optimizer（Typert 远程 API 面）/client-ui-prompt-optimizer（UI）/bundle（组合层，用户只装 bundle）；pnpm workspace + tsdown + vitest + oxlint。
- **优点**：**唯一明确 engines >=0.2.2-rc.5 基线的 family**；多包分层（服务/API/UI/bundle）是大型插件的架构参考；安全整改文档公开（SECURITY_REMEDIATION_PLAN）。**局限**：多轮+验收命令执行成本高、复杂度大；角色/技能面与本插件模板库路线重叠度低。**复用**：bundle 分发形态思想（本插件 P0 单包足够，不采纳四包）；rc.5 依赖锁版本口径（cordis 4.1.0、zod 4.6.7）。
- **rc.5 适配**：基线即 rc.5，docs/compatibility.md 记录方法论。

### A8. Arrosam/dsh-smart-prompt（1.3.0，MIT，TS，fork of hoyyang/dsh-improve-prompt）

- **功能**：一键改写 + Revert/Retry/Iterate；**保真门**（提取路径/标识符/数字/URL/代码等硬事实，逐项校验改写后字面存活，丢失触发一次修复调用后确定性回补）；**长度门**（拒绝一句话变规格书）；缺信息时面板内追问 + Stardea 建议；附件与历史图片随草稿送模型；长按星标滑动切 Detailed/Standard/Light 模式。
- **结构**：src 30+ 模块（fidelity/length-gate/follow-up/answer-memory/workspace-knowledge/...）；HostContext **结构型声明**（不 import 宿主类型，peer 版本偏移永不变成构建失败）；tsdown 构建。
- **优点**：保真门是生态独有价值点，直接命中「优化不得丢硬事实」的真实痛点；结构型宿主接口的抗漂移设计。**局限**：每次点击最多 3+ 次模型调用，成本与延迟高；功能面大。**复用**：P1 评估引入轻量保真校验（确定性部分零模型成本）；结构型接口手法。
- **rc.5 适配**：peer 范围宽（>=0.1.0-rc <2），实际以结构探测兜底。

### A9. qwh15622336051/dsh-prompt-optimizer（@huanhuan123/dsh-prompt-optimizer 1.2.3，MIT，JS）

- **功能**：草稿改写为精确提示词，用已配置的任意模型；@引用文件/目录内容折入上下文（mentionToPath + 截断读取）。
- **结构**：纯 JS 五文件（index/client/contract/config/cordis.patch.yml）；**inject=['typert']**，经 Typert 远程方法协议暴露宿主能力（手写 @Remote 装饰器等价的 marker 元数据，免装饰器语法）；输出归一化正则（围栏/中英标签前缀剥离）。
- **优点**：展示 HTTP 路由之外的第二条宿主通道（Typert remote），plain JS 可发布同等元数据；@引用上下文是差异化输入面。**局限**：绑定 typert 服务面（版本面窄）；无流式。**复用**：输出归一化正则；Typert 通道作为路由方案的备选记录。
- **rc.5 适配**：engines >=0.2.0-rc.1 <0.3.0-0；rc.5 上 typert 服务可用性待确认。

### A10. JianYiAG/dsh-prompt-enhancer（@jianyiagi/dsh-prompt-enhancer 1.1.2，MIT，JS，子目录分发）

- **功能**：输入框一键优化写回草稿；1.1.2 起单提示词四深度档；语言不匹配最多一次重试；指代检测/角色反转检测/长度预算指令。
- **结构**：仓库根仅文档，插件实体在 dsh-prompt-enhancer/ 子目录（index/enhance-core/prompt/client.js）；**不走 HTTP 路由**：注册 /prompt-enhance 命令，浏览器经 ctx.remote.commands.execute 调用——plain-JS bundle 唯一受认可的 Client→Host 通道；schemastery 动态 import guarded（宿主缺失时 Config=undefined 仍可用）。
- **优点**：命令通道形态最轻；预算指令/输出 token 预算函数化；降级安装意识。**局限**：无流式预览、无模板库；命令通道交互面窄。**复用**：/po 命令（P1）可参考其命令注册与预算口径。
- **rc.5 适配**：peer >=0.2.0-rc.1 <0.3.0；分发需指向子目录（link:<repo>/dsh-prompt-enhancer）。

### A11. AZ-666316/dsh-prompt-optimizer-button（0.5.2，MIT，JS）

- **功能**：模型选择器与发送键之间的 sparkle 按钮；场景检测（paper/repo/agent/daily/english）+ 紧凑诊断面板；JSON 结构化输出契约（保留清单/三自检/机器可判定验收）。
- **结构**：index.js + client.js 两文件；**inject=[]**（激活零阻塞，webServer 迟加入、llm 请求时 ctx.get——桌面启动握手不被插件卡死）；POST /prompt-optimizer/rewrite；固定 x-opencode-session 路由 id 兼容按会话路由的 provider。
- **优点**：零硬依赖的启动安全设计；场景化提示词（repo 评估场景的取证要求写得极细）；provider 会话头兼容细节。**局限**：**自述「周围 Web server 无认证故此处不加」——信任栅栏缺失，是反面教材**；无流式。**复用**：启动零阻塞手法；**不采纳**：免认证路由（本插件必须过 connection 栅栏）。
- **rc.5 适配**：engines >=0.2.2-rc.1 <0.3.0-0。

### A12. Stijnus/dsh-prompt-optimizer（npm 名 dsh-prompt-rewrite 0.2.5，MIT，JS）

- **功能**：三风格（plain/sections/role-task-goal）改写，流式 meta/delta/done/error；预览/应用/撤回；风格默认值 profile 层配置 + 客户端设置行覆盖。
- **结构**：index.js + client.js；**引擎复用**：import oss-prompt-optimizer 的 buildOptimizePrompt/detectLanguage，本包只做接线；inject=['connection','llm','sessions','webServer']；GET /defaults 报告有效默认风格。
- **优点**：「引擎包 + 接线包」分离的直接先例（印证本插件 vendor 引擎/宿主接线分层）；**dsh.catalog（summary zh/en + category）市场元数据先例**；locale/\*.json 导出形态。**局限**：四硬依赖（与 A2/A6 的最小化教训相反）；风格仅三种。**复用**：catalog 元数据、locale 导出、事件流命名。
- **rc.5 适配**：engines >=0.2.1-rc.3 <0.3.0-0。

### 附录 A 总结：共性与设计依据

- **共性契约**（≥3 仓独立印证，本 PRD §6 采信）：单包两半 + bundle patch；inject 最小化 + 软依赖懒读；volatile 设置每请求现读；connection 栅栏 + loopback 兜底；ctx.llm 宿主计费调用；失败草稿不变。
- **两条宿主通道**：HTTP 路由（10 仓）与命令/Typert 远程（A9/A10）；P0 选 HTTP 流式路由（预览体验需要流），P1 /po 走命令服务。
- **上游集成先例**：A1 证明 AGPL 逐字移植可行且语义陷阱已知；A12 证明引擎/接线分离可行；本插件取 A1 的资产口径 + A4/A5 的 rc.5 契约口径 + A6 的兼容矩阵口径。
- **反面教材**：A11 免认证路由不采纳；A2 早期硬依赖 webServer 事故、A4 schemastery peer 事故均已写入兼容性设计。

---

## 附录 B：v1.1 修订记录（2026-12-03）

按评审意见逐条收敛，主要变更：

1. **可复核性**：取证基线从 `.scratch/` 迁到 `docs/dev/vendor-manifest.md`；模板计数不再在正文硬编码；语义一致性改为 golden 快照。
2. **草稿安全**（F1/F5/§8.2）：撤回栈改为 sessionStorage + 10 分钟刷新恢复；替换前比对 `draftRev`，并发编辑不静默覆盖；状态机补全为 13 条迁移。
3. **零落盘口径**（§3.4）：明确「插件自身不落盘」；优化结果经宿主草稿持久化属宿主行为，README 须明示。
4. **隐私边界**（F7/§3.4）：非当前会话 provider 默认关闭上下文携带，开启需显式勾选并确认外发范围。
5. **路由**（F6/§7）：P0 降为两级（独立模型对 → `agentDefaultModel`）；`fallbackModel` 拆为 `fallbackProvider` + `fallbackModel`；图像模型改为回退并标注降级原因。
6. **契约面**（§8.1/§10）：新增 `GET /templates`；定义 `meta.route`、`/models`、`usage` 形状；补齐 14 条错误码表。
7. **参数语义**（§7/§6.6）：`autoMaxTokens` 给出公式；`temperature` 在模型不支持时省略；`reasoningEffort` 的 `lowest` 改为语义映射；`maxTokens` 是否含 reasoning 标为待取证。
8. **语言三分**（F10/§7）：`templateLanguage` / `outputLanguage` / `uiLocale` 拆分；界面只保证 zh/en，缺失回退 en。
9. **并发口径**（F12/§3.4）：1 次用户动作 = 1 个额度，进程级在飞 ≤2；多模型对比走专用上限 3。
10. **合规**（§9）：npm 包内附完整可构建源码，不再以「获取指引」履约。
11. **验收与冒烟**（§11）：验收项改为可复现口径；真实模型冒烟明确「CI 只跑 mock，人工 checklist 留痕」。
12. **术语**：新增根目录 `GLOSSARY.md`，固定草稿/优化/替换/撤回/模式/模板家族等词。

---

## 附录 C：待补文件

- `docs/dev/vendor-manifest.md`：vendor 清单、commit、文件指纹（M0 第一交付物，骨架已建）。
- `GLOSSARY.md`：项目术语表（已建）。
- `README.md`：「数据落盘与隐私」一节已补（插件自身零落盘、宿主草稿持久化归属）。
