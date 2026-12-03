# 规格 0002：引擎适配层——模板编目、装配、路由与调用

- 规格切片：`specs/0002-engine-adaptor/`
- 状态：已定稿，待实现（M1）；实现前置见 §5（vendor 正文未落盘）
- 关联（PRD）：§3.1 的 F2/F3/F6/F7/F9、§3.4、§5.2、§5.3、§6.3、§6.6、§7、§8.1、§10
- 关联（决定与契约）：ADR-0001、ADR-0002、ADR-0003；`contracts/` 四个文件
- 关联（规格）：0001 §3.4 与 §7；0003 §3.2（调用面）；0004（消费方）
- 边界：只管宿主侧引擎逻辑；HTTP 路由、信任栅栏与首帧 `ready` 属 0003；预览态与
  替换/撤回属 0004；设置渲染属 0005

## 1. 目标与用户可见结果

本切片把「设置 + 模板 + 会话上下文 + 草稿」变成一次宿主侧模型调用，并把上游流式事件
收敛为契约事件与错误码。用户能观察到：

1. 优化结果是逐段出现的：引擎层不把增量攒成整段再发（快慢取决于所配模型）。
2. 结果区能看到来源 `provider`/`model`；发生降级、回退或模板回退时有对应提示
   （提示措辞与渲染属 0004）。
3. 上下文按设置开关携带；跨 provider 默认不携带，界面能看出本次未带（判定见 Q-03）。
4. 失败时草稿不变，错误分类稳定：无路由、鉴权、限流、上游、超时、取消、空产出、
   模板无效、上下文过长。
5. 模板正文与草稿不离开本机；零落盘、零遥测。
6. 模板下拉的元数据与优化共用一份注册表，P0 暴露 optimize 与 user-optimize 两家族。

它解决的问题：模板选择、上下文携带与模型路由互相影响；没有单一引擎层收口，
「设置唯一权威」「草稿不出本机」「失败不改草稿」三条承诺就容易在实现里各自破口。

### 覆盖范围（PRD §3.1 的 F 编号）

| F 编号 | 本规格覆盖 | 不在此处 |
| --- | --- | --- |
| F2 | 模式到模板家族、默认模板与失效回退的判定 | composer 双模式界面（0004） |
| F3 | 17 个 id 的编目、双语正文、默认项与元数据形状 | `GET /templates` 的传输（0003） |
| F6 | 候选顺序、独立模型对、宿主默认、降级、一次回退、能力检查 | 请求体越权拒绝（0003） |
| F7 | 上下文收集、排除、上限、变体、跨 provider 默认关 | 开关与勾选界面（0004/0005） |
| F9 | 失败到 `ErrorCode` 的映射与「失败不改草稿」 | HTTP 状态与流终止（0003）；zh/en 文案（0005） |

与 PRD §3 的一致性：上表逐条对齐 PRD §3.1 对应条目；F3 按 PRD「P0 仅两家族」暴露，
iterate 的三个 id 只入注册表、不暴露、不装配。PRD 内部矛盾与契约缺口见 §7，
本规格不修改 PRD 与 `contracts/`。

## 2. 范围（含不做）

做：

1. 模板编目：17 个模板 id × zh/en 共 34 份正文，家族计数 8/6/3；默认项与 `default` 标记；
   `templateId` 失效与跨 mode 家族时回退到该 mode 的默认模板并置 `templateFallback`。
2. 模板语言：宿主 locale 以 `zh` 开头取 `zh` 正文，其余或缺失取 `en`；与输出语言、
   界面语言互不影响（三者为派生值，不新增配置键）。
3. 文本装配：optimize 家族的字符串形态直作 system 消息、不渲染，草稿作为原始 user 消息
   追加在最后；optimize 的 context 变体（数组形态）逐条渲染并注入上下文变量；
   user-optimize 家族渲染 `{{originalPrompt}}`、条件段与 `helpers.toJson`。
4. 上下文收集：只取人类 user 消息，从新到旧累加，命中 20 条或 32768 字符即停且不截断单条；
   排除 system、assistant、`agent.inject` 与草稿本身；选用上游 context 模板变体。
5. 路由：候选顺序为设置级独立模型对 → 宿主默认；不可用或非文本模型跳过并标降级；
   两者都不可用报无路由；主路由零产出时用回退模型对再调一次，一次为限。
