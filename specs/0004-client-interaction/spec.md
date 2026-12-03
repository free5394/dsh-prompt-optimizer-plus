# 规格 0004：浏览器侧交互——按钮守卫、流式结果坞与撤回

- 规格切片：`specs/0004-client-interaction/`
- 状态：已定稿，待实现（M1）
- 关联：PRD §3.1 F1/F4/F5/F9、§3.4、§8.2、§10、§11.2；规格 0001 §3.4、0003 §3.2/§3.6；
  `contracts/` 四模块；DSH 0.2.2-rc.5 槽位契约
- 边界：只管界面与状态机；宿主路由与栅栏属 0003，模板装配与模型调用属 0002，设置页属 0005

## 1. 目标与用户可见结果

本切片把「一次优化」在浏览器侧变成用户能看、能停、能撤回的动作。可观察结果有五条：

1. composer 右侧出现一个 ✨ 按钮：草稿可用时点得动，不能用时按钮给出具体原因而不是发请求。
2. 点下去后结果在输入框上方逐段出现，显示模型名、耗时与 token 用量；没拿到就写「未提供」。
3. 中途可以取消：已收到的内容立刻消失，草稿一个字不动。
4. 结果进预览态后，用户可以替换、复制、丢弃或重新生成；替换只写回草稿、不发送。
5. 替换会把原草稿收进撤回栈，一键撤回；刷新页面 10 分钟内仍撤得回。

判据是一句话：**任何一条失败路径上，草稿都与点击前逐字相同，并且用户看得见失败原因**。
做不到，就说明本切片没做完。

## 2. 范围（含不做）

做：

- **C1** 两个槽位注册：`conversation.input.right`（按钮）、`conversation.input.dock`（结果坞与撤回条）。
- **C2** 守卫视六种拒绝：草稿空、超 20000 码点、仅附件、命令 chip、已有在飞请求、宿主路由未就绪；
  每种给独立文案，且都不发请求。
- **C3** 五态状态机：idle / streaming / preview / applied / error，迁移以 PRD §8.2 为准。
- **C4** 流式结果坞：`ready` 帧即切 streaming，`delta` 逐段追加；显示模型名、耗时、token 用量。
- **C5** 预览态四个动作：替换、复制、丢弃、重新生成。
- **C6** 替换的 `draftRev` 冲突处理：已变则二次确认，确认前不写回草稿。
- **C7** 撤回栈：N=10、单条 ≤20000 码点、`sessionStorage`、10 分钟 TTL、按会话分键。
- **C8** 文案表：`ErrorCode` 16 条全覆盖，zh/en 双套，缺键回退 en。
- **C9** 客户端 bundle 体积守住 60 KiB 预算，验收口径见 §4。

不做（边界与归属）：

- 宿主路由、栅栏、并发额度、`cancel` 的命中语义：属 0003；本切片只按 HTTP 与 NDJSON 消费。
- 模板装配、模型路由、上下文裁剪、输出归一化：属 0002；本切片只渲染 `meta` 与提示。
- 设置页字段渲染与校验：属 0005；本切片只读设置快照用于 `includeContext` 缺省值。
- `/po` 斜杠命令（P1，PRD §3.2 F13）：守卫已把「命令 chip」判为拒绝，不再开第二入口。
- 快捷键（P1，F15）：`shortcutEnabled` 在 P0 不渲染。
- 多模型对比（P1，F12）、迭代版本链（P1，F11）、可选持久化历史（P1，F14）。
- 草稿自身的持久化：属宿主既有机制（PRD §3.4 零落盘口径）。
- 「未携带会话上下文」提示：`MetaEvent` 没有对应字段，先记 §7-3，不臆测。

## 3. 契约（只写形状，不写实现）

### 3.1 槽位与注册

- 槽名固定两个：`conversation.input.right`（按钮）、`conversation.input.dock`（结果坞与撤回条）。
  两者在 rc.5 都是 `kind: 'list'`、`scope: 'session'`，可与同类插件并存。
