# 规格 0005：设置与国际化

- 规格切片：`specs/0005-settings-and-i18n/`
- 状态：定稿（M1 评审通过，实现见 M2）
- 关联：PRD §3.1 F2/F3/F8/F10、§6.3、§7、§8.1、§10、§11.2；ADR-0002；
  `contracts/config.ts`、`contracts/error-codes.ts`；规格 0001、0003、0004
- 边界：设置页的字段、分组与文案属本规格；错误提示在界面中的挂载与状态属 0004，
  本规格只定 `code` → 文案与语言选择。

## 1. 目标与用户可见结果

用户能观察到的结果：

1. 设置页列出十五项（十六键中 `shortcutEnabled` P0 不渲染），分成四组；每项有标签与一句释义。
2. 改任一项保存后，下一次点击「优化」即按新值执行；不需重启 DSH，也不触发 profile 重载。
3. 界面语言为 zh 时设置页与错误提示为中文；为 en 或其他语言时为英文。
4. 改输出语言不改变界面文案与模板正文；改界面语言不改变输出语言；三者不共用开关。
5. 缺一条文案 CI 即红；界面上不出现空白标签或 `settings.field.mode.label` 这类裸键。
6. 按默认 profile 安装即可用，无需另行补装设置页所依赖的包。

## 2. 范围（含不做）

做：

- Config 暴露给宿主的形状：键全集、默认值、区间、枚举宽松化的位置（引用，不重定义）。
- `.volatile()` 的落点与「修改下一次请求生效」的可验证语义。
- schemastery 的依赖位置（`dependencies`）与安装后果。
- 设置页四组分组、字段文案键、控件类型与默认值的来源。文案实体是 `locale/{zh,en}.json` 的
  `error.<CODE>` 与 `settings.*`；本规格是文案的唯一维护方，PRD §10 只留情景区、码表在 `contracts/`。
- locale 文件结构、zh/en 键集合、十六个错误码各两条文案。
- 模板语言 / 输出语言 / 界面语言的来源、影响面与互不联动判据。

不做：

- 不新增、删除、重命名配置键；键名与默认值以 `contracts/config.ts` 为准（0001 已定）。
- 不重述字段语义、默认值理由与取值范围（PRD §7、`docs/dev/contracts.md` §4）。
- 不写设置页组件、样式与交互细节（实现期决定）。
- 不实现 `shortcutEnabled` 的行为（P1 预留，PRD §3.2 F15 与 §7）。
- 不做 zh/en 之外的语言包机制；宿主已带的其他语言走回退。
- 不定义错误码、HTTP 状态与错误事件形状（0001、0003）。

## 3. 契约（只写形状，不写实现）

### 3.1 Config 的形状与暴露面

- 唯一源 `contracts/config.ts` 的 `Config`、`CONFIG_DEFAULTS`、`CONFIG_RANGES`、`CONFIG_META`；
  十六键成表见 `docs/dev/contracts.md` §4。本规格不复制字段表，也不解释字段含义。
- 宿主入口导出两个同名符号：`Config`（schemastery schema）与 `interface Config`（类型）；
  schema 的 `dict` 键集合、`CONFIG_DEFAULTS` 键集合、`CONFIG_META` 键集合三者相等。
- 每字段三件套：`.default(CONFIG_DEFAULTS[k])`；数值字段 `.min/.max` 取 `CONFIG_RANGES`；
  枚举字段（mode、outputLanguage、reasoningEffort）声明为宽松 string，使用处归一化，
  非法值回落该字段默认值（ADR-0002）。
- 每字段末位 `.volatile()`；宿主读到的字段值是 `Volatile<T>` 引用 cell。请求路径每次现取
  `.get()`，不得缓存到模块级变量、闭包或启动快照。
- 宿主暴露面：loader 为条目 id 建 settings 命名空间，本仓库条目 id 为 `prompt-optimizer-plus`
  （`cordis.patch.yml`）。`SettingsForms.describe()` 的 volatile 字段集合必须等于十六键，
  `update()` 接受同一集合。客户端不硬编码命名空间，经 `configForms` 与条目 id 取同一 schema。
- 客户端不另抄默认值与区间：控件与提示只依据 schema 的类型、默认值、区间与描述生成。

### 3.2 设置页分组（形状）

| 组 id | 组标题（zh / en） | 字段数 |
| --- | --- | --- |
| `template` | 模板与输出 / Template & output | 3 |
| `model` | 模型 / Model | 5 |
| `generation` | 生成参数 / Generation | 6 |
| `advanced` | 高级与调试 / Advanced & debugging | 2 |

字段归属与渲染顺序（组内按此顺序，组间按上表顺序）：

- `template`：mode、templateId、outputLanguage
- `model`：useCustomModel、provider、model、fallbackProvider、fallbackModel
- `generation`：includeContext、temperature、maxTokens、autoMaxTokens、
  timeoutSeconds、reasoningEffort