6. 调用：`ctx.llm.stream`；推理档取值；`autoMaxTokens` 预算；超时与取消共用一个
   `AbortSignal`。
7. 事件与错误：`meta`/`delta`/`done`/`error` 的形状与顺序；`usage` 映射；§3.7 表全覆盖。
8. 归一化：剥离成对围栏与固定前缀；空产出与 tool-call 一律拒绝。
9. 隐私与许可：日志脱敏；新增源码文件带 AGPL SPDX 头。

不做：

- 不实现 HTTP 路由、信任栅栏、256 KB 体积闸、并发闸、`ready` 首帧与 `cancel` 响应——
  属 0003（PRD §3.4、§8.1、§10；0003 §1）。
- 不做预览态、替换、撤回与草稿持久化——属 0004（PRD §3.1 的 F1/F4/F5）。
- 不做设置页渲染、范围校验与错误文案渲染——属 0005（F8 与 F9 后半）。
- 不引入 vendor 正文、不做上游同步与指纹页面——属 0001 与 PRD §5.2/§5.3。
- 不做 iterate 迭代工作流（P1，PRD §3.1）；三个 iterate id 只入注册表、不暴露。
- 不做多模态输入、工具调用执行与 agent 模式；出现 tool-call 只拒绝（PRD §6.6）。
- 不做自动重试与多轮回退；只有一次回退（PRD §6.6、§7）。
- 不做上下文摘要、抽稀与跨会话记忆（PRD F7 明确禁止抽稀）。
- 不做 `GET /models`、会话级模型选择的持久化与选择界面（PRD §8.1、§14#6）。
- 不做计费、额度与模型能力探测界面（PRD §3.1 无对应 F 编号）。

## 3. 契约（只写形状，不写实现）

本规格不新增、不修改 `contracts/` 的类型；下列形状全部引用或由 `contracts/` 组合而来，
插件内部类型留在 `src/host/engine/`。

### 3.1 引用的契约

- `OptimizeRequest`、`TemplatesResponse`、`TemplateSummary`、`TemplateFamily`：`contracts/routes.ts`。
- `ServerEvent`、`ReadyEvent`、`MetaEvent`、`DeltaEvent`、`DoneEvent`、`ErrorEvent`、
  `RouteInfo`、`RouteSource`、`UsageInfo`：`contracts/ndjson-events.ts`。
- `ErrorCode`、`ERROR_CODES`：`contracts/error-codes.ts`。
- `Config`、`CONFIG_RANGES`：`contracts/config.ts`。
- `ROUTES`、`ROUTE_META`：由 0003 消费；本层不拼接路径、不做方法判定。

### 3.2 引擎形状

```ts
type EngineEvent = Exclude<ServerEvent, ReadyEvent>  // ready 由 0003 产出

interface EngineDeps {
  ctx: Context            // cordis；用 ctx.llm、ctx.logger 与会话读取面
  readConfig(): Config    // 每次调用现读，禁止构造期缓存
}

interface Engine {
  listTemplates(): TemplatesResponse
  optimizeStream(req: OptimizeRequest, signal: AbortSignal): AsyncIterable<EngineEvent>
}
```

- `optimizeStream` 不抛异常：所有失败以 `ErrorEvent` 终止；`ReadyEvent` 不在返回值内。
- `req.draftRev` 与 `req.includeContext` 不参与本层判定（设置唯一权威，PRD §3.1 的 F2/F7）。

### 3.3 目录布局

```text
src/host/engine/
  index.ts      createEngine(deps): Engine
  catalog.ts    注册表数据与 listTemplates 投影
  assemble.ts   文本装配
  context.ts    上下文收集
  route.ts      路由、能力检查与回退决策
  invoke.ts     ctx.llm.stream 调用与事件转发
  normalize.ts  输出归一化
  errors.ts     上游失败到 ErrorCode 的映射
```

### 3.4 编目与装配形状

```ts
type TemplateContent = string | readonly MessageTemplate[]  // vendor 类型

interface CatalogEntry {
  id: string
  family: TemplateFamily
  name: TemplateName
  default: boolean
  contextVariant: boolean
  content: { zh: TemplateContent; en: TemplateContent }
}

interface PromptAssembly {
  templateId: string
  family: TemplateFamily
  messages: RequestMessage[]       // ctx.llm.stream 的 messages
  templateFallback: boolean
  context: ContextSlice
}

interface ContextSlice {
  included: boolean
  messages: readonly { role: string; content: string }[]
  text: string                     // 与上游 formatConversationAsText 同构
  cutBy: 'count' | 'chars' | null
  withheldBy: 'disabled' | 'cross-provider' | 'unavailable' | null
}
```