- 注册形状（与宿主自带 `TodoPanel` 同形）：

  ```ts
  ctx.slots.inject('conversation.input.right', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.right',
        id: 'prompt-optimizer-plus.button',
        order: 10,
        locale: NS,
      },
      OptimizeButton,
    ))
  ```

  结果坞同形，`id` 为 `prompt-optimizer-plus.dock`，`order` 为 10；`NS` 是本插件 locale 命名空间。
- 组件只吃宿主 `SessionStandardProps` 提供的 `useInput` 与 `inputActions`，不声明自定义 slot props
  （dock 槽的 owner 是 `InputZone`，不向占位者传参）。
- 槽内不产生 `position: fixed` 浮层：槽位契约要求浮层 portal 到 `document.body`；本切片用文档流布局。
- 不因同类插件已注册而改 `id`、抬 `order` 或退让；按钮并列是可接受结果（PRD §13 风险行）。

### 3.2 相位与守卫形状

```ts
type Phase = 'idle' | 'streaming' | 'preview' | 'applied' | 'error'

type GuardReason =
  | 'empty' | 'too-long' | 'attachment-only'
  | 'command-chip' | 'in-flight' | 'unavailable'

interface GuardInput {
  draft: string
  draftRev: number
  attachmentCount: number
  hasCommandChip: boolean
  inFlight: boolean
  routeReady: boolean
}

type GuardVerdict = { ok: true } | { ok: false; reason: GuardReason }
```

- 长度一律按 Unicode 码点计（`[...draft].length`），与 0003 §3.5 的 `DRAFT_MAX_CHARS` 同口径，
  阈值 20000；不用 JS `length`（UTF-16 码元）判。
- `hasCommandChip` 的判定面只有 `InputState.occurrences`：命令 chip 只能开在草稿首位，故取
  `offset === 0` 的条目；不读编辑器内部结构，也不按首字符是否 `/` 猜。
- `routeReady` 由 `apply` 时一次 `GET ROUTES.templates` 探活决定，非 2xx 或网络失败即 false。
  来源是 PRD §10「插件加载失败」的软依赖缺席与 0003 §3.1「载体缺席不注册」；PRD 守卫清单没有
  这一行，故记 §7-1。

### 3.3 运行态快照

```ts
interface RunSnapshot {
  seq: number
  sessionId: string
  phase: Phase
  draftAtStart: string
  draftRevAtStart: number
  includeContext: boolean
  text: string
  meta?: MetaEvent
  done?: DoneEvent
  error?: ErrorEvent
  notice?: NoticeCode
  abort?: AbortController
}
```

- `MetaEvent` / `DeltaEvent` / `DoneEvent` / `ErrorEvent` / `UsageInfo` 取自
  `contracts/ndjson-events.ts`，本切片不重定义、不加字段。
- `text` 是已收 `delta` 的拼接结果，预览态渲染与替换写回都用它。
- 迟到事件按 `seq` 丢弃：只有当前 `seq` 的流能改 `phase`，旧流的事件一律不渲染。
- 每个 sessionId 一份快照；会话切换不串台。

### 3.4 撤回栈条目与存储

```ts
interface UndoEntry {
  seq: number
  sessionId: string
  draft: string
  draftRev: number
  replacedAt: number
  /** 替换写回后的结果正文；与 appliedRev 一起持久化，刷新后据此判断能否直接撤回。 */
  appliedText?: string
  /** 替换写回落地后观察到的草稿 revision；旧数据可缺省。 */
  appliedRev?: number
}
```

- 键：`dsh-prompt-optimizer.undo.v1:<sessionId>`；值：`{ version: 1, entries: UndoEntry[] }`，LIFO。
- 上限 N=10；单条 `draft` ≤ 20000 码点；TTL 600000 ms，按 `replacedAt` 判，过期条目读时剔除。
- 只用 `sessionStorage`；不写 `localStorage`、`IndexedDB`、Cookie 或宿主存储（零落盘）。
- 读失败、坏 JSON、`version` 不符：删键重来并记一次 debug，不抛错、不阻塞界面。

