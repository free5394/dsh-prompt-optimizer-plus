# 测试方案

测试按 PRD §11.1 的五层 + 上游漂移分层。每层都有明确的入口命令与失败含义；本地跑单层，
CI 跑全部（真实模型层除外，它只在发布前人工执行）。

## 1 分层入口

| 层 | 验什么 | 入口 | 失败含义 |
| --- | --- | --- | --- |
| L1 单元（node） | vendor 处理器语义、模板注册表完整性 | `pnpm vitest run --project node` | 改写行为偏离锁定 commit，或模板缺语言对 |
| L2 契约 | 配置键集合、事件序列、错误码映射、文档源一致 | `pnpm vitest run tests/unit/contracts.spec.ts` | 契约漂移，宿主与界面会各说各话 |
| L3 宿主集成 | boot 组合、信任栅栏、体积上限、并发、mock llm 各失败路径 | `pnpm vitest run --project node -- tests/integration` | 运行期契约破了，通常伴随用户可见故障 |
| L4 客户端（jsdom） | 按钮守卫、流式渲染、替换/撤回、失败草稿不变 | `pnpm vitest run --project client` | 交互状态机与 PRD §8.2 不符 |
| L5 真实模型冒烟 | 真 provider 上的人工判定项 | 见 §3 | 发布门槛未过，不得发版 |
| L6 上游漂移 | 清单与上游逐字节一致 | `pnpm check:vendor`（+ `--from` 有检出时） | vendor 正文被改，或上游已前进 |

单点调试用 `-t` 过滤：`pnpm vitest run -t "AC-0003-06"`；验收标准里的命令列写的就是这种形式，
所以每条 AC 的 `-t` 关键字必须与测试用例名里的 id 一致。

## 2 测试替身

- **llm 服务**：L3 用 `vi.mock('@deepseek-ai/cordis')` 重建 `ctx.llm.stream` 的替身，按用例返回
  增量序列、超时、AbortSignal 取消、空产出、tool-call 五种结果。真实 `ctx.llm` 只在 L5 出现。
- **连接与信任**：L3 直接构造 `ctx.server` 的请求对象，伪造 `Origin`、`socket.remoteAddress`
  与凭据头，断言栅栏结论与「llm 调用计数为 0」。
- **时间**：超时用例用 `vi.useFakeTimers()`，不要 `sleep`。

## 3 真实模型冒烟（人工，发布门槛）

在 rc.5 临时 profile 上执行，步骤见 `docs/dev/dev-setup.md` §5。逐项判定并记录结论：

| # | 场景 | 判定条件 |
| --- | --- | --- |
| 1 | 中文草稿 · user 模式 · 默认模板 | 有 `meta`→`delta`→`done`；正文语言与草稿一致；替换后草稿可变 |
| 2 | 英文草稿 · system 模式 | `meta.route.source` 为 `settings` 或 `default`；system 家族不被 mustache 渲染 |
| 3 | 上下文开关两态 | 关：请求体不含历史；开：只含近期 user 消息，且不含当前草稿 |
| 4 | 工具栏取消 | 面板显示已取消；草稿逐字未变 |
| 5 | 替换后撤回 | 撤回还原原草稿；10 分钟内刷新页面仍能撤回 |
| 6 | 图像模型降级 | `meta.route.degraded` 为 true，结果坞提示改用模型；不报错 |
| 7 | 空产出 / tool-call | 报 `E_EMPTY_OUTPUT`；草稿不变；不是截断的假成功 |
| 8 | 浏览器侧抓包 | 网络请求只有同源路由与所配模型端点，无凭据外泄 |

证据落 issue 评论：日期、dsh 版本、provider、model、每项结论（通过/不通过/未执行）、失败项的现象。
不进仓库——冒烟结果随 provider 与版本漂移，写进仓库只会变成过期文档。

## 4 Golden 快照

- 位置：`tests/fixtures/golden/<family>/<template-id>.<lang>.json`，一条模板 × 固定样例一条记录，
  含 `input`（渲染参数）、`output`（渲染结果）与 `sha256`。
- 生成：`pnpm vitest run --project node -t "golden" -- --update`；只在 vendor commit 变更时更新，
  更新提交必须同时改 `vendor/prompt-optimizer/UPSTREAM.json` 的 commit 与指纹。
- 断言：渲染结果逐字节相等；快照缺失即失败（不给「新增模板请手动补」的机会）。
- 体积：单文件 ≤ 32 KB，全量 ≤ 1 MB；`.gitattributes` 把 `tests/fixtures/golden/**` 标 `-diff`，
  避免评审时展开大块文本。

## 5 上游漂移

- CI 的 `pnpm check:vendor` 只校验清单自洽与 vendor 内已存正文，不需要网络与上游检出。
- 有上游检出时（`.scratch/prompt-optimizer`）额外跑：
  `node scripts/sync-upstream.mjs --check --from .scratch/prompt-optimizer`，逐字节比对锁定 commit
  与清单，任一文件不符即退出 1。这个检出不进 CI，因为 CI 不该为了校验指纹去浅克隆上游。
- 升级流程见 `docs/dev/vendor-manifest.md` §6；升级提交必须带 golden 快照变更。

## 6 覆盖缺口（诚实记录）

- 浏览器真实渲染（非 jsdom）只在 L5 人工判定，无自动化 e2e。
- 多标签页并发修改草稿只在 L4 用事件模拟，没有跨窗口实测。
- provider 侧的限流与计费行为不测（成本不可控），只按错误码映射断言。
