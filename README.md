# dsh-prompt-optimizer-plus

给 DSH（DeepSeek Harness）的提示词优化插件：在 composer（输入框）里点一下，把草稿优化成更完整、
更明确的提示词，结果显示在输入框下方，替换与否由你决定。

模板正文来自 [linshenkx/prompt-optimizer](https://github.com/linshenkx/prompt-optimizer)，按锁定 commit
逐字 vendor 并保留原许可；插件自身不落盘草稿与结果，零遥测。详见 `docs/dev/prd.md`。

## 安装

本地开发与验证用路径安装（当前唯一可用方式，包尚未发布到 npm）：

```bash
dsh --profile <profile> --from-default-profile web   # 空模板 profile 不含 web app，先建
dsh plugin --profile <profile> add /path/to/dsh-prompt-optimizer-plus
dsh --profile <profile> --port 3099
```

`<profile>` 换成一个独立的 profile 名，不要装进日常在用的 profile——冒烟要能随时整个删掉重来。
app 参数直接跟在 profile 后面，写成 `dsh --profile <profile> web` 会报 `too many arguments`。
完整流程（临时 profile 创建、清理、日志位置）见 `docs/dev/dev-setup.md`。

发布后：

```bash
dsh plugin --profile <profile> add dsh-prompt-optimizer-plus
```

> 首个可安装版本是 `0.1.0` 及以后。`0.0.x` 是内部态，不打 tag、不发布；见 `CHANGELOG.md`。

## 使用

1. 在设置页确认模型（默认跟随会话模型，也可指定独立的优化模型与回退模型）。
2. 在输入框右侧点 ✨，草稿开始优化，结果以流式显示在输入框下方。
3. 点「替换」写回草稿，点「复制」只复制不写回，点「丢弃」关闭结果。替换后可以「撤回」。

守卫：草稿为空、超过 20k 字符、只有附件、是命令 chip、或已有请求在飞时，按钮不会发请求，
只在本地给出提示。任何失败路径都不会改动你的草稿。

## 多插件并存

同时装多个提示词优化插件时，每个插件在输入框右侧各占一个按钮，互不覆盖；结果坞各占一行。
按钮文案都叫「优化」时分不清来源，建议只留一个——卸载多余的那个，而不是靠位置记。

## 目录结构

| 路径 | 内容 |
| --- | --- |
| `src/host/` | 宿主侧：路由、信任栅栏、模板编目、编排 |
| `src/client/` | 浏览器侧：按钮、结果坞、撤回条、设置控件 |
| `contracts/` | 契约源（错误码、事件、路由、配置）；形状的唯一落点 |
| `vendor/prompt-optimizer/` | vendor 自上游的模板与处理器，`UPSTREAM.json` 锁指纹 |
| `specs/` | 规格切片，一份规格一个目录，八节固定结构 |
| `docs/adr/` | 架构决定记录 |
| `docs/dev/` | PRD、vendor 清单、契约表、开发环境、测试方案、兼容矩阵、发布 checklist |
| `scripts/` | 指纹同步、门禁脚本 |

## 文档

| 文件 | 作用 |
| --- | --- |
| `docs/dev/prd.md` | 产品需求文档：功能、架构、线协议、验收标准 |
| `docs/dev/contracts.md` | 契约表（由 `contracts/` 生成，勿手改） |
| `docs/dev/vendor-manifest.md` | vendor 清单、逐文件指纹与升级流程 |
| `docs/dev/dev-setup.md` | 本地环境、命令、临时 profile 冒烟 |
| `docs/dev/test-plan.md` | 五层测试入口与真实模型冒烟清单 |
| `docs/dev/compat-matrix.md` | DSH 版本 × 插件版本的实测矩阵 |
| `docs/dev/release-checklist.md` | 发布前逐项核对（AGPL 义务、包内容、npm 步骤） |
| `specs/` | 规格切片与模板 |
| `GLOSSARY.md` | 术语表：同一概念只有一个词 |

## 数据落盘与隐私

- **插件自身零落盘**：不持久化草稿、优化结果与会话上下文，不向任何第三方上报使用数据。
- 优化结果只有在你点「替换」后才写回草稿；写回后的草稿由宿主（DeepSeek Harness）的草稿持久化
  机制保存，属于宿主行为，不在插件的数据范围内。
- 撤回栈只在浏览器 `sessionStorage` 里保留最近 10 次替换前的草稿，10 分钟后失效；插件不写磁盘。
- 携带会话上下文时，只有当前会话所用 provider 会收到；改用其他 provider 需显式勾选并确认外发范围。

## 工程约定

- 换行符：源文件与文档统一 LF；Windows 脚本（`.bat`、`.cmd`、`.ps1`）保留 CRLF
- 编码：UTF-8，不带 BOM
- 缩进：两空格；`Makefile` 使用制表符
- 行宽：不超过 100 字符
- 提交信息：`<type>(<scope>): <summary>`，正文与说明使用简体中文；类型取
  `feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、
  `chore`、`revert`
- 仓库使用 SHA-256 对象格式（`git init --object-format=sha256`），需要 git ≥ 2.29

## 开发

```bash
pnpm install
pnpm verify
```

命令与门的对应关系见 `docs/dev/dev-setup.md` §3–§4。

## 许可证

AGPL-3.0-only。完整条款见 `LICENSE`；内嵌的上游作品、修改说明与源码获取方式见 `NOTICE`。
上游 `prompt-optimizer` 的版权与许可保留在 `vendor/prompt-optimizer/UPSTREAM.json` 与
`docs/dev/vendor-manifest.md`。