### 3.5 请求与取消边界

- 请求体只允许四键：`draft`、`draftRev`、`includeContext`、`sessionId`（`OptimizeRequest` 的子集）。
  `provider` / `model` 一律不出现：0003 §3.3 规定带这两个键即 403，等于自毁。
- 响应按 `\n` 切行，空行丢弃；单行 `JSON.parse` 失败即本地失败（不映射进码表，见 §3.6）。
- 取消：本地 `AbortController.abort()` 为主；`POST ROUTES.cancel { sessionId }` 可选、幂等、不等回执。
  收到 `E_CANCELLED` 与本地取消按同一处理，都进 error 态。
- 客户端不设自有超时阈值：超时以宿主 `E_TIMEOUT` 为准，避免两套计时互相打架。
- 同一会话同时只允许一个在飞 `seq`；并发额度是宿主的（0003 §3.5），本切片只保证不在自己这侧排队。

### 3.6 文案表形状

```ts
interface ClientText {
  guard: Record<GuardReason, string>
  error: Record<ErrorCode, string>
  notice: Record<NoticeCode, string>
  ui: Record<UiKey, string>
}
```

- `ErrorCode` 来自 `contracts/error-codes.ts`（16 条），界面层按 code 查表；契约层不存文案。
- `NoticeCode` 至少含：`draft-changed`、`stream-broken`、`copy-failed`、`storage-unavailable`、
  `template-fallback`、`route-degraded`、`retried-from-snapshot`、`undo-restored`。
- `UiKey` 至少含：`button`、`cancel`、`replace`、`copy`、`discard`、`regenerate`、`undo`、
  `usageMissing`、`inFlightTip`、`confirmReplace`、`confirmUndo`。
- 文案落 `locale/zh.json` 与 `locale/en.json`；缺键回退 en 并记 debug，不把键名显示给用户。
  - M1 修正（2026-12-03，rc.5 取证）：宿主只读 `locale/*.json` 的 `meta` 段，`text` 段不读
    （`dsh-app-boot/src/package-meta.ts` 的 `readPluginMeta`）；运行时字典因此落在
    `src/client/locales.ts`，由 `ctx.locale.register(NS, { zh, en })` 注册，`locale/*.json`
    只保留 `meta.title` / `meta.description`。见 §8。

### 3.7 用量与元信息视图形状

```ts
type UsageCell = number | null

interface RunHeaderView {
  modelLabel: string
  elapsedMs: number
  promptTokens: UsageCell
  completionTokens: UsageCell
}
```

- `UsageCell` 为 `null` 即「未报告」，渲染文案键 `ui.usageMissing`（中文「未提供」）。
- 为 `number` 时渲染数字；`0` 只可能来自 provider 真的报了 0，绝不补。
- 不求和展示：`promptTokens + completionTokens` 不作为总量呈现（两者可能只到一个）。

### 3.8 交付形态与包体口径

- 客户端产物仍是 `dist/client/client.js`：CJS + `window.__ModuleLoader__.load({ id, factory })` 外壳，
  由 `tsdown.config.ts` 的 banner/footer 生成；本切片不改打包形态，`tests/client/module-loader.spec.ts`
  继续绿。
- 体积口径（M1 收口 §7-6）：`pnpm build` 后 `pnpm check:size` 读 `dist/client/client.js`，
  按 `增量 = gzip9(current) − 基线` 判定，`增量 >= 60 × 1024`（61440）即判红；阈值不变、不加豁免。
- 基线是「同 profile 未启用本插件」时的模块外壳（banner + footer，空 entry 构建）的 `gzip -9`
  字节数，记在 `scripts/client-size-baseline.json`，用 `node scripts/check-client-size.mjs
  --measure-baseline [--write]` 复算；基线缺失或损坏即失败，不静默通过。口径与复算见
  `docs/dev/client-size.md`。

## 4. 验收标准

