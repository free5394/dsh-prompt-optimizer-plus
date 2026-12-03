# 仓库 Agent 约定

本文件是本仓库的 Agent 协作约定入口，供各类工程技能读取。

## Agent skills

### Issue tracker

Issue 只承载执行状态与评审记录（谁在做、做到哪、为什么关），用 `gh` CLI 操作；**规格正文不进 issue**。
详见 `docs/agents/issue-tracker.md`。

### Specs

规格载体是仓库内 `specs/` 下的文件：一份规格一个目录（`specs/NNNN-<slug>/spec.md`），固定八节，
模板见 `specs/TEMPLATE.md`。验收标准用 AC id 四列表；规格切片与就绪门的定义见 `GLOSSARY.md`。

### Triage labels

分诊使用五个规范角色标签，标签字符串与角色同名。详见 `docs/agents/triage-labels.md`。

### Domain docs

布局为 single-context：根目录一份 `GLOSSARY.md`，架构决定放 `docs/adr/`。详见 `docs/agents/domain.md`。
