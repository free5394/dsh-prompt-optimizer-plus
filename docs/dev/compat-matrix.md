# 兼容矩阵（compatibility matrix）

记录本插件在具体 dsh 版本与运行组合下的实测结论。`package.json` 的
`dsh.compatibility.dshReleases` 与本文件同源：这里没写「通过」的组合，不得在清单里标成兼容。

## 1. 写法约定

- 每行四列：**版本 / 组合 / 结论 / 证据**（规格 0001 §3.6，列序与列名固定）。
- 结论只允许三种取值：**通过 / 不通过 / 未执行**。缺凭据、缺环境、只跑了半条链路，一律写「未执行」。
- 「通过」只由实测产生，不由推理产生；同一版本每次重测都新增一行，不覆盖旧行。
- 证据优先给可点开的链接（CI 运行、issue 评论）；本机实测给命令与关键输出。

## 2. 矩阵

| 版本 | 组合 | 结论 | 证据 |
| --- | --- | --- | --- |
| `0.2.2-rc.5` | node `24.22.3` / pnpm `12.23.0` / 一次性 profile `po-smoke`（空模板）/ 本包 `0.0.1` / `DSH_HOME` 隔离在 `.scratch/dsh-home` | 通过 | 2026-12-03：`dsh plugin --profile po-smoke add "$PWD"` 装包成功；`dsh --profile po-smoke --dump-config` 退出 0，第 372–374 行为 `# == dsh-prompt-optimizer-plus` / `- id: prompt-optimizer-plus` / `name: dsh-prompt-optimizer-plus`（bundle patch 已组合，见 §3.1） |
| `0.2.2-rc.5` | node `24.22.3` / 一次性 profile `po-web`（`--from-default-profile web` 出厂模板）/ 本包 `0.0.1` 以 link 装入 / 端口 `3099` | 通过 | 2026-12-03：启动 4 s 就绪，日志仅一行 `dsh web: http://127.0.0.1:3099/?token=…`，`error`、`warn` 计数为 0；带 token 跟随重定向取首页 HTTP 200、41551 字节；首页启动载荷中出现 `prompt-optimizer-plus` 一次（客户端插件已登记，见 §3.2） |
| `0.2.2-rc.5` | 同上 + 在浏览器里看输入框旁是否真的出现按钮、点开是否真的出面板 | 未执行 | 本机无浏览器与图形环境，只验到「启动无错、插件已登记」，没有验到渲染（见 §3.3） |
| `0.2.2-rc.5` | 同上 + 真实模型路由（`ctx.llm.stream` 流式优化） | 未执行 | 隔离 `DSH_HOME` 无 provider 凭据：请求已走到 `ctx.llm.stream`，上游返回 5xx 拒绝，未取到正文（见 §3.4）；有凭据环境按 §3.3 第二行补测 |
| `0.2.2-rc.5` | node `24.22.3` / 一次性 profile `po-smoke`（`--from-default-profile web`）/ 本包 `0.0.1` / 端口 `3099` / `DSH_HOME` 隔离在 `.scratch/dsh-home` | 通过 | 2026-12-03：带会话 Cookie `GET /prompt-optimizer-plus/templates` 返回 200 `application/json`（真实目录 14 个模板，首条 `analytical-optimize`）；`POST /prompt-optimizer-plus/optimize` 返回 200 `application/x-ndjson`，事件序列 `ready` → `meta`（`provider=deepseek-official`、`model=deepseek-flash`、`route.source=default`）→ `error E_UPSTREAM_5XX`；请求体带 `provider` 返回 403；无 Cookie 返回 401（见 §3.4） |
| `0.2.2-rc.5` | 同上 + 真实模型路由（默认 `DSH_HOME` 的已登录 provider，一次性 profile `po-model-smoke`） | 通过 | 2026-12-04：`optimize` 返回 `ready` → `meta`（`deepseek-official` / `deepseek-flash` / `route.source=default`）→ `delta`（805 字）→ `done`（`promptTokens:706`、`completionTokens:530`、`elapsedMs:3021`）；`done.text` 非空（见 §3.6） |
| `0.2.2-rc.5` | 同上 + 在飞取消（长任务 0.35 s 后 `POST /prompt-optimizer-plus/cancel {}`） | 通过 | 2026-12-04：`cancel` 返回 204；同一流内 `ready` → `meta` → `error E_CANCELLED`，无 `done`（见 §3.6） |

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