### 3.5 路由与预算形状

```ts
interface RouteCandidate { provider: string; model: string; source: RouteSource }

interface RoutePlan {
  candidates: readonly RouteCandidate[]   // 按尝试顺序；含可选的回退对
  degraded: boolean
  degradedReason: DegradedReason | null   // 进 NDJSON 的 meta.route.degradedReason
  omittedParams: readonly string[]        // P0 只可能是 'temperature'
}
```

- `meta.route = { source: 实际使用候选.source, degraded, omittedParams }`。
- 预算：`autoMaxTokens=true` 且模型窗口已知时，
  `maxTokens = clamp(4096 + ceil(inputChars/2), 4096, min(window*0.5, 32768))`；
  窗口未知用 `Config.maxTokens`；`autoMaxTokens=false` 用 `Config.maxTokens`。
  `inputChars` 为装配后所有消息正文的字符数之和。

### 3.6 事件映射形状

| 上游条件 | 本层输出 |
| --- | --- |
| 路由确定（有候选） | 首个事件 `meta{provider,model,route,templateFallback?}` |
| `text-delta` | `delta{text}`（归一化后；空串不发） |
| `reasoning-delta` | 不产出事件 |
| `usage` | 累积，进 `done.usage` |
| `finish{kind:'stop'}` | `done` |
| `finish{kind:'max-tokens'}` | `done`；正文为空则 `error E_EMPTY_OUTPUT` |
| `finish{kind:'tool-calls'}` | `error E_EMPTY_OUTPUT` |
| `finish{kind:'aborted'\|'error'}` | 按 §3.7 映射 |
| 出现 `tool-call-delta` | 丢弃该块，置 tool-call 标志 |
| 模板校验或渲染异常 | `error E_TEMPLATE_INVALID` |

- `meta` 全流只发一次，且不得晚于首个 `delta`；全程零 `delta` 时在终止事件前补发
  （`E_NO_ROUTE` 除外，此时只发 `error`）。回退模型对生效时 `meta` 取回退候选。

### 3.7 失败映射形状

| 条件 | `ErrorCode` |
| --- | --- |
| 无可用候选（含 `provider`/`model` 不完整） | `E_NO_ROUTE` |
| 上游 401 或 403 | `E_PROVIDER_AUTH` |
| 上游 429 | `E_RATE_LIMIT` |
| 上游 5xx 或网络错误 | `E_UPSTREAM_5XX` |
| `code=CONTEXT_WINDOW_EXCEEDED` | `E_CONTEXT_TOO_LONG` |
| `code=EMPTY_RESPONSE` 或正文为空 | `E_EMPTY_OUTPUT` |
| `finish.tool-calls` 或 tool-call 块 | `E_EMPTY_OUTPUT` |
| 模板渲染或校验失败 | `E_TEMPLATE_INVALID` |
| 超时截止 | `E_TIMEOUT` |
| 调用方取消 | `E_CANCELLED` |
| 其他或未知失败 | `E_UPSTREAM_5XX` |

- 本层不产出 `E_BAD_REQUEST`、`E_DRAFT_EMPTY`、`E_DRAFT_TOO_LONG`、`E_BODY_TOO_LARGE`、
  `E_TRUST_REJECTED`、`E_PROVIDER_OVERRIDE`、`E_CONCURRENCY`（0003 职责），测试须断言。
- `ErrorEvent.message` 为稳定的简体中文兜底文案；按界面语言的渲染归 0005（F9）。

### 3.8 usage 映射形状

| `TokenUsage` | `UsageInfo` |
| --- | --- |
| `inputTokens + cacheReadTokens + cacheWriteTokens` | `promptTokens` |
| `outputTokens` | `completionTokens` |

- 缺失的源字段按 0 相加；整个 `usage` 块缺失时 `done.usage` 省略，不补 0。
- 发生过回退时取最终成功一次调用的 `usage`，不累加失败尝试。

### 3.9 语言规则

