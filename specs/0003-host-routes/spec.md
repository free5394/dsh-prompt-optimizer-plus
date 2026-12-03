# 规格 0003：宿主路由层——注册、栅栏与流式写出

- 规格切片：`specs/0003-host-routes/`
- 状态：已定稿，待实现（M1）
- 关联：PRD §3.4、§6.2、§6.5、§8.1、§8.2、§10、§11.2；ADR-0002；规格 0001 §3.4 与 §7
- 边界：本切片只管传输与栅栏；模板装配与模型调用属 0002，界面与文案属 0004

## 1. 目标与用户可见结果

本切片把「一次优化请求」在宿主侧变成一条可观察、可拒绝、可中断的 HTTP 流。用户能观察到的：

1. 点 ✨ 后不攒包：流一建立就先给出首帧，正文逐段上屏（快慢取决于所配模型）。
2. 取消立刻生效：已收内容丢弃，不再有新内容，也不留「看起来成功」的尾巴。
3. 只有本机同源页面能打进来：跨源页面、非回环地址、无会话凭据一律被拒，草稿不出本机。
4. 请求过大、并发超额当场得到 413 / 429，不排队、不消耗模型调用。
5. 模板下拉拿到的是元数据，模板正文不下发浏览器。
6. 任何失败都有明确终止：要么 `done`，要么 `error`，不存在截断的成功。

它解决的问题：草稿是用户尚未发出的内容，路由层是它离开浏览器前的最后一道闸。闸的判定条件
若不能写成可执行命令或可判定人工项，隐私承诺就只是文案。

### 覆盖范围（PRD §3.1 的 F 编号）

- **直接覆盖**：F9 的宿主侧半段——失败路径到 `ERROR_CODES` 码的映射与终止事件（`error` 收尾，
  不给截断的 `done`）；「草稿不变」在客户端（0004），zh/en 文案落点见 §7。
- **部分覆盖**：F3——只做 `GET /templates` 的元数据出口与「正文不下发」；模板正文、装配与
  `templateId` 回退属 0002。F6——只做其传输面：拒绝客户端指定 `provider` / `model`（越权
  `E_PROVIDER_OVERRIDE`），以及 `meta.route` 与 `usage` 的原样传输；模型选择、`ctx.llm.stream`
  调用、回退与降级标注属 0002。F7——只做 `includeContext` 的请求侧校验，上下文收集、裁剪与
  外发确认属 0002。
- **不覆盖**：F1 / F4 / F5（客户端交互，0004）、F8（设置渲染，0005）、F10（i18n 文案，0005）。

## 2. 范围（含不做）

做：

- 三条路由的注册与形状：`optimize` / `cancel` / `templates`，方法与路径以
  `contracts/routes.ts` 的 `ROUTES` 为准。
- 两层信任栅栏：connection 信任（主）+ 结构型 loopback 兜底（始终执行）。
- 请求体 256 KB 上限（未解析即拒）、草稿 20k 码点的服务端兜底校验。
- 进程级并发额度 2，超限 429 不排队。
- NDJSON 流式写出与 flush 纪律、错误响应形状、取消语义（含断连回收）。
- 路由层日志口径：请求 id / 路由 / 状态 / 耗时 / 错误码，不含正文。

不做：

- `GET /prompt-optimizer-plus/models` 不实现：规格 0001 §3.4 只固化三条路由；去留见本规格 §7。
- 模板装配、模板回落、模型路由与 `ctx.llm.stream` 调用纪律：规格 0002。
- 结果坞、按钮、错误文案、`usage` 缺失如何显示：规格 0004。
- 自建鉴权或会话体系：复用宿主 `connection`，不自签 token（PRD §6.5）。
- TLS、反向代理、CORS 预配置：由宿主 webServer 与同源策略承担；本切片只**不**加跨源放行头。
- P1 多模型对比的专用并发额度（PRD §3.4「对比专用上限 3」）：P1 另立规格。
- 请求窗口限流、按 IP 计数、自动重试：超限即拒；重试属 0002 的 fallback 边界。

## 3. 契约（只写形状，不写实现）

### 3.1 注册与落点

