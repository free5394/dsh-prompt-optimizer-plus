# 开发环境与本地验证（dev setup）

目标：任何人 clone 仓库后，按本文件能在一次会话内跑通 `pnpm verify`，并能在**不污染宿主
profile、不污染仓库**的前提下做一次 boot 冒烟。本文件是 AC-0001-13 / AC-0001-14 的落点。

## 1. 前置

| 项 | 要求 | 说明 |
| --- | --- | --- |
| Node | `>= 22` | 包声明的运行范围；工具链实际要求 22.18+（tsdown 的 engines 为 `^22.18 \|\| ^24.11 \|\| >=26`） |
| pnpm | `12.x` | `packageManager` 字段钉死 `pnpm@12.23.0`，`corepack` 或用同版本 |
| dsh | `0.2.2-rc.5` | 冒烟用；包的 `engines.dsh` 为 `>=0.2.2-rc.5 <0.3.0` |
| git | 任意近期版本 | 仓库使用 sha256 对象格式，不影响命令 |

## 2. 首次安装

```bash
pnpm install --frozen-lockfile
pnpm build          # 先产出 dist/，冒烟与 pack 检查都依赖它
```

`pnpm-lock.yaml` 已入库，`--frozen-lockfile` 必须通过（AC-0001-40）。

### 沙箱/受限环境：把缓存与运行态目录指到可写位置

在只读家目录或容器里（本仓库的开发环境就是这种），`npm`/`pnpm` 默认写
`~/.npm`、`~/.local/state/pnpm`、`/run/user/<uid>`，会直接失败。表现与修法：

- `npm error errno EROFS ... open '/root/.npm/_cacache/...'`
  → `export npm_config_cache=$PWD/.scratch/npm-cache`
- `ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK: Failed to open the store operation lock at
  "pnpm-store-operation-locks": Read-only file system`
  → pnpm 12 把 store 操作锁放在 `XDG_RUNTIME_DIR`（默认 `/run/user/<uid>`）。
  设 `export XDG_RUNTIME_DIR=$PWD/.scratch/xdg-runtime && chmod 700 $_`。
  只设 `--store-dir` 与 `--state-dir` **不能**解决这一条。

一次到位的环境变量（含 pnpm store 位置）：

```bash
export XDG_RUNTIME_DIR=$PWD/.scratch/xdg-runtime
export XDG_CACHE_HOME=$PWD/.scratch/xdg-cache
export XDG_CONFIG_HOME=$PWD/.scratch/xdg-config
export XDG_DATA_HOME=$PWD/.scratch/xdg-data
export XDG_STATE_HOME=$PWD/.scratch/xdg-state
export npm_config_cache=$PWD/.scratch/npm-cache
mkdir -p "$XDG_RUNTIME_DIR" && chmod 700 "$XDG_RUNTIME_DIR"
pnpm install --frozen-lockfile --store-dir "$PWD/.scratch/pnpm-store"
```

这些都落在 `.scratch/`（已在 `.gitignore`），不会进仓库。

## 3. 命令

| 命令 | 做什么 | 何时用 |
| --- | --- | --- |
| `pnpm build` | tsdown 双产物：`dist/host/index.js` + `.d.ts`、`dist/client/client.js` | 改代码后、冒烟前 |
| `pnpm typecheck` | `tsc --noEmit`，覆盖 `src/`、`contracts/`、`tests/`、构建配置 | 每次改契约 |
| `pnpm lint` | oxlint，要求 0 warning 0 error | 提交前 |
| `pnpm test` | vitest 两个 project：`node`（契约与脚本）与 `client`（jsdom） | 提交前 |
| `pnpm check:size` | 客户端 bundle 的 gzip **相对基线增量** < 60 KiB（口径与复算见 [client-size.md](client-size.md)），需先 build | 改客户端后 |
| `pnpm check:vendor` | 校验 `UPSTREAM.json` 自洽 + vendor 正文指纹（离线，CI 就跑这条） | 改 vendor 前后 |
| `node scripts/sync-upstream.mjs --check --from .scratch/prompt-optimizer` | 额外对着上游检出逐字节核对清单（pnpm 会把 `--from` 当自己的参数，所以直调脚本） | 怀疑清单被改过 |
| `pnpm sync-manifest` | 按 `.scratch/prompt-optimizer` 重算指纹（幂等） | 升级上游后（只在有检出时） |
| `pnpm check:licenses` | 门 5：生产依赖许可白名单（`pnpm licenses list --prod`） | 提交前 |
| `pnpm check:contracts` | 门 6：`docs/dev/contracts.md` 与契约源零 diff | 改 `contracts/` 后 |
| `pnpm verify` | 六道门串跑（lint → typecheck → test → build → check:size → check:vendor → check:licenses → check:contracts） | 提交前一次过 |

`pnpm sync-manifest` 依赖一份上游检出目录；默认路径是 `.scratch/prompt-optimizer`
（不入库）。没有它时用显式路径：

```bash
git clone --depth 1 https://github.com/linshenkx/prompt-optimizer .scratch/prompt-optimizer
node scripts/sync-upstream.mjs --manifest --from .scratch/prompt-optimizer
node scripts/sync-upstream.mjs --update   --from .scratch/prompt-optimizer   # 同时刷新 commit 头
```

## 4. 六道门（本地 ↔ CI 对应关系）

