# dsh-prompt-optimizer-plus

DSH（DeepSeek Harness）提示词优化相关工作的仓库，当前处于初始化阶段。

> 项目目标与适用范围待补充。

## 当前内容

工程约定文件：

| 文件 | 作用 |
| --- | --- |
| `.gitignore` | 忽略系统/编辑器/日志/密钥/依赖/构建产物/覆盖率等文件 |
| `.gitattributes` | 文本统一 LF；二进制禁用转换与文本 diff；Win 脚本保留 CRLF |
| `.editorconfig` | 统一 UTF-8、LF、两空格缩进、末尾换行与行宽 100 |

设计文档：

| 文件 | 作用 |
| --- | --- |
| `docs/dev/prd.md` | 产品需求文档（v1.1）：功能需求、架构、协议、验收标准 |
| `docs/dev/vendor-manifest.md` | vendor 清单与文件指纹，M0 第一交付物 |
| `GLOSSARY.md` | 项目术语表 |

## 工程约定

- 换行符：源文件与文档统一 LF；Windows 脚本（`.bat`、`.cmd`、`.ps1`）保留 CRLF
- 编码：UTF-8，不带 BOM
- 缩进：两空格；`Makefile` 使用制表符
- 行宽：不超过 100 字符
- 提交信息：`<type>(<scope>): <summary>`，正文与说明使用简体中文；类型取
  `feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、
  `chore`、`revert`

## 数据落盘与隐私

- **插件自身零落盘**：不持久化草稿、优化结果与会话上下文，不向任何第三方上报使用数据。
- 优化结果只有在你点「替换」后才写回草稿；写回后的草稿由宿主（DeepSeek Harness）的草稿持久化机制保存，属于宿主行为，不在插件的数据范围内。
- 撤回栈只在浏览器 `sessionStorage` 里保留最近 10 次替换前的草稿，10 分钟后失效；插件不写磁盘。
- 携带会话上下文时，只有当前会话所用 provider 会收到；改用其他 provider 需显式勾选并确认外发范围。

## 仓库格式

本仓库使用 SHA-256 对象格式（`git init --object-format=sha256`），
克隆与协作需要 git ≥ 2.29。

## 待补充

- [ ] 项目目标与背景（初稿见 `docs/dev/prd.md` §1）
- [ ] 安装与使用方式
- [ ] 目录结构说明
- [ ] 许可证