单测命令一律写成 `pnpm test -t <关键词>`（`pnpm test` 即 `vitest run`，关键词走 `-t` 名称过滤）；
证据列是别名，映射见下表。人工项写 `人工项`，判定条件与落点见本节末。

| ID | 验收标准 | 验证方式（命令/人工项） | 证据落点 |
| --- | --- | --- | --- |
| AC-0004-01 | 两个槽位各注册一次，`id` 唯一、`order` 为 10 | `pnpm test -t 槽位` | slots |
| AC-0004-02 | 组件只声明 `useInput` 与 `inputActions` 两个 prop | `pnpm test -t 槽位` | slots |
| AC-0004-03 | 不改打包外壳，ModuleLoader 交付用例仍绿 | `pnpm test -t 客户端插件对象` | loader |
| AC-0004-04 | trim 后空且无附件 → 拒绝，理由 `empty` | `pnpm test -t 守卫` | guard |
| AC-0004-05 | trim 后空但带附件 → 拒绝，理由 `attachment-only` | `pnpm test -t 守卫` | guard |
| AC-0004-06 | 20000 码点放行、20001 拒绝，理由是 `too-long` | `pnpm test -t 守卫` | guard |
| AC-0004-07 | 全 emoji 文本按码点判：30000 码点被拒 | `pnpm test -t 守卫` | guard |
| AC-0004-08 | 首位 `occurrence` 是 chip → 拒绝，理由 `command-chip` | `pnpm test -t 守卫` | guard |
| AC-0004-09 | 同会话已在飞 → 拒绝，理由 `in-flight` | `pnpm test -t 守卫` | guard |
| AC-0004-10 | 模板探活非 2xx → 拒绝，理由 `unavailable` | `pnpm test -t 守卫` | guard |
| AC-0004-11 | 六种拒绝都不发 optimize 请求（fetch 计数 0） | `pnpm test -t 守卫` | guard |
| AC-0004-12 | 六种拒绝文案两两不同，zh/en 两套都非空 | `pnpm test -t 守卫` | guard |
| AC-0004-13 | 收到 `ready` 即进 streaming，不等首个 `delta` | `pnpm test -t 状态机` | state |
| AC-0004-14 | `delta` 按到达顺序拼接，不换序、不丢段 | `pnpm test -t 流式` | dock |
| AC-0004-15 | streaming 中发送键禁用，tooltip 为「优化进行中」 | `pnpm test -t 在飞` | dock |
| AC-0004-16 | streaming 中 `submit()` 调用次数为 0 | `pnpm test -t 在飞` | dock |
| AC-0004-17 | 取消后 `text` 清空、结果坞无残留、草稿不变 | `pnpm test -t 取消` | state |
| AC-0004-18 | 取消后进 error 态，错误码为 `E_CANCELLED` | `pnpm test -t 取消` | state |
| AC-0004-19 | 取消后迟到的 `delta` 不渲染、不改相位 | `pnpm test -t 取消` | state |
| AC-0004-20 | `done` 且正文非空 → preview，正文与 `done` 一致 | `pnpm test -t 状态机` | state |
| AC-0004-21 | `done` 空正文或纯空白 → error + `E_EMPTY_OUTPUT` | `pnpm test -t 空产出` | state |
| AC-0004-22 | 收到 `error` 事件 → error 态，码与文案对得上表 | `pnpm test -t 错误` | state |
| AC-0004-23 | usage 缺字段渲染「未提供」，该格不出现 0 | `pnpm test -t 用量` | dock |
| AC-0004-24 | 只报一半字段时，另一半仍渲染「未提供」 | `pnpm test -t 用量` | dock |
| AC-0004-25 | provider 真报 0 时渲染 0，不改写成「未提供」 | `pnpm test -t 用量` | dock |
| AC-0004-26 | 头部显示模型名与 `elapsedMs`（单位 ms） | `pnpm test -t 用量` | dock |
| AC-0004-27 | `templateFallback` 提示称「模板回落」，不称降级 | `pnpm test -t 模板回落` | dock |
| AC-0004-28 | `route.degraded` 提示「已改用 X」，与上一条文案不同 | `pnpm test -t 降级` | dock |
| AC-0004-29 | `draftRev` 未变：`setDraft` 恰一次、内容为结果正文 | `pnpm test -t 替换` | replace |
| AC-0004-30 | 替换成功后原草稿入栈，相位为 applied | `pnpm test -t 替换` | replace |
| AC-0004-31 | `draftRev` 已变：二次确认前 `setDraft` 计数为 0 | `pnpm test -t 冲突` | replace |
| AC-0004-32 | 确认后写回并入栈；取消则停留 preview、草稿不变 | `pnpm test -t 冲突` | replace |
| AC-0004-33 | 栈上限 10：第 11 次压栈丢最旧，长度仍为 10 | `pnpm test -t 撤回栈` | undo |
| AC-0004-34 | 单条超 20000 码点不入栈且不抛错，栈长不变 | `pnpm test -t 撤回栈` | undo |
| AC-0004-35 | 撤回还原草稿、出栈一条、相位回 idle | `pnpm test -t 撤回` | undo |
| AC-0004-36 | 撤回前 `draftRev` 不一致 → 二次确认，否则不还原 | `pnpm test -t 撤回冲突` | undo |
| AC-0004-37 | 栈空时不渲染撤回条 | `pnpm test -t 撤回条` | undo |
| AC-0004-38 | 两个 sessionId 的栈互不可见、互不覆盖 | `pnpm test -t 会话隔离` | undo |
| AC-0004-39 | 写入键为 `dsh-prompt-optimizer.undo.v1:<sid>` | `pnpm test -t 持久化` | undo |
| AC-0004-40 | 10 分钟内重载页面：栈内容与顺序一致、可撤回 | `pnpm test -t 持久化` | undo |
| AC-0004-41 | `replacedAt` 超 10 分钟的条目在读取时被剔除 | `pnpm test -t 过期` | undo |
| AC-0004-42 | 坏 JSON 或 `version` 不符：删键、不抛错、界面可用 | `pnpm test -t 过期` | undo |
| AC-0004-43 | 写入抛配额异常：内存栈可用、不弹错、按钮可点 | `pnpm test -t 配额` | undo |
| AC-0004-44 | preview 中草稿被外部修改 → idle + 「草稿已变化」 | `pnpm test -t 外部修改` | state |
| AC-0004-45 | 该路径 `setDraft` 计数为 0，草稿保持对方改后的值 | `pnpm test -t 外部修改` | state |
| AC-0004-46 | applied 后编辑草稿 → idle，栈保留、撤回条仍可见 | `pnpm test -t applied` | state |
| AC-0004-47 | applied 后发送 → idle，栈保留（发送不改栈） | `pnpm test -t applied` | state |
| AC-0004-48 | 复制写入剪贴板，成功与失败都有可判定结果 | `pnpm test -t 复制` | replace |
| AC-0004-49 | 剪贴板被拒绝：提示 `copy-failed`、停留 preview | `pnpm test -t 复制` | replace |
| AC-0004-50 | 丢弃清空结果坞并回 idle，草稿不变（见 §7-4） | `pnpm test -t 丢弃` | state |
| AC-0004-51 | 重新生成回 streaming，旧流被 `abort()`、`seq` 加一 | `pnpm test -t 重新生成` | state |
| AC-0004-52 | error 态重试复用发起时快照，不重读设置 | `pnpm test -t 重试` | state |
| AC-0004-53 | 重试时草稿已变，结果坞注明按发起时的草稿重试 | `pnpm test -t 重试` | state |
| AC-0004-54 | 16 条错误码 + 网络失败 + 解析失败：草稿均不变 | `pnpm test -t 草稿不变` | state |
| AC-0004-55 | 请求体只含四键，不含 `provider` 与 `model` | `pnpm test -t 请求体` | transport |
| AC-0004-56 | 解析失败 → error 态，提示 `stream-broken`、不进码表 | `pnpm test -t 流解析` | transport |
| AC-0004-57 | 文案表覆盖 `ERROR_CODES` 全部 16 键、六种守卫 / 8 条提示 / 11 个界面键，缺一即红 | `pnpm vitest run --project node tests/unit/client-locales.spec.ts` | locale |
| AC-0004-58 | zh 与 en 键集合完全相等；源码引用的键都能查到，界面上不出现裸键名 | `pnpm vitest run --project node tests/unit/client-locales.spec.ts` | locale |
| AC-0004-59 | 只向 `ROUTES.optimize` / `cancel` / `templates` 发请求 | `pnpm test -t 零遥测` | transport |
| AC-0004-60 | 体积：gzip 增量（`current − 基线`）< 60.00 KiB，脚本未判红；基线缺失即失败 | `pnpm build && pnpm check:size` | size |
| AC-0004-61 | 判红条件仍是 `>=` 61440 字节，未改阈值、无豁免开关 | `grep -n BUDGET_BYTES scripts/check-client-size.mjs` | source |
| AC-0004-62 | 全量门禁绿：lint、类型、测试、构建、体积 | `pnpm verify` | log |
| AC-0004-63 | 真机：按钮→优化→替换→撤回，草稿逐字可控 | `人工项` | issue |
| AC-0004-64 | 真机：preview 中改草稿不静默覆盖，停留 idle | `人工项` | issue |
| AC-0004-65 | 真机：替换后 10 分钟内刷新页面仍可撤回 | `人工项` | issue |
| AC-0004-66 | 真机：取消与断网两条路径后草稿逐字不变 | `人工项` | issue |
| AC-0004-67 | 真机：点击到首个 `delta` 上屏毫秒数 ≤ 3000；超出记「超出目标」不算通过 | `人工项` | issue |

