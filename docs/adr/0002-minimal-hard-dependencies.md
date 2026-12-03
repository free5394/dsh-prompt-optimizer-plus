# ADR-0002：最小硬依赖（`inject: ['llm']`）与逐请求取设置

- 状态：已接受
- 日期：2026-12-03
- 关联：PRD §6、§7；ADR-0001；`docs/dev/vendor-manifest.md` §5（生态取证）

## 背景

DSH 插件的能力来自宿主服务（`llm`、`webServer`、`connection`、`sessions`、`commands`、
`agentDefaultModel`），而 `inject` 决定「服务缺席时插件是否还存在」。生态 12 个同类插件里，
三种事故形态都被独立复现过：

- 把 `webServer` 列进 `inject`，纯 CLI 组合下整个插件消失（`rongxingda/dsh-prompt-enhance`
  注释里记录了这次事故，随后改成懒挂载）。
- 把 `schemastery` 放 `peerDependencies`，profile 默认 `autoInstallPeers: false` 时设置页整行
  解析失败（`Y1X1n/dsh-prompt-optimizer` issue #5）。
- 硬依赖从 4 个减到 1 个才稳定（`seven282/oss-prompt-optimizer` 在 1.8.2 完成的收敛）。

另有一条历史事实：HTTP 载体服务名漂移过 `httpServer` → `webServer`，所以任何按名字取服务的代码
都要考虑双名等待。

## 决策

**硬依赖只保留 `llm`，其余全部软读；设置每请求现取。**

- `inject: ['llm']`。`llm` 是唯一「没有它插件就没有存在意义」的服务；其余服务缺席时对应功能
  逐项降级，插件本身照常加载。
- `webServer` / `connection` / `sessions` / `commands` / `agentDefaultModel` 经 `ctx.inject` /
  `ctx.get` 懒读，缺席时跳过该功能并 `logger.warn` 一次（不重复刷日志）。
- 服务名兼容：按候选名依次等待（如 `webServer` 优先、`httpServer` 兜底），命中即用。
- `schemastery` 放 `dependencies`，不放 `peerDependencies`。
- 配置字段全部 `.volatile()`，运行期是引用 cell，**每次请求重新取值**，不缓存启动快照。
- 枚举字段用宽松 `string` 声明 + 使用处归一化，避免旧配置值撞严格 union 导致整行解析失败。
- 会话级选择这类「可读面未必存在」的能力，取证通过才接入路由，未通过不猜。

**为什么不是四硬依赖（`connection` + `llm` + `sessions` + `webServer`，`Stijnus` 形态）。
** 桌面端与 CLI 组合并不总是带 `webServer`。硬声明之后，服务缺席的后果不是「路由不可用」而是
「插件整体不加载」——用户看到的是 ✨ 按钮凭空消失，且没有任何日志指向原因。这是最难诊断的一类
失败：症状在 UI，原因在加载期。插件的正确降级姿态是「功能不可用」，不是「自我消失」。

**为什么不走全软依赖（`inject: []`，一切 `ctx.get` 到用时再说）。** 表面更安全，实际把失败推迟
到不可预测的位置：插件在纯 CLI 组合里静默加载、按钮渲染、用户点击后才发现 `llm` 从未就绪，
错误发生在最贵的一步（用户已经输入了草稿）。`llm` 缺席意味着这个插件没有任何一条可用路径，
应当加载期就失败得明确。全软还会引入加载顺序问题——请求时才取服务，等于把宿主启动时序的
不确定性带进运行时。

**为什么设置必须每请求现取。** rc.5 的 `SettingsForms` 对非 volatile 字段直接丢弃、写入拒绝；
volatile 字段运行期是 cell，`.get()` 每次拿到当前值。缓存启动快照会让「改设置后下一次请求生效」
变成「重启后生效」，而 PRD §11.2 把前者写成了验收项。

## 后果

**正面**

- 插件在任意组合下都能加载：缺 `webServer` 就没有路由，缺 `sessions` 就没有上下文携带，
  但按钮与设置页不消失。
- 设置热生效与 rc.5 契约一致，且不依赖启动时的服务可用性。
- 服务名漂移被双名等待吸收，兼容成本集中在一处。

**负面与代价**

- 每个软依赖都要写「缺席时行为」分支，测试矩阵必须覆盖无 `webServer` 组合，测试成本高于全硬依赖。
- 双名等待、宽松枚举、volatile cell 解包都是兼容垫片，属于技术债；每一条都要在
  `docs/dev/compat-matrix.md` 留下实测记录，否则下个 rc 版本不知道能不能删。
- 懒读意味着「什么时候读」成为设计问题：读得太早等于硬依赖，读得太晚把错误推给用户，
  需要在规格里逐项写清。