- 源码落点：`src/host/routes.ts`（注册、三路由形状、上限与额度）、
  `src/host/trust.ts`（两层栅栏）。
- 测试落点：`tests/host/routes.spec.ts`、`tests/host/trust.spec.ts`。
- 注册时机：`apply` 内懒读 HTTP 载体，候选名依次 `webServer` → `httpServer`（ADR-0002）；
  两者皆缺席则不注册、不抛错、`logger.warn` 一次，插件的其余能力照常。
- 路径一律取 `ROUTES`，不另行硬编码；方法见下表。

路由表以 `contracts/routes.ts` 的 `ROUTE_META` 为准（方法、路径、请求与响应类型），本规格不复制；`docs/dev/contracts.md` §3 是同一份的渲染结果。

- 媒体类型：optimize 与全部错误响应为 `application/x-ndjson; charset=utf-8`；
  templates 为 `application/json; charset=utf-8`；204 无响应体、无 `Content-Type`。
- 响应头：一律 `Cache-Control: no-store`；不设 `Access-Control-Allow-Origin` 等放行头。

### 3.2 optimize 的流形状

- 编排侧调用面由 0002 定义：入参 `OptimizeRequest` + `AbortSignal`，出参
  `AsyncIterable<ServerEvent>`（`contracts/ndjson-events.ts`）。本规格只消费它，逐事件写行。
- 序列：`ReadyEvent`（首帧）→ `MetaEvent` → `DeltaEvent` 0..N → `DoneEvent` 或 `ErrorEvent`，
  终止事件恰一个。
- 每行一个 JSON 对象，UTF-8，`\n` 结尾；不空行、不合并、不美化；`type` 是唯一判别字段。
- 首帧写出时固定 HTTP 200，之后不再改状态码（见 3.3）。
- `UsageInfo` 缺失即 provider 未报告：`DoneEvent` 省略 `usage`，禁止补 0（PRD §8.1）。
- 事件类型集合等于 `ServerEventType`；增删事件类型属契约变更，不在本规格范围。

### 3.3 错误响应

按「首帧是否已写出」分支，只有这两条规则：

1. 首帧前：HTTP 状态取 `ERROR_CODES[code].status`；响应体仍是单行 NDJSON，只含一个
   `ErrorEvent`；不返回 JSON 对象、不带堆栈与内部路径。
2. 首帧后：HTTP 200 不变，失败一律以 `ErrorEvent` 收尾，禁止用截断的 `DoneEvent` 伪装成功。

首帧前的判定与映射（码与状态一律取 `ERROR_CODES`）：

| 情形 | code | 状态 |
| --- | --- | --- |
| 栅栏拒绝：缺会话凭据 / 来源不符 | `E_TRUST_REJECTED` | 401 / 403 |
| 请求体 > 262144 字节 | `E_BODY_TOO_LARGE` | 413 |
| 体不可解析、非对象、`draft` 非字符串 | `E_BAD_REQUEST` | 400 |
| `draft` 为空串 | `E_DRAFT_EMPTY` | 400 |
| `draft` 超 20000 码点 | `E_DRAFT_TOO_LONG` | 413 |
| 体含 `provider` 或 `model` 键 | `E_PROVIDER_OVERRIDE` | 403 |
| 进程级在飞超限 | `E_CONCURRENCY` | 429 |
| 无可用模型路由（0002 判定） | `E_NO_ROUTE` | 503 |

以上全部发生在进入编排前，不消耗模型调用。`E_NO_ROUTE` 属 HTTP 层结论（503 响应体），不进入 NDJSON 流、也不写 `ready` 帧。

### 3.4 栅栏判定

两层，顺序固定，两层都过才算通过：

1. **连接信任（主）**：`connection` 可用时调 `requestRejection`。拒绝即
   `E_TRUST_REJECTED`：缺凭据 401、来源不符 403。放行则**不再自判** `Origin` / `Sec-Fetch`
   （桌面壳桥接 fetch 无这些头，PRD §6.5）。