证据别名映射：

| 别名 | 文件或落点 |
| --- | --- |
| slots | `tests/client/slots.spec.ts` |
| guard | `tests/client/guard.spec.ts` |
| state | `tests/client/state.spec.ts` |
| dock | `tests/client/dock.spec.ts` |
| replace | `tests/client/replace.spec.ts` |
| undo | `tests/client/undo-stack.spec.ts` |
| transport | `tests/client/transport.spec.ts` |
| locale | `tests/unit/client-locales.spec.ts`（M1：字典在 `src/client/locales.ts`，此处做键集合完备性门） |
| loader | `tests/client/module-loader.spec.ts` |
| size | `pnpm check:size` 输出里的「增量」B 数值（`current − 基线`） |
| source | `scripts/check-client-size.mjs`（`BUDGET_BYTES` 常量与判红行）与 `scripts/client-size-baseline.json` |
| log | `pnpm verify` 退出码与输出 |
| issue | issue 评论（本仓库 issue，不进正文、不进仓库） |

人工项（AC-0004-63 至 67）的执行与判定：

- 环境按 `docs/dev/dev-setup.md` §5 起：`DSH_HOME=$PWD/.scratch/dsh-home`，
  `dsh --profile po-smoke --port 3099 --host 127.0.0.1`，只装 `.scratch/` 下的一次性 profile。