- `advanced`：shortcutEnabled、debugLog

规则：

- 四组覆盖十六键，不重不漏，顺序固定（AC-05）。
- 组标题键 `settings.group.<组 id>`；字段标签键 `settings.field.<配置键>.label`，
  释义键 `settings.field.<配置键>.hint`。
- 控件类型由 schema 推导：boolean → 开关；枚举 → 下拉；number → 带区间提示的数字输入；
  string → 文本框。控件不携带默认值，默认值只来自 `CONFIG_DEFAULTS`。
- `shortcutEnabled` 在 P0 不渲染（PRD §7）；它仍占 `advanced` 组的一位，保证分组覆盖十六键。

### 3.3 locale 文件结构

- 文件两个：`locale/zh.json`、`locale/en.json`；`package.json` 的 `exports` 已含
  `./locale/*.json`，`files` 已含 `locale`。
- 顶层两段：`meta`（`title`、`description`，宿主插件卡的元数据）与 `text`
  （界面字典，扁平 key → string，可直接作为宿主 locale 服务的字典）。
- `text` 的键分三类：
  - `settings.group.<组 id>`：四组标题；
  - `settings.field.<配置键>.label`、`settings.field.<配置键>.hint`：十六键各两条；
  - `error.<ERROR_CODE>`：`ERROR_CODES` 的每个键一条。
- 0004 的 `guard.*`、`notice.*`、`ui.*` 与上列键共存于同一 `text`，本规格不重复定义。
- zh 与 en 的 `text` 键集合必须相等；en 是宿主发现入口，必须能独立工作。
- 运行时把 `text` 注册为宿主的 locale 字典：命名空间固定 `prompt-optimizer-plus`
  （0004 的 `NS` 即此值），`ctx.locale.register(NS, { zh, en })`；查键走宿主 per-key
  回退链，`ja` 等未注册语言回退 en。
- `meta` 不参与运行时文案查找，只服务插件列表。
- M1 已据 rc.5 取证收口 Q6：宿主只读 `locale/*.json` 的 `meta`（`dsh-app-boot/src/package-meta.ts`
  的 `readPluginMeta`），`text` 段不读。M2 实现时按规格 0004 §8 v1 的同一口径落：字典写在
  `src/client/locales.ts` 并经 `ctx.locale.register('prompt-optimizer-plus', { zh, en })` 注册，
  `locale/*.json` 只留 `meta`；键集合与 AC-0005-06 不变。此处的 `text` 段结构描述仅作键位清单。

### 3.4 三个语言概念

| 概念 | 取值 | 唯一来源 | 影响 | 不影响 |
| --- | --- | --- | --- | --- |
| 模板语言 | zh/en | 界面语言规范化：zh*→zh，其余→en | 模板正文的 zh 或 en 版本 | 界面文案、输出语言 |
| 输出语言 | auto/zh/en | Config `outputLanguage` | 模板里的输出语言指令 | 模板正文、界面文案 |
| 界面语言 | zh/en | 宿主 locale active，非 zh→en | 设置页与错误文案 | 请求体、模板正文、输出语言 |

- 三者各有独立解析入口，不得互相调用，也不得共用一个「当前语言」变量。
- 模板语言不是 Config 键（见 §7-Q1），由界面语言派生：切界面语言会同时换模板正文，
  这是三者之间唯一允许的联动；它不得连带改 `outputLanguage`，也不得进请求体。
- 请求体的字段白名单见 `contracts/routes.ts` 的 `OptimizeRequest`，其中没有任何语言字段。

### 3.5 错误文案

- `contracts/error-codes.ts` 只有码与状态（0001 既定）；本规格补 `error.<CODE>`：
  `ERROR_CODES` 的每个键 zh 与 en 各一条，共 2×16 条。
- 错误事件只带 `code`；界面按当前界面语言查文案，查不到回退 en，再查不到显示码本身。
  第三层只在文案表损坏时出现，正常路径不得触发。

## 4. 验收标准