### 3.2 真启动（`0.2.2-rc.5`，2026-12-03）

```bash
export DSH_HOME=$PWD/.scratch/dsh-home
dsh --profile po-web --from-default-profile web --dump-config > /dev/null   # 建 profile
dsh plugin --profile po-web add "$PWD" --store-dir "$PWD/.scratch/pnpm-store"
dsh --profile po-web --port 3099 --host 127.0.0.1 < /dev/null > .scratch/boot.log 2>&1 &
# → 4 s 后日志出现：dsh web: http://127.0.0.1:3099/?token=<43 字符>
# → 带 token 跟随重定向：HTTP 200，index.html 41551 字节
# → index.html 内 prompt-optimizer-plus 出现 1 次
# → 日志内 error|warn 匹配 0 行
```

两个容易踩的坑，记在这里省下一次排查：

1. **App 不接受 `web` 子命令**。`dsh --profile <p> web` 会报
   `error: too many arguments. Expected 0 arguments but got 1: web.`；
   app 参数直接跟在 profile 后面。
2. **空模板 profile 启动不了**。`dsh plugin add` 默认初始化出的 profile 没有 web app，
   启动时静默无事发生（既不监听端口，也不打日志）。要验启动必须先用
   `--from-default-profile web` 从出厂模板重建 profile。

### 3.3 未执行项与收口人

| 未执行项 | 收口人 | 补齐方式 |
| --- | --- | --- |
| 浏览器内渲染：按钮出现在 `conversation.input.right`、面板在 `conversation.input.dock` | 客户端实现者 | 有图形环境时打开一次，确认两处槽位都在，截图留证 |
| 真实模型路由（`ready → meta → delta… → done`、`done.text` 非空、`POST /cancel` 得 `E_CANCELLED`） | 交付（2026-12-04 **已收口**，见 §3.6） | 隔离 `DSH_HOME` 无凭据那次记在 §3.5；改用默认 `DSH_HOME` 的已登录 provider 后全部通过：`done.text` 805 字、`usage` 706/530、`elapsedMs` 3021、取消得 `E_CANCELLED` |

两项都在 M1 的冒烟 checklist 里（`docs/dev/test-plan.md`，D11 落盘），不在 M0 的验收范围。§3.6 之后，
只剩浏览器内渲染一项待有图形环境时补。

### 3.4 `apply()` 接线（`0.2.2-rc.5`，2026-12-03）

```bash
export DSH_HOME=$PWD/.scratch/dsh-home
dsh --profile po-smoke --from-default-profile web --dump-config > /dev/null
dsh plugin --profile po-smoke add "$PWD"
dsh --profile po-smoke --dump-config | grep -n -A2 prompt-optimizer-plus
dsh --profile po-smoke --port 3099 --host 127.0.0.1
# → 启动日志仅一行 URL，error/warn 计数 0
# → 带 token 跟随重定向：首页 HTTP 200、41584 字节
# → GET /prompt-optimizer-plus/templates（带 Cookie）：200 application/json，14 个模板
# → POST /prompt-optimizer-plus/optimize（带 Cookie）：
#     {"type":"ready"}
#     {"type":"meta","provider":"deepseek-official","model":"deepseek-flash","route":{"source":"default"}}
#     {"type":"error","code":"E_UPSTREAM_5XX","message":"模型服务暂时不可用。"}
# → POST 同路由带 "provider"/"model"：403
# → GET /prompt-optimizer-plus/templates 不带 Cookie：401
```

判定依据：`templates` 200 证明 `apply()` 拿到了 `ctx.webServer` 并完成三条路由注册；`optimize` 的
`meta` 事件证明默认模型来自 `ctx.agentDefaultModel.currentSelection()`、请求已走到 `ctx.llm.stream`；
`E_UPSTREAM_5XX` 是隔离 `DSH_HOME` 下 provider 未登录导致的真实上游拒绝，不是接线错误。真实模型
产出正文仍需有凭据的环境补测（§3.3 第二行）。

### 3.5 真实模型路由：未执行（`0.2.2-rc.5`，2026-12-04）