- 判定条件逐条：63 替换后草稿与结果逐字相同、点撤回后与替换前逐字相同；64 手改草稿后点替换
  必须先出确认、取消后草稿仍是手改后的值；65 刷新后撤回条仍在且还原成功、超过 10 分钟刷新后
  撤回条消失；66 取消与断网后草稿与点击前逐字相同、且有失败提示；67 记录毫秒数并附模型名。
- 证据落点：本仓库 issue 评论，一条评论一次冒烟，写明日期、浏览器与版本、DSH 版本、模型、
  逐项结论与毫秒数；**不进仓库、不写进兼容矩阵**（与 0003 AC-0003-20 的落点不同，见 §7-7）。
- 任一不符即该条不通过；不写「基本通过」这类无判定词。

## 5. 依赖与前置

- **PRD §3.1 F1/F4/F5/F9**：按钮视见、结果坞三项元信息、替换与撤回语义、失败路径草稿不变——
  约束 §3.2、§3.3、§3.4 与 §4 的 67 条验收标准。
- **PRD §8.2**：13 行状态迁移是 §3.2 的唯一来源；本规格只把每行落成可判定项，不改迁移方向。
- **PRD §10**：错误码 16 条与守卫文案口径，约束 §3.6。
- **PRD §3.4**：60 KiB 体积口径、首 token < 3s 目标、草稿只发往选定端点。
- **PRD §11.2**：替换后 10 分钟内刷新仍可撤回、preview 期间草稿被修改不静默覆盖，对应
  AC-0004-31、AC-0004-40、AC-0004-65。