2. **结构兜底（始终执行，即使第 1 层放行）**：对端 socket 必须是回环
   （`127.0.0.0/8` 或 `::1`），否则 403。`connection` 缺席时再自判：`Origin` 与请求 `Host`
   同源；缺 `Origin` 则要求会话 Cookie；同源与 Cookie 都不满足 → 401。

- `templates` 与 `cancel` 同过两层，不因只读或轻量放宽。
- 判定结果写明「哪一层、哪一条」进 debug 日志，不静默。

### 3.5 上限与额度

| 常量 | 值 | 语义 |
| --- | --- | --- |
| `BODY_LIMIT_BYTES` | 262144 | 原始字节；`Content-Length` 与逐 chunk 累计双检，超限即断，不解析 |
| `MAX_IN_FLIGHT` | 2 | 进程级 optimize 在飞数；第 3 个直接 429，无队列、无等待 |
| `DRAFT_MAX_CHARS` | 20000 | 按 Unicode 码点计（`[...draft].length`），不是 UTF-8 字节 |

- 额度单位是「一次 optimize 请求」，不是模型调用次数；templates 与 cancel 不占额度。
- 释放时机：`done` / `error` / 客户端断连 / 写失败，任一发生即释放；异常路径同样释放。

### 3.6 取消语义

两条路径，结果不同，都必须实现：

1. `POST cancel`（`CancelRequest.sessionId` 可选）：命中在飞流 → 该流写
   `ErrorEvent{code:"E_CANCELLED"}` 后关流；未命中 → 同样 204（不暴露是否存在）。幂等。
   与 `done` 竞争时以先落者为终态，不补发第二个终止事件。
2. 客户端 `AbortController` 断连：服务端中止上游、释放额度，不再写任何事件（连接已不可写）。
   它不产生 `E_CANCELLED`，客户端本地按取消处理（0004）。

### 3.7 日志形状

路由层每请求一条：`requestId`、`route`、`status`、`elapsedMs`、`code?`；
不含 `draft`、结果正文、`Origin` 全文、Cookie。`debugLog` 开启只加正文长度与模板 id（0002 负责）。

## 4. 验收标准

| ID | 验收标准 | 验证方式（命令/人工项） | 证据落点 |
| --- | --- | --- | --- |
| AC-0003-01 | 三条路由的方法与路径与 `ROUTES` 一致 | `pnpm vitest run tests/host -t 路由表` | 测试文件 |
| AC-0003-02 | 无 HTTP 载体时不注册、不抛错 | `pnpm vitest run tests/host -t 缺席` | 测试文件 |
| AC-0003-03 | 仅 `httpServer` 时路由照常注册 | `pnpm vitest run tests/host -t 双名` | 测试文件 |
| AC-0003-04 | 成功流序列为 ready→meta→delta*→done，每行可解析 | `pnpm vitest run tests/host -t 序列` | 测试文件 |
| AC-0003-05 | `done` 缺 usage 时省略字段，不出现 0 | `pnpm vitest run tests/host -t usage` | 测试文件 |
| AC-0003-06 | 中途失败发 `error` 且无 `done`，HTTP 仍 200 | `pnpm vitest run tests/host -t 中途` | 测试文件 |
| AC-0003-07 | 首帧前拒绝的体为单行 `error`，状态取自码表 | `pnpm vitest run tests/host -t 状态码` | 测试文件 |
| AC-0003-08 | 非回环对端 403，且 llm 调用计数为 0 | `pnpm vitest run tests/host -t 回环` | 测试文件 |
| AC-0003-09 | connection 缺席：跨源 Origin 403，同源放行 | `pnpm vitest run tests/host -t 同源` | 测试文件 |
| AC-0003-10 | 缺会话凭据且宿主拒绝 → 401 | `pnpm vitest run tests/host -t 凭据` | 测试文件 |
| AC-0003-11 | 体 > 262144 字节 → 413，未解析、未调用 llm | `pnpm vitest run tests/host -t 体积` | 测试文件 |
| AC-0003-12 | 第 3 个在飞请求 429 不排队；释放后可再进 2 个 | `pnpm vitest run tests/host -t 并发` | 测试文件 |
| AC-0003-13 | 体含 `provider` 或 `model` 键 → 403，不调用 llm | `pnpm vitest run tests/host -t 越权` | 测试文件 |
| AC-0003-14 | `draft` 空 → 400；超 20000 码点 → 413；不调 llm | `pnpm vitest run tests/host -t 草稿` | 测试文件 |
| AC-0003-15 | cancel 命中 → 流以 `E_CANCELLED` 收尾；未命中 204 | `pnpm vitest run tests/host -t 取消` | 测试文件 |
| AC-0003-16 | 断连释放额度、不再写事件、无未处理异常 | `pnpm vitest run tests/host -t 断连` | 测试文件 |
| AC-0003-17 | templates 返回元数据数组、无正文字段、过同一栅栏 | `pnpm vitest run tests/host -t 模板` | 测试文件 |
| AC-0003-18 | 日志不含草稿正文与结果正文 | `pnpm vitest run tests/host -t 日志` | 测试文件 |
| AC-0003-19 | 路由解析失败走 HTTP 503 + `error` 体、不写 `ready`；成功后 `ready` 先于模型首 token | `pnpm vitest run tests/host -t 首帧` | 测试文件 |
| AC-0003-20 | 临时 profile 上人工复现 401/403/413/200 | 人工项：dev-setup §5 加 curl，见下 | `compat-matrix.md` |