- 模板语言只看宿主 locale：`zh` 前缀取 `zh`，其余或缺失取 `en`。
- `outputLanguage` 只作为模板变量参与渲染，不改变模板语言选择。
- `templateLanguage` 与 `uiLocale` 是派生值，不落配置键（`contracts/config.ts` 头注）。

## 4. 验收标准

命令列约定：`T=x.spec.ts` 即运行 `pnpm vitest run tests/unit/engine/x.spec.ts`。
证据列「仓库 spec」指该 spec 文件本身（断言即证据）；其余写路径或 issue 评论。
人工项须注明执行人与判定条件；冒烟证据只落 issue 评论，不进仓库。

| ID | 验收标准 | 验证方式（命令/人工项） | 证据落点 |
| --- | --- | --- | --- |
| AC-0002-01 | 注册表 17 id、34 正文、家族 8/6/3；列表 14 条 | `T=catalog.spec.ts` | 仓库 spec |
| AC-0002-02 | 每 id 双语正文与 vendor 对应文件逐字节一致 | `T=catalog.spec.ts` | 仓库 spec |
| AC-0002-03 | 空 id 用默认；未知或跨 mode id 用默认并置回退标记 | `T=catalog.spec.ts` | 仓库 spec |
| AC-0002-04 | 模板语言：zh→zh、en 或缺失→en，与输出语言无关 | `T=assemble.spec.ts` | 仓库 spec |
| AC-0002-05 | optimize 串不渲染：`{{` 原样保留，草稿作 raw user 追加 | `T=assemble.spec.ts` | 仓库 spec |
| AC-0002-06 | optimize context 数组：循环展开 N 段并选中草稿 | `T=assemble.spec.ts` | 仓库 spec |
| AC-0002-07 | user-optimize：草稿替换、条件段两态、toJson 可解析 | `T=assemble.spec.ts` | 仓库 spec |
| AC-0002-08 | 上下文仅人类 user；排除注入、assistant 与草稿 | `T=context.spec.ts` | 仓库 spec |
| AC-0002-09 | 上限 20 条或 32768 字符；单条超长不截断，记 `chars` | `T=context.spec.ts` | 仓库 spec |
| AC-0002-10 | 上下文文本同构；序号 1 起、roleLabel、选中项字段 | `T=context.spec.ts` | 仓库 spec |
| AC-0002-11 | 关开关不携带；读取面缺席降级且不抛错 | `T=context.spec.ts` | 仓库 spec |
| AC-0002-12 | 跨 provider 默认不携带，日志记原因；同 provider 携带 | `T=context.spec.ts` | 仓库 spec |
| AC-0002-13 | 设置级独立模型对生效：`source=settings` | `T=route.spec.ts` | 仓库 spec |
| AC-0002-14 | 未启用设置级（含开关关）用宿主默认：`source=default` | `T=route.spec.ts` | 仓库 spec |
| AC-0002-15 | 半对或不可用则降级；全无候选时零调用，`E_NO_ROUTE` | `T=route.spec.ts` | 仓库 spec |
| AC-0002-16 | 非文本模型跳过；能力字段缺失视为可试 | `T=route.spec.ts` | 仓库 spec |
| AC-0002-17 | 仅零正文触发一次回退；其他失败不回退 | `T=route.spec.ts` | 仓库 spec |
| AC-0002-18 | 推理档：lowest、会话档可读、不可读回落 lowest | `T=route.spec.ts` | 仓库 spec |
| AC-0002-19 | 预算例：40k→24096；200k→32768；缺窗用配置 | `T=route.spec.ts` | 仓库 spec |
| AC-0002-20 | 调用参数齐全、范围钳制、空模型对不调用 | `T=stream.spec.ts` | 仓库 spec |
| AC-0002-21 | 不攒包：先 delta 后 finish；meta 不晚于首个 delta | `T=stream.spec.ts` | 仓库 spec |
| AC-0002-22 | usage 映射与缺失省略；elapsedMs 为整数 | `T=stream.spec.ts` | 仓库 spec |
| AC-0002-23 | 围栏与前缀剥离；剥后为空则 `E_EMPTY_OUTPUT` | `T=normalize.spec.ts` | 仓库 spec |
| AC-0002-24 | tool-call 块或终止原因不入正文，报空产出 | `T=stream.spec.ts` | 仓库 spec |
| AC-0002-25 | §3.7 表逐行映射；未知归 `E_UPSTREAM_5XX` | `T=errors.spec.ts` | 仓库 spec |
| AC-0002-26 | 超时 `E_TIMEOUT`；取消 `E_CANCELLED`；已取消零调用 | `T=stream.spec.ts` | 仓库 spec |
| AC-0002-27 | 失败不改草稿；无 fs/http/fetch；无落盘 | `T=privacy.spec.ts` | 仓库 spec |
| AC-0002-28 | 默认日志无正文；debug 只加长度与模板 id | `T=privacy.spec.ts` | 仓库 spec |
| AC-0002-29 | 两次调用之间改配置，第二次立即生效（不缓存） | `T=engine.spec.ts` | 仓库 spec |
| AC-0002-30 | 真实 provider 冒烟四条路径，结论含日期与模型 | 人工：引擎实现者执行并判「通过/不通过」 | issue 评论 |
| AC-0002-31 | 新增源码文件首行为 AGPL SPDX 头 | `head -1 src/host/engine/*.ts` | 仓库源码 |