- **规格 0003 §3.2/§3.3/§3.6**：`ready` 首帧、错误事件收尾、`cancel` 与断连的取消语义；
  本切片按「收到 `E_CANCELLED` 与本地取消同处理」消费。
- **`contracts/`**：`ROUTES`、`OptimizeRequest`、`ServerEvent` 五类事件、`UsageInfo`、
  `ERROR_CODES`、`ErrorCode`——形状只引用，不重定义。
- **DSH 槽位契约（rc.5 实测）**：`conversation.input.right` 与 `conversation.input.dock` 均为
  `list` / `session`；槽组件拿 `SessionStandardProps` 的 `useInput` 与 `inputActions`；
  `InputState` 提供 `draft`、`draftRev`、`attachmentIds`、`occurrences`、`phase`。
- **`docs/dev/dev-setup.md` §5**：人工项的执行环境与隔离口径（只动 `.scratch/`）。
- 前置状态：0003 已定稿（路由与取消语义可消费）；rc.5 上两个槽位有实测记录；`pnpm build` 与
  `pnpm check:size` 可跑。任一未满足，本切片不得开工。

## 6. 风险与降级

- **槽位名或注册选项再漂移**（rc 线已漂移多次）：按钮与结果坞整体不出现。
  处置：注册包在存在性判断里，缺席只 `logger.warn` 一次、不抛错，插件其余能力照常；
  槽位名与实测日期进 `docs/dev/compat-matrix.md`，升级走显式 PR。
- **`setDraft` 无 revision 守卫**（rc.5 契约实测：`InputActions.setDraft(text)` 没有 CAS 参数）：
  比对与写回之间存在窗口，二次确认后仍可能覆写刚输入的一两个字。
  处置：写回后读回 `useInput().draft` 与结果正文比对，不等则提示「草稿已再次变化」，不回滚、
  不二次覆盖；窗口与取证记 §7-5，不在本切片内造原子写回。
- **`sessionStorage` 不可用或配额满**：刷新后撤不回。
  处置：内存栈继续工作，只丢跨刷新能力，记一次 debug 与 `storage-unavailable` 提示，
  不弹阻塞式错误、不改用 `localStorage`（零落盘）。
- **多标签页共用同一键**：撤回栈互相覆盖。
  处置：`seq` 单调、最后写者胜；不承诺跨标签页一致，README 一句话说明。
- **NDJSON 半行或连接中断**：可能留下半截正文。
  处置：一律按失败处理，丢弃已收内容进 error 态并提示 `stream-broken`，草稿不动；
  绝不把半截内容送进 preview（避免「截断的假成功」）。
- **宿主并发 429（`E_CONCURRENCY`）**：连点造成重试风暴。
  处置：不自动重试，error 态的手动重试复用快照；429 文案由码表给出。
- **结果坞在窄屏或长文下溢出**：替换按钮被挤出视口。
  处置：结果坞限高并内部滚动，动作按钮固定在坞底且键盘可达；不做 `position: fixed` 浮层。
- **体积预算被功能增长吃掉**：`check:size` 判红。
  处置：先砍文案冗余与图标、不引入 UI 组件库；不得改阈值或加豁免（AC-0004-61 盯这条）。

## 7. 未决问题（含收口人）

