# Issue 跟踪器：GitHub

本仓库的 issue 存放在 GitHub Issues 中，所有操作统一走 `gh` CLI。**规格正文不放这里**，
规格是仓库内 `specs/` 下的文件——见下文「规格正文不进 issue」。

## 约定

- **创建 issue**：`gh issue create --title "..." --body "..."`；多行正文用 heredoc。
- **读取 issue**：`gh issue view <number> --json number,title,body,labels,comments`。
- **列出 issue**：`gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'`，按需加 `--label`、`--state` 过滤。
- **把 issue 设为父 issue 的子 issue**：`gh issue create --parent <parent> ...`，或事后
  `gh issue edit <parent> --add-sub-issue <child>`（`gh` 2.94+）。更老的 `gh` 用
  `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`
  （database id，见下方**阻塞**）。若 sub-issue 不可用，在子 issue 正文顶部写 `Part of #<parent>`。
- **阻塞**：优先用 GitHub 原生 issue 依赖（UI 可见的规范表示）。添加边：
  `gh issue create --blocked-by <n>,<n> ...` 或 `gh issue edit <child> --add-blocked-by <blocker>`
  （`gh` 2.94+）。更老的 `gh` 用
  `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`，
  其中 `<blocker-db-id>` 是阻塞方的数字 database id（`gh api repos/<owner>/<repo>/issues/<n> --jq .id`，
  不是 `#number`，也不是 `node_id`）。依赖功能不可用时，退化为在子 issue 正文顶部写
  `Blocked by: #<n>, #<n>`。所有阻塞方关闭后，该 ticket 才算解锁。
- **统计未关闭阻塞方**：`gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by`
  （只算未关闭的，0 表示可以开始）。`gh issue view <n> --json blockedBy` 会连已关闭的阻塞方一起列出，
  需要过滤：`--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`。
- **评论**：`gh issue comment <number> --body "..."`。
- **加/移除标签**：`gh issue edit <number> --add-label "..."` / `--remove-label "..."`。
- **关闭**：先用 `gh issue comment <number> --body "..."` 说明原因，再 `gh issue close <number>`。
  对已关闭的 issue 执行 `gh issue close --comment` 会丢掉评论但仍然返回 0。

仓库从 `git remote -v` 推断；在克隆目录内运行时 `gh` 会自动识别。

只往用户自己的仓库提 issue。绝不往 `mattpocock/skills`（技能来源仓库）提，除非用户拥有它。
在 fork 中 `gh` 可能默认指向上游父仓库，所以每个会话第一次 `gh issue create` 之前，先确认目标：
`gh repo view --json nameWithOwner`，若不是用户自己的仓库就跟用户确认。

## 规格正文不进 issue

issue 只承载执行状态与评审记录：谁在做、做到哪、为什么关、评审结论。规格正文（目标、范围、
契约、验收标准）是仓库内 `specs/` 下的文件，理由是它会被反复修订，而修订必须可 diff、可评审、
可被 agent 离线读取。

- **规格文件**：`specs/NNNN-<slug>/spec.md`，固定八节，模板 `specs/TEMPLATE.md`；
  切片与就绪门的定义见 `GLOSSARY.md`。
- **绑定**：issue 标题前缀写规格序号（如 `[0003] 信任栅栏`），正文首行写
  `Spec: specs/0003-host-routes/spec.md`。
- **关闭条件**：必须引用对应的 AC id（如 `AC-0003-05`），并在评论里给出验证证据。
  没有 AC id 的 issue 不允许关闭。
- **要改规格**：改规格文件并提 PR，不要在 issue 评论里改口；issue 里只留一条
  「因 X 改规格」的指针。

## PR 作为分诊入口

**PR 作为需求入口：否。**（若本仓库把外部 PR 当作需求，改成 `是`；`/triage` 会读取这个开关。）

设为 `是` 时，PR 与 issue 走同一套标签与状态，命令换成 `gh pr` 等价物：

- **读取 PR**：`gh pr view <number>`，再看 `gh pr view <number> --comments`（非 TTY 下
  `--comments` 只打印评论、不含正文），diff 用 `gh pr diff <number>`。
- **列出待分诊的外部 PR**：
  `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`。
- **评论 / 打标签 / 关闭**：`gh pr comment`、`gh pr edit --add-label`/`--remove-label`、`gh pr close`。

GitHub 的 issue 与 PR 共用一个编号空间，所以裸写 `#42` 可能指两者之一：
先用 `gh pr view 42` 解析，失败再退回 `gh issue view 42`。

## 技能说「发布到 issue tracker」时

创建一条 GitHub issue。

## 技能说「取出对应 ticket」时

按上面的**读取 issue**操作。

## Wayfinding 操作

供 `/wayfinder` 使用。**地图**是一条带子 issue 的 issue，子 issue 即工单。

- **地图**：一条打 `wayfinder:map` 标签的 issue，正文承载 Notes / Decisions so far / Fog 三段。
  `gh issue create --label wayfinder:map`。
- **子工单**：作为 GitHub sub-issue 挂到地图上（见**把 issue 设为父 issue 的子 issue**）。sub-issue
  不可用时，把子工单放进地图正文的任务列表，并在子工单正文顶部写 `Part of #<map>`。
  标签用 `wayfinder:<type>`（`research`/`prototype`/`grilling`/`task`）。一旦认领，把工单 assign 给执行者。
- **阻塞**：见**约定**里的**阻塞**。
- **前沿查询**：列出地图下未关闭的子工单（`gh issue list --state open`，范围限该地图的 sub-issue
  或任务列表），剔除有未关闭阻塞方的（见**统计未关闭阻塞方**，或正文 `Blocked by` 行里未关闭的
  issue）以及已被 assign 的；按地图中的顺序，第一个即前沿。
- **认领**：`gh issue edit <n> --add-assignee @me`，这是本会话的第一次写操作。
- **结案**：`gh issue comment <n> --body "<答案>"`，然后 `gh issue close <n>`，再把一条
  上下文指针（要点 + 链接）追加到地图的 Decisions so far。