AC-0002-30 的四条路径：user 模式中文草稿、system 模式英文草稿、上下文开关两态、
取消或空产出其一（可模拟则模拟）。判定条件：四条均得到 `done` 或预期错误码，
且草稿在失败路径未被改动。

## 5. 依赖与前置

- PRD：§3.1 的 F2/F3/F6/F7/F9（覆盖关系见 §1）、§3.4 的非功能约束、§5.2 的内嵌范围与
  改造点、§5.3 的上游同步、§6.3 的配置读取、§6.6 的调用约束、§7 的配置语义与预算公式、
  §8.1 的事件形状语义、§10 的错误与日志约束、§11 的测试分层、§14 的 #3/#6/#7/#9。
- ADR：ADR-0001（只改等价于上游 orchestrator 的一层，vendor 零修改）、ADR-0002
  （inject 只列 `llm`、配置 volatile、成对必填、双名插件）、ADR-0003（AGPL 履行：SPDX 头、
  许可文件、对应源码提供）。
- 契约：`contracts/error-codes.ts`、`ndjson-events.ts`、`routes.ts`、`config.ts` 为唯一契约源；
  本规格只引用不改动，缺口写进 §7。
- 兄弟规格：0003 §3.2 的调用面（入参 `OptimizeRequest` + `AbortSignal`，出参事件流；
  `ready` 由 0003 写）、0003 的 `GET /templates` 元数据出口、0004 对 `meta`/`usage`/`error`
  的消费、0005 对 `Config` 的渲染与范围校验。
- vendor 与清单：`docs/dev/vendor-manifest.md` 的家族与计数口径、上游 commit
  `36879f09fa63`、模板 34 份与处理器 3 个文件；字节比对以清单指纹为准。
- 工具链：`pnpm verify` 的六道门顺序；`tests/unit/engine/` 为本切片新增，若契约测试需要
  可复用的 mock llm 工厂，本切片提供 `tests/helpers/mock-llm.ts`。
- 宿主接口依据：DSH 0.2.2-rc.5 的 llm 流式文档——`GenerateOptions`、`StreamChunk`、
  `TokenUsage`、`FinishReason`、`LlmFailure`、`LlmResolvedModelInfo` 与 `resolveModelInfo`。
- 就绪门：**未过**。vendor 目前只有 `UPSTREAM.json`，37 份正文未落盘；
  `node scripts/sync-upstream.mjs --check` 报「37 个待实现期引入正文」。本规格可评审，
  实现开工前必须先完成 vendor 引入，否则 AC-0002-02 无法通过。

## 6. 风险与降级