| 问题 | 收口人 | 取证手段与影响 |
| --- | --- | --- |
| F1 写「忙」，§10 写「已有在飞请求」：指自身在飞还是宿主额度满 | PRD 维护者（D10/D11） | 取自身在飞（§3.2 `inFlight`），需回写 §10 |
| 守卫第六种「宿主路由未就绪」在 PRD 无对应行 | PRD 维护者（D10/D11） | 来源是 §10「插件加载失败」+ 0003 §3.1；是否并入清单待定 |
| `MetaEvent` 缺 includeContext 回执，§10 的「未携带会话上下文」无数据源 | 契约源维护者（D9b） | 0002/0003 定稿时补字段或明确归属；补前不提示 |
| PRD §8.2 写「丢弃」后停留 preview | PRD 维护者（D10/D11） | 本规格按用户意图取「→ idle 并清空坞」（AC-0004-50） |
| `draftRev` 比对到 `setDraft` 之间无原子写回 | 客户端实现者 | rc.5 是否有带 revision 的写入口；不可得则保留 §6 写回后复核 |
| 体积口径：PRD §3.4 要相对基线增量，`check:size` 只测绝对值 | 构建脚本维护者 | **M1 已收口**：改为 `current − 基线 >= 61440` 判红，基线 = 同 profile 未启用本插件时的模块外壳 gzip 字节数（`scripts/client-size-baseline.json`，可 `--measure-baseline` 复算）；阈值与豁免口径不变，见 §3.8 与 `docs/dev/client-size.md` |
| 撤回条在 applied 之外的可见性（栈非空即显示）PRD 未定义 | PRD 维护者（D10/D11） | 本规格取「栈非空即显示」（AC-0004-37、AC-0004-46） |

八项都不阻塞本切片开工：判定条件与拒绝行为已可执行，未决处只影响文档口径与提示文案。

## 8. 变更记录

- 2026-12-04 · v1.1 · 评审修复后的四处口径回写：①AC-0004-13「点击即 streaming」与 §3.3 的
  「ready 即 streaming」对齐为：客户端点击通过守卫后立即进入 streaming（请求在途即禁用触发键），
  ready 帧只做重复置位，不等 delta；§3.3 的 ready 起点是服务端视角的下限，二者不冲突；
  ②删除 `onDone` 里 §8.2 之外的「done 且草稿已变 → idle」迁移，统一由 `syncInput` 在 preview 态
  按 §8.2「草稿被外部修改 → idle」处理；③AC-0004-15 的「发送键」指本插件的 ✨ 触发键：插件不调用
  宿主 `submit()`（恒 0 次），宿主 composer 的发送键不在插件控制范围，AC 判定不变；
  ④`UndoEntry` 增加可选 `appliedText` / `appliedRev`，随撤回栈持久化，刷新后草稿未变可直接撤回，
  旧数据缺省这两个字段时退回二次确认 · 对应评审 P3/P4/P5/P7
- 2026-12-03 · v1 · rc.5 取证后的两处口径回写：①`locale/*.json` 的 `text` 段宿主不读
  （`dsh-app-boot/src/package-meta.ts` 的 `readPluginMeta` 只读 `meta`），文案字典改为
  `src/client/locales.ts` + `ctx.locale.register(NS, { zh, en })`，`locale/*.json` 仅留 `meta`；
  ②体积门由 bundle gzip 绝对值改为「相对基线增量」（`current − 基线 >= 61440` 判红，阈值与豁免不变），
  基线落 `scripts/client-size-baseline.json` 并可 `--measure-baseline` 复算。AC-57/58/60/61 的证据落点同步更新 ·
  规格 0005 §3.3 的 `text` 段口径按同一结论留 M2 回写
- 2026-12-03 · v0 · 首次落盘：两槽位注册、六种守卫、五态状态机、流式结果坞与用量「未提供」口径、
  替换的 `draftRev` 二次确认、撤回栈（N=10 / 10 分钟 / sessionStorage）、文案表与体积口径，
  67 条验收标准 · 依据 PRD §3.1 / §3.4 / §8.2 / §10 / §11.2 与规格 0003、`contracts/`