命令准备（AC-0003-20 用；`$TOKEN` 取自 dev-setup §5 启动日志打印的 URL）：

```bash
export DSH_HOME=$PWD/.scratch/dsh-home
dsh --profile po-smoke --port 3099 --host 127.0.0.1     # 保持前台运行
# 取会话 Cookie：必须存盘，后面每个请求都带
curl -si -c .scratch/cookies.txt "http://127.0.0.1:3099/?token=$TOKEN" -o /dev/null -D -
C="curl -s -b .scratch/cookies.txt"
$C -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3099/prompt-optimizer-plus/optimize \
  -H 'content-type: application/json' -d '{"draft":"你好","draftRev":1}'   # 期望 200 + NDJSON
$C -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3099/prompt-optimizer-plus/optimize \
  -H 'content-type: application/json' -d '{"draft":"你好","draftRev":1,"provider":"x"}'   # 期望 403
$C -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3099/prompt-optimizer-plus/optimize \
  -H 'content-type: application/json' --data-binary @.scratch/big.json   # 期望 413
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3099/prompt-optimizer-plus/optimize \
  -H 'content-type: application/json' -d '{"draft":"你好","draftRev":1}'   # 不带 Cookie，期望 401/403
# 300 KB 请求体
python3 -c 'import json;print(json.dumps({"draft":"a"*300000,"draftRev":1}))' \
  > .scratch/big.json
```

判定条件（逐条）：带 Cookie 的 `GET /prompt-optimizer-plus/templates` 为 200 且体是数组；
不带 Cookie 的同一请求为 401 且体为单行 `{"type":"error","code":"E_TRUST_REJECTED",...}`；
带 Cookie 但伪造 `Origin: http://evil.example` 的 POST optimize 为 403；
`--data-binary @.scratch/big.json` 为 413 且 `E_BODY_TOO_LARGE`；
以 `--host 0.0.0.0` 重启后用本机非回环地址（`hostname -I` 首项）请求为 403。
以上任一不符即不通过；结论按 §11.1 第 3 条记入 `docs/dev/compat-matrix.md`，不写「通过」以外的猜测词。

## 5. 依赖与前置

- **PRD §3.4**：256 KB、并发 ≤2 超限 429 不排队、信任栅栏 + loopback、浏览器零凭据 ——
  本切片 §3.3–§3.5 的数值与拒绝语义直接由它约束。
- **PRD §6.2**：硬依赖只 `llm`，HTTP 载体软读并双名等待 —— 约束 §3.1 的注册时机与缺席行为。
- **PRD §6.5**：栅栏先问 `connection.requestRejection`，宿主放行后不重复判浏览器形头部 ——
  约束 §3.4 的层次与顺序。