```bash
export DSH_HOME=$PWD/.scratch/po-model-smoke/dsh-home
export XDG_RUNTIME_DIR=$PWD/.scratch/po-model-smoke/run   # pnpm store 锁默认落在只读的 /run/user/0
dsh --profile po-model-smoke --from-default-profile web --dump-config > /dev/null
# 本会话沙箱下 `dsh plugin add` 的 pnpm store 锁打不开（/run/user/0 只读），改用 pnpm add 装本地包，
# 再把它补进 profile 的 dsh.profile.bundles（效果等价：--dump-config 可见该插件层）
dsh --profile po-model-smoke --port 3099 --host 127.0.0.1
# → 带 token 跟随重定向：首页 HTTP 200
# → GET /prompt-optimizer-plus/templates（带 Cookie）：200
# → POST /prompt-optimizer-plus/optimize（带 Cookie，includeContext=false，中文草稿）：
#     HTTP/1.1 200 OK，content-type: application/x-ndjson
#     {"type":"ready"}
#     {"type":"meta","provider":"deepseek-official","model":"deepseek-flash","route":{"source":"default"}}
#     {"type":"error","code":"E_UPSTREAM_5XX","message":"模型服务暂时不可用。"}
```

结论：**未执行**。隔离 `DSH_HOME` 没有 provider 凭据，`meta` 之后立即 `E_UPSTREAM_5XX`，拿不到
`delta` / `done`；`POST /cancel` 没有在飞请求可取消。默认 `~/.dsh` 的登录态在本会话不可用：沙箱把
工作区外路径挂成只读，对 `~/.dsh` 的写入探针返回 `EROFS`，既不能建一次性 profile，也不允许读取
凭据文件。真实正文、耗时与取消路径留待有凭据且可写默认 home 的环境补测。临时 profile、日志、
cookie jar 与 pnpm store 已删除，工作树无残留。

### 3.6 真实模型路由：通过（`0.2.2-rc.5`，2026-12-04）

§3.5 缺的是凭据，不是链路。改用默认 `DSH_HOME`（`~/.dsh`，provider 已登录）后，只新增一个一次性
profile 目录，未读取也未改写任何凭据文件：

```bash
export DSH_HOME=$HOME/.dsh
dsh --profile po-model-smoke --from-default-profile web --dump-config > /dev/null
dsh plugin --profile po-model-smoke add "$PWD"
# → + dsh-prompt-optimizer-plus <- ../../../workspaces/dsh-prompt-optimizer-plus
dsh --profile po-model-smoke --port 3099 --host 127.0.0.1
# → 日志仅一行：dsh web: http://127.0.0.1:3099/?token=…
```

带会话 Cookie 的实测：

| 请求 | 结果 |
| --- | --- |
| 首页（跟随重定向） | 200，41584 字节 |
| `GET /prompt-optimizer-plus/templates` | 200 `application/json`，14 个模板 |
| `POST /prompt-optimizer-plus/optimize`（中文草稿，`includeContext:false`） | 200 `application/x-ndjson`：`ready` → `meta`（`deepseek-official` / `deepseek-flash` / `route.source=default`）→ `delta`（805 字）→ `done`（`promptTokens:706`、`completionTokens:530`、`elapsedMs:3021`） |
| 长任务（3000 字 PRD 草稿）发出 0.35 s 后 `POST /prompt-optimizer-plus/cancel {}` | `cancel` 204；同一流内 `ready` → `meta` → `error E_CANCELLED`，无 `done` |

判定依据：`done.text` 非空证明正文真的从 provider 流回；`usage` 与 `elapsedMs` 有值证明计量透传；
`E_CANCELLED` 出现在 `meta` 之后、`done` 之前，证明取消命中的是在飞条目，而不是本地兜底或首事件
特判。临时 profile 已整体移出 `~/.dsh/profiles`（留在 `/tmp/po-model-smoke-profile-removed` 供复查），
默认 `web` profile 未被写入，3099 端口已释放。

## 4. 为什么「未执行」也算一条

矩阵的价值在于**不撒谎**：把「没测」写成「通过」，会让后续版本在真正出问题时失去对比基线。
本文件宁可保留空结论，也不给一个没跑过的绿勾。M1 起 CI 只校验格式（四列、结论取值合法），
不代替人工实测。