| ID | 验收标准 | 验证方式（命令/人工项） | 证据落点 |
| --- | --- | --- | --- |
| AC-0005-01 | 十六键键集合三处相等（断言 A1） | T1 | `tests/unit/config-keys.spec.ts` |
| AC-0005-02 | 默认值与区间逐键等于契约源 | T2 | `tests/unit/config-defaults.spec.ts` |
| AC-0005-03 | 十六字段全部 `.volatile()`，无遗漏 | T3 | `tests/unit/config-volatile.spec.ts` |
| AC-0005-04 | 改设置后不重启、不重载 profile，下一次请求生效 | T4、M1 | `tests/host/config-live.spec.ts` |
| AC-0005-05 | 四组覆盖十六键，组序与组内序同 §3.2 | T5 | `tests/unit/settings-groups.spec.ts` |
| AC-0005-06 | zh/en 的 `text` 键集合相等，四组与 32 条字段键齐，无空白 | T6 | `tests/unit/locale.spec.ts` |
| AC-0005-07 | zh 字段文案与 `CONFIG_META` 逐键同值 | T7 | `tests/unit/locale-mirror.spec.ts` |
| AC-0005-08 | 每码有 zh、en 两条非空文案；缺一条即失败 | T8 | `tests/unit/locale-errors.spec.ts` |
| AC-0005-09 | zh/zh-CN 取 zh，en 取 en，ja 与缺失取 en，不显示裸键 | T9 | `tests/unit/ui-locale.spec.ts` |
| AC-0005-10 | 模板语言只由界面语言规范化得出；改输出语言不换模板正文 | T10 | `tests/unit/template-language.spec.ts` |
| AC-0005-11 | 输出语言只认 Config；改它不动模板正文与界面文案 | T11 | `tests/unit/output-language.spec.ts` |
| AC-0005-12 | 界面语言只由宿主 active 决定；切它不改输出语言与请求体 | T12 | `tests/unit/ui-language.spec.ts` |
| AC-0005-13 | schemastery 在 `dependencies`，`devDependencies` 无同名键 | T14 | `package.json` |
| AC-0005-14 | `dsh.client.inject` 含 `@deepseek-ai/dsh-client-locale` | T14 | `package.json` |
| AC-0005-15 | 设置页渲染十五项、逐项可改 | T13、M2 | `tests/unit/settings-page-fields.spec.ts` |

断言 A1：`Object.keys(Config.dict)` 与 `Object.keys(CONFIG_DEFAULTS)` 排序后相等，
对 `CONFIG_META` 重复同一断言。任一集合多键或少键都失败。

验证入口：

- T1：`pnpm vitest run tests/unit/config-keys.spec.ts`，期望末行 `Tests  2 passed (2)`。
- T2：`pnpm vitest run tests/unit/config-defaults.spec.ts`，期望 `Tests  2 passed (2)`；
  逐键比对 `meta.default`，数值字段比对 `meta.min` 与 `meta.max`。
- T3：`pnpm vitest run tests/unit/config-volatile.spec.ts`，期望 `Tests  2 passed (2)`；
  十六键 `meta.volatile === true`，且不出现第十七个 volatile 字段。
- T4：`pnpm vitest run tests/host/config-live.spec.ts`，期望 `Tests  2 passed (2)`；
  同一进程两次请求，第二次前把 `temperature` 改 0.9，断言下游收到 0.9、
  未再执行插件 `apply()`、无 profile 重载。
- T5：`pnpm vitest run tests/unit/settings-groups.spec.ts`，期望 `Tests  2 passed (2)`。
- T6：`pnpm vitest run tests/unit/locale.spec.ts`，期望 `Tests  4 passed (4)`；
  双向断言键集合相等，并断言每个值 `trim()` 后非空、不含裸键样式。
- T7：`pnpm vitest run tests/unit/locale-mirror.spec.ts`，期望 `Tests  2 passed (2)`。
- T8：`pnpm vitest run tests/unit/locale-errors.spec.ts`，期望 `Tests  2 passed (2)`；
  删任一条 `error.*` 后退出码 1、末行 `Tests  1 failed`。
- T9：`pnpm vitest run tests/unit/ui-locale.spec.ts`，期望 `Tests  6 passed (6)`；
  入参为 `zh`、`zh-CN`、`en`、`en-US`、`ja`、缺失。
- T10：`pnpm vitest run tests/unit/template-language.spec.ts`，期望 `Tests  3 passed (3)`。
- T11：`pnpm vitest run tests/unit/output-language.spec.ts`，期望 `Tests  2 passed (2)`。
- T12：`pnpm vitest run tests/unit/ui-language.spec.ts`，期望 `Tests  2 passed (2)`；
  同一草稿的请求体 JSON 在切换界面语言前后逐字节相等。
- T13：`pnpm vitest run tests/unit/settings-page-fields.spec.ts`，期望 `Tests  2 passed (2)`；
  页面字段等于十六键减 `shortcutEnabled`，顺序同 §3.2。
- T14：`pnpm vitest run tests/unit/package-meta.spec.ts`，期望 `Tests  2 passed (2)`；
  读 `package.json` 断言依赖位置与 `dsh.client.inject` 含 locale。
- M1：rc.5 临时 profile 改 `temperature` 保存后不重启、不重载直接优化，抓上游请求见新值；
  结果写 `docs/dev/compat-matrix.md` 新增行。
- M2：rc.5 装包后打开设置页，四组十五项、文案随界面语言切换、`shortcutEnabled` 不出现；
  逐项改后重开页面值保持；结果同上。

