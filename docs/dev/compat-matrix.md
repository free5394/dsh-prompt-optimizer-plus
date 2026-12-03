# 兼容矩阵（compatibility matrix）

记录本插件在具体 dsh 版本与运行组合下的实测结论。`package.json` 的
`dsh.compatibility.dshReleases` 与本文件同源：这里没写「通过」的组合，不得在清单里标成兼容。

## 1. 写法约定

- 每行四列：**版本 / 组合 / 结论 / 证据**（规格 0001 §3.6，列序与列名固定）。
- 结论只允许三种取值：**通过 / 不通过 / 未执行**。缺凭据、缺环境、只跑了半条链路，一律写「未执行」。
- 「通过」只由实测产生，不由推理产生；同一版本每次重测都新增一行，不覆盖旧行。
- 证据优先给可点开的链接（CI 运行、issue 评论）；本机实测给命令与关键输出行号。

## 2. 矩阵

| 版本 | 组合 | 结论 | 证据 |
| --- | --- | --- | --- |
| `0.2.2-rc.5` | node `24.22.3` / pnpm `12.23.0` / 一次性 profile `po-smoke` / 本包 `0.0.1`（空插件）/ `DSH_HOME` 隔离在 `.scratch/dsh-home` | 通过 | 2026-12-03：`dsh plugin --profile po-smoke add "$PWD"` 装包成功；`dsh --profile po-smoke --dump-config` 退出 0，输出第 372–374 行为 `# == dsh-prompt-optimizer-plus` / `- id: prompt-optimizer-plus` / `name: dsh-prompt-optimizer-plus`（bundle patch 已组合进 profile 树，见 §3.1） |
| `0.2.2-rc.5` | 同上 + 启动 web 应用并访问 HTTP 端口 | 未执行 | 2026-12-03：`dsh --profile po-smoke web --port 3099` 在无 TTY 环境下未在 20 s 内就绪，日志为空，curl 取不到响应；受测环境缺少浏览器与真实模型凭据，结论不予推定（见 §4） |
| `0.2.2-rc.5` | 同上 + 真实模型路由（`ctx.llm.stream` 流式优化） | 未执行 | 依赖规格 0002 / 0003 的实现，M0 无调用路径；M1 首次集成后按真实 provider 回包补测 |

## 3. 证据记录

### 3.1 配置加载（`0.2.2-rc.5`，2026-12-03）

```bash
export DSH_HOME=$PWD/.scratch/dsh-home
dsh plugin --profile po-smoke add "$PWD" --store-dir "$PWD/.scratch/pnpm-store"
# → initialized profile po-smoke at .scratch/dsh-home/profiles/po-smoke
# → + dsh-prompt-optimizer-plus <- ../../../..
dsh --profile po-smoke --dump-config | grep -n -A2 prompt-optimizer-plus
# → 372:# == dsh-prompt-optimizer-plus
# → 373:- id: prompt-optimizer-plus
# → 374:  name: dsh-prompt-optimizer-plus
```

判定依据：这一行来自 `cordis.patch.yml` 的 `insert` 条目 —— 只有当包的 `dsh.bundle.patch`
被正确读取、`name` 能在 profile 的 `node_modules` 里解析到本包时，组合后的树才会出现它。
`--dump-config` 不挂载插件，所以它证明的是「包与 patch 的形状被宿主接受」，不是「插件运行时行为正确」。

### 3.2 未执行项与收口人

| 未执行项 | 收口人 | 补齐方式 |
| --- | --- | --- |
| web 应用真启动 + 客户端 bundle 在浏览器里被 `__ModuleLoader__` 装载 | 客户端实现者 | 有桌面/浏览器环境时跑 `dsh --profile <tmp> web`，看控制台无报错、插件出现在设置页 |
| 真实模型流式优化 | 引擎适配实现者 | 配好 provider 后跑一次 optimize，记录 provider/model/耗时/是否产出正文 |

两项都在 M1 的冒烟 checklist 里（`docs/dev/test-plan.md`，D11 落盘），不在 M0 的验收范围。

## 4. 为什么「未执行」也算一条

矩阵的价值在于**不撒谎**：把「没测」写成「通过」，会让后续版本在真正出问题时失去对比基线。
本文件宁可保留空结论，也不给一个没跑过的绿勾。M1 起 CI 只校验格式（四列、结论取值合法），
不代替人工实测。