CI 定义在 `.github/workflows/ci.yml`，与本地命令一一对应：

| # | 门 | 本地命令 | M0 状态 |
| --- | --- | --- | --- |
| 1 | 代码风格 | `pnpm lint` | 生效（0 warning 0 error） |
| 2 | 类型与行为 | `pnpm typecheck && pnpm test` | 生效（node + jsdom 双 project） |
| 3 | vendor 指纹 | `pnpm check:vendor` | 生效；正文按规格 0002 的实现前置引入后，自动变成真正的逐字节门 |
| 4 | 构建与客户端体积 | `pnpm build && pnpm check:size` | 生效（增量 = gzip − 基线，`>= 61440` 判红；口径见 [client-size.md](client-size.md)） |
| 5 | 依赖许可白名单 | `pnpm check:licenses` | 生效：生产依赖 4 个，均 MIT |
| 6 | 契约文档一致性 | `pnpm check:contracts` | 生效：与 `contracts/` 零 diff |

门 5、6 在 M1 已换成真实命令：`scripts/check-licenses.mjs` 与
`scripts/gen-contracts-doc.mjs --check`，CI 里不再有 `continue-on-error` 的占位步骤。

## 5. 临时 profile 冒烟（隔离）

原则：**只在 `.scratch/` 下动磁盘，只装进一次性 profile**。绝不动 `~/.dsh/profiles`
里的日常 profile。

```bash
export DSH_HOME=$PWD/.scratch/dsh-home          # 一次性 DSH 家目录
PROFILE=po-smoke

# 1) 从出厂模板建 profile —— 空模板没有 web app，启动时会静默无事发生
dsh --profile "$PROFILE" --from-default-profile web --dump-config > /dev/null

# 2) 装本地包（走 pnpm，forward 给 profile 目录）
dsh plugin --profile "$PROFILE" add "$PWD"

# 3) 校验插件行已被组合进 profile 树（不启动服务、不需要模型凭据）
dsh --profile "$PROFILE" --dump-config | grep -n prompt-optimizer-plus

# 4) 真正启动：app 参数直接跟在 profile 后面，没有 web 子命令
dsh --profile "$PROFILE" --port 3099 --host 127.0.0.1
# → dsh web: http://127.0.0.1:3099/?token=<token>
# 带 token 访问才不是 401；直接访问会被拒，这是预期行为
```

判据：日志里只有那一行 URL，`error` / `warn` 计数为 0；带 token 跟随重定向首页返回 200。
写成 `dsh --profile <p> web` 会得到 `error: too many arguments`，别踩。

冒烟结论（含日期、组合、结论、证据链接）写进 `docs/dev/compat-matrix.md`，
不写「通过」以外的猜测词。缺真实模型凭据时，模型调用一律记「未执行」。

清理：

```bash
rm -rf .scratch/dsh-home .scratch/po-smoke*
git status --short      # 必须干净；冒烟产物不进仓库
```

## 6. 目录与产物

```text
dist/                     构建产物（不入库，files 白名单里的 "dist" 用于发布）
src/host/  src/client/    两半区源码，自有文件带 SPDX 头
contracts/                契约源四模块，零运行时依赖
scripts/                  sync-upstream.mjs 等构建/同步脚本
tests/unit/ tests/client/ 两个 vitest project 的用例
locale/                   界面文案 zh / en
vendor/prompt-optimizer/  UPSTREAM.json（正文由规格 0002 的实现前置引入）
.scratch/                 所有本机临时物：上游检出、缓存、一次性 profile（不入库）
```

## 7. 常见故障

- **`pnpm build` 产出 `.mjs`/`.d.mts`**：说明 `outExtensions` 被改动。包是
  `type: module`，默认后缀与 `exports` 声明的 `.js`/`.d.ts` 不一致会导致装包后解析失败。
- **客户端产物缺 `window.__ModuleLoader__.load` 外壳**：检查 `tsdown.config.ts` 的
  banner/footer 是否还在；客户端必须走 CJS 形态，ESM 产物进不了 DSH 的模块容器。
- **`check:vendor` 报「清单不合法：commit 不是 40–64 位小写十六进制」**：`UPSTREAM.json`
  里写了分支名。清单只接受具体 commit，避免上游移动导致「同一清单两种内容」。
- **`check:vendor` 报漂移但 vendor 内没有正文**：正常。M0 的 vendor 只有清单，
  漂移只会来自清单自身被手改；用 `pnpm sync-manifest` 重算后复查 `git diff`。
- **CI 在「取出仓库」一步红，报 `mismatched algorithms: client sha1; server sha256`**：
  本仓库用 SHA-256 对象格式，而 `actions/checkout@v4` 的 `git init` 只建 sha1 仓库。
  `ci.yml` 已锁 `checkout@v7`（`actions/checkout#2439` 修了 init），不要降回 v4；
  同时它显式 `ref` 到分支名，避免退回按 pull_request 合并提交 SHA 直取——那种取法在
  sha256 仓库上会报 `couldn't find remote ref <64 位 sha>`。
- **`git push -u origin HEAD:refs/heads/<分支>` 之后本地 main 的跟踪变了**：`-u` 会把
  当前分支的上游设成被推的目标。用 `git branch --unset-upstream main` 再
  `git branch --set-upstream-to=origin/main main` 改回来。
