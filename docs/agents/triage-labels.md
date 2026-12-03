# 分诊标签

技能用五个规范分诊角色说话。本文件把这些角色映射到本仓库 issue tracker 里实际使用的标签字符串。

| 上游技能中的标签 | 本仓库实际标签 | 含义 |
| --- | --- | --- |
| `needs-triage` | `needs-triage` | 维护者需要评估这条 issue |
| `needs-info` | `needs-info` | 等待报告者补充信息 |
| `ready-for-agent` | `ready-for-agent` | 规格完整，可直接交给 AFK Agent 执行 |
| `ready-for-human` | `ready-for-human` | 需要人工实现 |
| `wontfix` | `wontfix` | 不会处理 |

技能提到某个角色时（例如「打上 AFK-ready 分诊标签」），就使用上表对应列中的标签字符串。

若要改用别的词汇（例如用 `bug:triage` 代替 `needs-triage`），改「本仓库实际标签」这一列即可，
但要在 GitHub 上同步建好对应的标签。