## 5. 依赖与前置

- 0001 已落 `contracts/config.ts`（十六键、默认值、区间、`CONFIG_META`）与
  `docs/dev/contracts.md` §4；本规格只引用，不改契约。
- PRD §6.3 设置硬约束、§7 字段语义、§8.1 请求体边界、§10 错误表、§11.2 设置页验收。
- ADR-0002：schemastery 进 `dependencies`；全字段 volatile；枚举宽松化。
- 0004：错误提示的挂载与状态机；本规格只负责 `code` → 文案，边界见 §7-Q5。
- 宿主 0.2.2-rc.5 的 settings、`SettingsForms` 与 client locale 可用；
  `docs/dev/compat-matrix.md` 已有 rc.5 装包与启动两行通过。
- 前置不满足则不开工：契约源十六键未定稿；`SettingsForms.describe()` 在目标 rc.5 不可用；
  `@deepseek-ai/schemastery` 不在 `dependencies`。

## 6. 风险与降级

- **schemastery 被移出 `dependencies`**（依赖整理、自动迁移）：profile 关了 autoInstallPeers，
  用户装不上，设置页整行解析失败（Y1X1n issue #5）。动作：AC-13 卡住；发布前用干净 profile
  做一次安装冒烟。
- **字段漏 `.volatile()`**：`SettingsForms.describe()` 丢弃该字段，`write()` 拒绝保存。
  动作：AC-03 守护；新增字段必须过同一测试，不靠评审记忆。
- **rc.5 没有消费 `autoGenerate` 的客户端页面**（F8 的「自动渲染」前提不成立）：
  设置页不可见。动作：客户端自带 `plugins.row.config` 页面渲染同一 schema，分组与文案不变；
  发布前按 M2 实测。
- **宿主 locale 服务缺席**（组合未含 `dsh-client-locale`）：`ctx.locale` 不可用。
  动作：客户端软注入，缺席时用包内 en 字典并每进程告警一次；`dsh.client.inject` 仍声明模块。
- **en 文案缺失或半译**：回退 en 等于没有回退。动作：AC-06、AC-08 硬失败，CI 必跑。
- **`locale/*.json` 顶层 `text` 段被宿主拒绝**（元数据约定只覆盖 `meta.*`）：
  插件卡出现诊断或文案不加载。动作：先在 rc.5 实测；若拒绝，把 `text` 移入
  `src/client/locales.ts` 随包打包，`locale/*.json` 只留 `meta`，键与 AC 不变。
- **旧值撞严格枚举**：升级后整行解析失败。动作：宽松 string + 使用处归一化（§3.1）；
  非法值落默认，`debugLog` 打开时记一次。
- **三个语言被接成同一个变量**：一处切换三处联动，模板与输出语言互相污染。
  动作：AC-09 至 AC-12 分别锁；评审检查三个解析入口无互相调用。

## 7. 未决问题（含收口人）

| 编号 | 问题 | 收口人 | 取证手段 |
| --- | --- | --- | --- |
| Q1 | 模板语言派生自界面语言，切界面语言即换模板正文；是否独立成键未定 | 产品负责人、契约维护者 | PRD §14 |
| Q2 | PRD §7 用反引号写 `templateLanguage`/`uiLocale`，契约十六键里没有这两个键；本规格按派生值处理 | 产品负责人 | PRD §14 复核 |
| Q3 | PRD §7「P0 不渲染」与 §11.2「所有字段可改」冲突，本规格取前者 | 产品负责人 | PRD 修订 |
| Q4 | F8「自动渲染」在 rc.5 无实现，设置页需插件自备 | 客户端实现者、产品 | rc.5 实测 |
| Q6 | ~~`locale/*.json` 顶层加 `text` 段是否被宿主接受未验证~~ **M1 已收口：宿主不读 `text`**，字典改落 `src/client/locales.ts` + `ctx.locale.register`，M2 按同口径回写 | 客户端实现者 | rc.5 `readPluginMeta` 只读 `meta`（规格 0004 §8 v1） |
| Q7 | `dsh.client.inject` 曾缺 client-locale（已补）；宿主是否因此下发界面语言仍待真机验证 | 客户端实现者 | rc.5 安装后的插件卡诊断 |

## 8. 变更记录

- 2026-12-03 初版：定 Config 暴露面与 volatile 语义、schemastery 依赖位置、设置四组与文案键、
  三语言来源与边界、`error.<CODE>` 2×16 文案覆盖，并记录 Q1–Q7 待收口。
- 2026-12-03 · Q6 收口（M1 取证）：`locale/*.json` 的 `text` 段宿主不读，运行时字典落
  `src/client/locales.ts` 并由 `ctx.locale.register(NS, { zh, en })` 注册；键位与 AC 不变，
  M2 按规格 0004 §8 v1 的同一口径实现。