| 风险 | 触发条件 | 降级动作 |
| --- | --- | --- |
| vendor 正文缺失 | 就绪门未过 | 不开工；不产出半成品目录或占位模板 |
| 会话读取面缺席或形状变化 | `sessionQuery`/`sessions` 取不到 | 上下文视为 unavailable，仍可优化；warn 一次 |
| 上下文裁剪效果弱 | 仅按条数与字符上限，不摘要 | M1 冒烟判定；不达标则 P0 只保留非 context 变体 |
| 模型窗口未知 | `resolveModelInfo` 无 `context` | 用 `Config.maxTokens`；超窗由上游码转 `E_CONTEXT_TOO_LONG` |
| maxTokens 语义未定 | Q-01 未收口 | 按「含 reasoning」保守预算；截断时仍有正文则算成功，日志记原因 |
| 采样参数不支持 | 能力面缺失且上游明确拒绝 | 省略 `temperature` 重试一次并记 `omittedParams`；其余不重试 |
| 跨 provider 默认关被误解 | 用户以为上下文失效 | 结果区提示（0004）+ debug 日志记 reason；同 provider 不受影响 |
| 回退面过宽 | 非零产出失败也想回退 | 只认零正文，一次为限；401/429/5xx/超时不回退，防双计费 |
| 上游事件形状漂移 | rc.5 之后增删 chunk 或 finish 种类 | 未知 chunk 忽略，未知 finish 归 `E_UPSTREAM_5XX`；兼容矩阵记录 |
| 取消与成功竞态 | abort 与 finish 同时到达 | 已有 finish 且有正文则成功，否则按 abort 分类，不报假取消 |
| 模板 id 失效或跨 mode | 配置残留旧 id | 用默认模板并置 `templateFallback`，日志记原 id |
| 日志泄露正文 | debugLog 打开或误用字段 | 日志字段白名单；默认无正文，debug 只加长度与模板 id |

## 7. 未决问题（含收口人）

**Q-01 `maxTokens` 是否包含 reasoning token**
- 状态：未取证。当前按「包含」保守执行（PRD §6.6 的临时口径）。
- 取证：读 rc.5 的 `TokenUsage`/`reasoningTokens` 语义，再用真实 provider 跑一次长推理
  提示，观察 `reasoningTokens` 与 `finish.kind`；必要时把 `maxTokens` 调到极小复现截断。
- 影响：`autoMaxTokens` 公式是否预留推理预算，直接决定截断率。
- 收口人：引擎适配实现者。结论回写本项与 PRD §14#7；PRD 由文档维护者改。

**Q-02 会话级模型选择的可读面是否存在**
- 状态：未取证。F6 的中间级暂不接入，路由保持两级（PRD §14#6）。
- 取证：读 rc.5 的会话与投影文档，并在临时 profile 内探测：
  `modelSelection` 投影的 `lastUsed` 与 `agentDefaultModel.currentSelection()`
  在同一会话内是否返回一致的选择。
- 影响：决定 F6 三级路由能否插入；不插入时「跟随会话模型」退化为「跟随宿主默认」。
- 收口人：引擎适配实现者。若结论为需要新增 `RouteSource='session'`，转契约源维护者。

**Q-03 上下文携带在跨 provider 时默认关闭的可实现方式**
- 状态：未取证。当前规则：路由 `provider` 与会话最近使用 `provider` 相同才携带，
  否则不携带并记原因；这是比 PRD 更保守的可执行近似。
- 取证：确认投影可读到最近使用的 provider 及其变更；确认契约是否需要「本次显式授权」的
  独立字段，而不复用 `includeContext`。
- 影响：F7 的「显式勾选」语义；字段落地前，打开全局开关不会解除跨 provider 默认关。
- 收口人：引擎适配实现者。若需新字段，转契约源维护者与 0005。

**Q-04 `templateLanguage` 契约缺口（已收口）**
- 结论：`templateLanguage` 与 `uiLocale` 是派生值，不是配置键；`contracts/config.ts` 头注与 PRD §7
  已写明十六键不含这两个名字，无待办。
- 收口人：契约源维护者（已收口）。

**Q-05 `RouteSource` 无 `'session'`**
- 状态：契约只有 `settings`/`default`/`fallback`。与 Q-02 联动。
- 取证：无待实测；Q-02 结论为「可读」时才需要扩枚举。
- 影响：会话级候选被采用时 `meta.route.source` 的取值；未定前不得插入该级。
- 收口人：契约源维护者。

**Q-06 `RouteInfo.degraded` 只有布尔，PRD 要求标注降级原因（已收口）**
- 结论：契约已改为联合类型——`degraded: true` 必须带 `degradedReason`
  （`settings-model-unavailable` / `non-text-model` / `fallback-used`），`degraded: false` 不得带原因。
- 影响：界面据此提示「已改用 X」。
- 收口人：契约源维护者（已收口）。

