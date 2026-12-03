## 改了什么

<!-- 一句话说明这次变更达成什么，不要写「修改若干文件」。 -->

## 对应的规格与验收标准

<!-- 每条验收标准一行，必须能指回 specs/ 里的 AC id；没有 AC id 的改动说明为什么不需要。 -->

| AC id | 验收标准 | 验证证据（命令或人工项 + 结果） |
| --- | --- | --- |
| AC-0001-xx |  |  |

- 规格文件：`specs/<NNNN-slug>/spec.md`
- 关联 issue：<!-- 没有就写「无」；issue 只记执行状态与评审记录，规格正文不进 issue -->

## 验证

<!-- 贴实际跑过的命令与结果，不要贴「本地测试通过」这种结论。 -->

```
pnpm verify
```

人工项（冒烟、真实模型、浏览器交互）请写清：日期、provider / model、结论、证据链接。

## 影响面

- [ ] 改变对外契约面（`contracts/`、路由、事件、配置键）→ 是否需要新 ADR 或改写既有 ADR
- [ ] 改变 `vendor/` 内容或 `UPSTREAM.json` 指纹 → 已跑 `pnpm check:vendor` 与 `pnpm sync-manifest`
- [ ] 新增运行时依赖 → 是否仍在 `docs/adr/0002-minimal-hard-dependencies.md` 的范围内
- [ ] 触及许可义务（AGPL §5 / §6 / §13）→ `NOTICE` 与 `docs/dev/release-checklist.md` 是否需要同步
- [ ] 改变客户端产物体积 → `pnpm check:size` 的 gzip 数值

## 自查

- [ ] 新增自有源码带 `SPDX-License-Identifier: AGPL-3.0-only` 头；`vendor/` 内文件保持逐字不改
- [ ] 术语与 `GLOSSARY.md` 一致（尤其「草稿」「composer」「回退」「降级」）
- [ ] 文档与实现不矛盾：改了口径的地方，规格、ADR、PRD 同批更新
- [ ] 没有把 `.scratch/` 或本机绝对路径带进提交
