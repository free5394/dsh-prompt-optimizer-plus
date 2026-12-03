# dsh-prompt-optimizer-plus

DSH 提示词优化插件：在 composer（输入框）里把草稿优化成更完整的提示词，再由用户决定是否写回。
本文件只定义本项目的领域词汇，不承载规格、取舍与实现细节——那些在 `docs/dev/prd.md` 与 `docs/adr/`。

## Language

### 草稿与结果

**草稿（Draft）**：
composer 中尚未发送的文本及附件引用。优化只读它，不发送它。
_Avoid_: 输入、prompt、原文

**优化（Optimize）**：
用模板把草稿改写为更完整提示词的过程。
_Avoid_: 润色、改写、增强（这三个词是生态中其他插件的产品名，不用于描述本插件的行为）

**优化结果（Result）**：
优化产生的文本。写回草稿之前，它只存在于预览态。
_Avoid_: 新草稿、输出

**替换（Replace）**：
把优化结果写回草稿，但不发送。替换前必须比对 `draftRev`。
_Avoid_: 应用、回填、采用

**撤回（Undo）**：
用撤回栈中的上一份草稿覆盖当前草稿。
_Avoid_: 撤销、还原、回退

**撤回栈（Undo Stack）**：
保存替换前原草稿的栈：N=10 次、每次 ≤20k 字符，sessionStorage 持久，覆盖 10 分钟内的刷新恢复。
_Avoid_: 历史、版本链（版本链是 P1 迭代优化的产物，与撤回栈无关）

**预览态（Preview）**：
结果已上屏、尚未写回草稿的状态，可替换、复制、丢弃、重新生成。
_Avoid_: 结果面板、侧栏

**守卫视（Guard Set）**：
发请求前在客户端执行的本地校验集合：草稿空、超 20k 字符、仅附件、命令 chip、已有在飞请求。
_Avoid_: 前置检查、参数校验

### 模板与语言

**模式（Mode）**：
`system` 或 `user`，决定使用哪个模板家族。它不是风格开关。
_Avoid_: 风格、类型、档位

**模板家族（Template Family）**：
上游的三组模板集合 optimize / user-optimize / iterate，三者渲染语义不同。
_Avoid_: 模板包、模板组

**模板 id（Template Id）**：
家族内某个具体模板的标识，例如 general-optimize、user-prompt-basic。
_Avoid_: 模板名

**模板语言（Template Language）**：
选用哪一份模板正文（zh/en）。默认跟随宿主 locale，缺失回退 en。
_Avoid_: 输出语言、界面语言

**输出语言（Output Language）**：
模型产出用什么语言：auto / zh / en；auto 按草稿的 CJK 字符占比判定。
_Avoid_: 模板语言

**界面语言（UI Locale）**：
插件界面文案的语言，由宿主注入；插件只保证 zh/en，缺失回退 en。
_Avoid_: 输出语言

### 模型与路由

**独立模型对（Custom Model Pair）**：
用户为优化单独配置的 `provider` + `model`，两者必须成对出现。
_Avoid_: 自定义模型、私有模型

**回退（Fallback）**：
独立模型对零产出失败后，用 `fallbackProvider` / `fallbackModel` 再试一次；只对零产出生效，不对 401/429 生效。
_Avoid_: 重试、降级

**降级（Degrade）**：
命中非文本或不可用模型时继续走下一级路由，并记录降级原因。
_Avoid_: 回退、跳过

**非文本模型（Non-text Model）**：
不能做文本生成的模型，例如当前会话选中的图像模型。
_Avoid_: 错误模型

**上下文携带（Context Carry）**：
把本会话近期的 user 消息随草稿一起发给模型。
_Avoid_: 上下文增强、记忆、历史注入

**模型窗口（Model Window）**：
模型单次调用可容纳的 token 上限。草稿加上下文超出它时的处置见 PRD §10。
_Avoid_: 上下文长度（「上下文」在本项目特指上下文携带）

### 数据与合规

**零落盘（No Plugin Persistence）**：
插件自身不持久化草稿、优化结果或上下文。优化结果写入草稿后由宿主的草稿持久化机制保存，那是宿主行为。
_Avoid_: 不存储、本地不保存（会误盖宿主行为）

**零遥测（Zero Telemetry）**：
不向任何第三方上报使用数据。
_Avoid_: 无统计

**可构建源码（Buildable Source）**：
npm 包内附带的、能重新构建出发布产物的完整源码与构建配置。
_Avoid_: 源码指引、开源链接

**golden 快照（Golden Snapshot）**：
模板 × 固定样例的渲染结果哈希，作为 vendor 与上游语义一致性的比对基准。
_Avoid_: 金样本、基线用例