- **PRD §8.1 / §8.2 / §10**：线协议形状、取消与错误的状态迁移、码表 —— 约束 §3.2、§3.3、§3.6。
- **规格 0001 §3.4**：只固化三条路由，`contracts/routes.ts` 是唯一路径源；其 §7 已声明 `/models`
  的去留归本规格。
- **ADR-0002**：软依赖懒读、每请求现取、缺席降级一次告警，不把 `webServer` 写进 `inject`。
- **`contracts/`**：`ROUTES`、`OptimizeRequest`、`CancelRequest`、`TemplatesResponse`、
  `ServerEvent`、`ERROR_CODES` —— 形状只引用，不重定义。
- **`docs/dev/dev-setup.md` §5**：AC-0003-20 的执行环境与隔离口径（只动 `.scratch/`）。
- 前置状态：0001 已实现（三条路由已固化）；`webServer` / `connection` 的服务面在 rc.5 有冒烟记录；
  0002 提供 `OptimizeRequest + AbortSignal → AsyncIterable<ServerEvent>` 的调用面。
  任一未满足，本切片不得开工。

## 6. 风险与降级

- **HTTP 载体名第三次漂移**（服务名已从 `httpServer` 改为 `webServer`）：路由整体缺席。
  降级：候选名列表进 `compat-matrix` 并逐版实测，新增候选名只改 `routes.ts` 的取服务处；
  路由缺席不影响按钮与设置页，`logger.warn` 一次指明原因。
- **桌面壳或反代路径不带 `Origin`，且 `connection` 缺席**：可能误拒正常请求。
  降级：保持 fail closed（拒绝优先），debug 日志写明判定层与条目；不放宽 loopback 与 Cookie 条件。
- **并发计数泄漏**（异常路径未释放）：后续请求长期 429。降级：计数在 `finally` 与 socket close
  双路径释放，测试覆盖断连与写失败；线上可重启进程恢复。
- **chunked 传输绕过体积上限**：内存被放大。降级：逐 chunk 累计，超过 262144 字节立刻断流，
  不等读完、不解析。
- **流已开始才失败**（模型中途断、超时）：状态码已无法更改。降级：`error` 事件收尾，HTTP 层不重试，
  客户端按失败渲染（0004）。
- **取消与 `done` 竞争**：可能写出两个终止事件。降级：终态先落者胜，另一个丢弃并记 debug。
- **把 body 全读进内存再判长度**：峰值内存随请求线性涨。降级：先看 `Content-Length`，再流式计数，
  超限即断。

## 7. 未决问题（含收口人）

| 问题 | 收口人 | 取证手段与影响 |
| --- | --- | --- |
| `GET /models` 是否实现、形状如何 | 宿主路由实现者 | PRD 已声明 M0/M1 不实现；影响图像模型时的面板选择面 |
| §8.1 optimize 序列行未含 `ready`，同节哨兵条已含 | PRD 维护者（D10/D11） | 本规格按哨兵条发首帧，序列行需补 |

两项都不阻塞本切片开工：不确定性都在「码值语义」与「文档口径」，判定条件与拒绝行为已可执行。
取证完成后回写对应文档与 `compat-matrix`，不改本切片验收标准。

## 8. 变更记录

- 2026-12-03 · v0.1 · 补 §1 覆盖范围（F 编号）；按 16 条码表改用 `E_BAD_REQUEST` 与
  `E_PROVIDER_OVERRIDE`；§7 按 PRD §8.1 现状收敛为四项
- 2026-12-03 · v0 · 首次落盘：三路由注册与形状、两层栅栏、256 KB 上限、并发 2、NDJSON 与取消语义、
  20 条验收标准 · 依据 PRD §3.4 / §6 / §8 / §10 与规格 0001 §3.4
- 2026-12-03 · v1 · 实现期记录：①`E_NO_ROUTE` 由引擎首事件判定（`planRoute` 在引擎内，
  路由层只认首个事件），因此 503 响应体不含 `ready`；②`CancelRequest.sessionId` 缺省表示
  「取消全部在飞请求」，命中与否都回 204；③请求体上限用 `Content-Length` 与逐块累计双检，
  任一超限即断且不解析；④`registerRoutes` 在无 `webServer`/`httpServer` 时只 warn 一次并跳过注册
