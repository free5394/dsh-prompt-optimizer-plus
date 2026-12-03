# 域文档（Domain Docs）

工程类技能在探索代码库时应如何消费本仓库的域文档。

**本仓库的布局：single-context。** 一个仓库共用一份根目录的 `GLOSSARY.md`，架构决定放在
`docs/adr/`；不使用 `GLOSSARY-MAP.md`，也不按子项目拆分各自的 glossary。

## 探索之前先读这些

- **`GLOSSARY.md`**（仓库根目录）：项目术语表。
- **`docs/adr/`**：读取与待改动区域相关的 ADR。

这些文件不存在时**静默继续**。不要提示缺失，也不要提前建议创建它们。`/domain-modeling` 技能
（经由 `/grill-with-docs` 与 `/improve-codebase-architecture` 到达）会在术语或决策真正确定时按需创建。

## 文件结构

```
/
├── GLOSSARY.md
├── docs/
│   ├── adr/
│   │   ├── 0001-example-decision.md
│   │   └── 0002-another-decision.md
│   └── agents/          ← 本文件所在目录
└── src/
```

本仓库暂不采用 multi-context（根 `GLOSSARY-MAP.md` 指向各 context 的 `GLOSSARY.md`，
并为每个 context 单独存放 `docs/adr/`）。若将来出现真正的多包结构，再切换布局并更新本文件。

## 使用术语表的词汇

当输出中出现领域概念（issue 标题、重构提议、假设、测试名），使用 `GLOSSARY.md` 里定义的词汇，
不要漂移到术语表明确避免的同义词。

若需要的概念还不在术语表里，那是个信号：要么你在发明项目不用的语言（重新考虑），
要么确实存在空白（记下来交给 `/domain-modeling`）。

## 撞到 ADR 冲突时

若你的输出与既有 ADR 相矛盾，显式指出，而不是悄悄覆盖：

> _与 ADR-0007（事件溯源订单）冲突，但值得重开，因为……_