**Q-07 `autoMaxTokens` 与显式 `maxTokens=8192` 不可区分**
- 状态：契约无「用户是否显式改过」的标记；默认值同为 8192。
- 取证：无待实测；方案是由 0005 在用户改值的同时置 `autoMaxTokens=false`。
- 影响：F6「用户显式设置不被覆盖」能否保证。
- 收口人：设置渲染实现者（0005）。

**Q-08 采样参数支持面**
- 状态：`LlmResolvedModelInfo` 是否暴露采样能力未知；未知时按 §6 的保守路径。
- 取证：读 rc.5 的该类型与适配器文档，确认是否存在采样能力字段。
- 影响：`omittedParams` 的触发方式，以及是否多出一次已计费调用。
- 收口人：引擎适配实现者。

**Q-09 上下文变体在仅 user 消息裁剪下的效果**
- 状态：承 PRD §14#3，M1 真实模型冒烟判定。
- 取证：对照开关两态与有无 context 变体的输出质量，由执行人给出通过/不通过。
- 影响：F7 的「使用上游 context 变体」强度；不达标时 P0 只保留非 context 变体。
- 收口人：引擎适配实现者。

**Q-10 真实模型冒烟的执行人与凭据**
- 状态：未定（PRD §14#9）。
- 取证：需提供可用 provider、模型与额度；冒烟结论记 issue 评论。
- 影响：AC-0002-30 与发布清单能否勾选。
- 收口人：项目维护者。

## 8. 变更记录

| 日期 | 版本 | 变更 |
| --- | --- | --- |
| 2026-12-03 | v1 | 首次落盘：八节、31 条 AC、10 项未决与收口人 |
| 2026-12-03 | v2 | 实现期记录：①上游 17 个 id 里 13 个其实是消息数组（规格 §2.3 只把 context 变体写成数组），装配分支按实际形态实现；②渲染用自写的最小 Mustache 子集（`src/host/engine/render.ts`），不引入上游的 `mustache` 运行时依赖；③流式归一化由 `StreamingNormalizer` 承担，开头缓冲到换行、结尾留 4 字符判闭合围栏，满足 AC-21 不攒包；④模板语言由 0005 派生，`createEngine` 接受 `readTemplateLanguage()`，缺省 `zh` |
| 2026-12-03 | v3 | 接线期取证：rc.5 的 `MessageSourceMap` 只有 `user` / `model` / `tool` / `system-prompt` 四种 kind，插件侧能合法产出的只有 `{kind:'user'}`；`role:'system'` 的消息必须来自 system-prompt 插件。因此引擎产出的 `role:'system'` 消息在宿主接线时映射为 `GenerateOptions.system` 字符串（多条以空行拼接），`role:'user'` 走 `createUserMessage({source:{kind:'user'}})`；引擎本身不 import 宿主类型，映射留在 `src/host/index.ts`。 |
| 2026-12-03 | v4 | 接线期取证（`ctx.llm` 实为 `LlmRuntime`）：提供 `listProviders` / `listModels(provider)` / `resolveModelInfo(provider,model,signal?)` / `stream(options)`，**没有** `defaultRoute()`、同步的文本能力与 `contextWindow` 查询；宿主默认模型在 `ctx.agentDefaultModel.currentSelection()`，会话模型在 `ctx.agents.get(sessionId)?.model.current()`；`inputModalities` 缺失表示未知、按可试处理，显式不含 `text` 才算非文本；`resolveModelInfo` 是异步的，宿主适配层必须先预取并缓存元数据，`ModelCatalog` 才能同步回答能力问题。另记两处契约缺口（未改契约）：空候选没有独立的 `DegradedReason`，暂复用 `settings-model-unavailable`；`RouteSource` 无 `session`，会话级中间路由不接入。 |
| 2026-12-03 | v5 | 接线期接口细化（实现见 `src/host/index.ts`）：`sessionId` 必须随请求进入 `optimizeStream`，因为会话模型与上下文都按当前会话解析 —— `EngineHost.sessionModel` 改为 `(sessionId) => SessionModel | null`，`EngineDeps.readSession` 改为 `(sessionId) => DeriveMessagesSession | undefined`，`OptimizeRequest` 增加可选 `sessionId`；`EngineDeps.readTemplateLanguage` 仍留待 0005 接线，P0 缺省 `zh`。 |
