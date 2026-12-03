# dsh-prompt-optimizer-plus

DSH（DeepSeek Harness）提示词优化相关工作的仓库，当前处于初始化阶段。

> 项目目标与适用范围待补充。

## 当前内容

仓库目前只包含三份跨编辑器、跨平台的工程约定文件：

| 文件 | 作用 |
| --- | --- |
| `.gitignore` | 忽略系统/编辑器/日志/密钥/依赖/构建产物/覆盖率等文件 |
| `.gitattributes` | 文本统一 LF；二进制禁用转换与文本 diff；Win 脚本保留 CRLF |
| `.editorconfig` | 统一 UTF-8、LF、两空格缩进、末尾换行与行宽 100 |

## 工程约定

- 换行符：源文件与文档统一 LF；Windows 脚本（`.bat`、`.cmd`、`.ps1`）保留 CRLF
- 编码：UTF-8，不带 BOM
- 缩进：两空格；`Makefile` 使用制表符
- 行宽：不超过 100 字符
- 提交信息：`<type>(<scope>): <summary>`，正文与说明使用简体中文；类型取
  `feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、
  `chore`、`revert`

## 仓库格式

本仓库使用 SHA-256 对象格式（`git init --object-format=sha256`），
克隆与协作需要 git ≥ 2.29。

## 待补充

- [ ] 项目目标与背景
- [ ] 安装与使用方式
- [ ] 目录结构说明
- [ ] 许可证
