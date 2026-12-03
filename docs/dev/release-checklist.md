# 发布 checklist

发布是**逐项核对**，不是「CI 绿了就发」。本文件同时是版本与 tag 的约定所在。
`0.0.x` 阶段只维护骨架与已完成段；`0.1.0` 首次发布时把 §3 逐项勾完并把结论写进 issue 评论。

## 1 版本与 tag 约定

- 版本手工 bump，不用 changesets：单包、发布节奏慢，工具只会多一层中间状态。
- `package.json` 的 `version` 是唯一版本源；tag 名与版本一一对应：`v0.1.0`。
- `0.0.x` 是内部态：**不打 tag、不 `npm publish`**，`CHANGELOG.md` 标注「内部态，未发布」。
- 首个可安装版本是 `0.1.0`；tag 打在 main 的发布提交上，不接受分支上的私有 tag。
- 发布提交只改版本号与 `CHANGELOG.md`，不再夹带功能改动；发布后立刻把 `version` 推到下一个
  `-dev` 值（如 `0.1.1-dev.0`），避免后续提交仍在「已发布版本号」上开发。
- npm 与仓库的关系只有一条：git tag 的树 = 发布产物 = 用户拿到的包，三者不一致就是回滚。

## 2 候选版本准入

- [ ] main 最后一轮 CI 六道门全绿
- [ ] `pnpm verify` 本地全绿（含 `check:licenses`、`check:contracts`）
- [ ] `docs/dev/compat-matrix.md` 有当前目标 dsh 版本的实测行，结论为「通过」
- [ ] `docs/dev/test-plan.md` §3 的真实模型冒烟 8 项全部「通过」
- [ ] 无未关闭的 blocker 级 issue；已知缺陷写进 `CHANGELOG.md`

## 3 AGPL-3.0-only 义务（PRD §9）

- [ ] `package.json` 的 `license` 为 `AGPL-3.0-only`，与 `LICENSE` 首行一致
- [ ] 包内含完整 `LICENSE` 文本（`files` 白名单已覆盖）
- [ ] `NOTICE` 保留上游 `Copyright (C) 2025 linshenkx`，含 repo、commit、文件清单指向
- [ ] `vendor/prompt-optimizer/UPSTREAM.json` 的指纹可由 `pnpm check:vendor` 复现
- [ ] 对上游文件的修改逐处标注（P0 为逐字 vendor，零修改，NOTICE 已声明）
- [ ] 包内附可构建源码：`src/`、`contracts/`、`vendor/`、`scripts/`、构建配置、`pnpm-lock.yaml`
- [ ] 发布产物与 git tag 对应：tag 指向 main 上的发布提交，`npm pack` 产物由该提交构建；
      记录 `npm pack` 产物的 sha256 与 tag 名进 `CHANGELOG.md`
- [ ] AGPL §13：P0 是本地插件形态，随包源码即履约；若未来提供托管服务，须补源码获取入口
- [ ] 不搬用 MIT 插件的实现代码（仅借鉴设计）；polish 的 AGPL 代码 P0 不引用（PRD §9.7）

## 4 包内容核对

- [ ] `npm pack --dry-run` 列出：`dist/`、`src/`、`contracts/`、`vendor/`、`scripts/`、
      `locale/`、`icon.svg`、`cordis.patch.yml`、`LICENSE`、`NOTICE`、`README.md`、
      `pack/pnpm-lock.yaml`、`CHANGELOG.md`、三份构建配置
- [ ] 不含 `tests/`、`.scratch/`、`.github/`、`.pnpm-store/` 等非交付物；`pack/` 内只应有
      `pnpm-lock.yaml` 与 `README.md` 两个由 `prepack` 生成的文件
- [ ] `pack/pnpm-lock.yaml` 与仓库根 `pnpm-lock.yaml` 的 sha256 相同（`prepack` 每次重拷；
      npm 打包会无条件丢弃同名锁文件，故换名放进 `pack/`，见 `scripts/stage-pack.mjs`）
- [ ] `dist/**/*.map` 允许随包（单文件 < 5 KB，便于定位问题时对照源码）
- [ ] `dist/client/client.js` 是 `window.__ModuleLoader__.load` 外壳形态，factory id 等于包名
- [ ] `engines.dsh` 与 `dsh.compatibility.dsh` 一致，`dshReleases` 不含「通过」以外的乐观结论

## 5 体积与性能

- [ ] 客户端 bundle gzip **相对基线增量** < 60 KiB（`pnpm check:size`：`current − 基线 >= 61440` 字节即判红，基线见 `scripts/client-size-baseline.json`，口径见 [client-size.md](client-size.md)）
- [ ] 首 token < 3 s（真实 provider 冒烟时记录实测值）
- [ ] 插件启用前后 profile 启动耗时差 < 200 ms：同一 profile 连起三次取中位数，禁用与启用各一组

## 5.1 PRD §11.2 七项（发布前逐条对账）

- [ ] 全链路：安装 → 重启 → 按钮出现 → 优化 → 替换 → 撤回；失败路径草稿不变；10 分钟后刷新仍可撤回
- [ ] 零配置：不填 key，跟随会话模型完成优化
- [ ] 设置页全部字段可见可改，改后下一次请求生效（无需重启）
- [ ] 三家族模板逐字与锁定 commit 一致（`pnpm check:vendor`），system/user 语义测试全绿
- [ ] 抓包确认无凭据外泄；非 loopback / 伪 Origin 请求被拒
- [ ] LICENSE / NOTICE / 源码齐备，npm 包 `license` 为 `AGPL-3.0-only`
- [ ] 客户端 bundle gzip 增量 < 60 KB；零遥测（请求审计仅有所配模型端点与同源路由）

## 6 npm 发布步骤

- [ ] `pnpm verify && pnpm build`
- [ ] `npm whoami` 确认账号与 `package.json` 的仓库对应
- [ ] `npm publish --access public --dry-run` 再核一次文件清单
- [ ] `npm publish --access public`
- [ ] `npm view dsh-prompt-optimizer-plus version dist.tarball` 确认版本与产物
- [ ] 在干净 profile 上 `dsh plugin --profile release-smoke add dsh-prompt-optimizer-plus`
      后完成一次真实优化（不是只看按钮出现）
- [ ] 打 tag：`git tag -a vX.Y.Z -m "…" && git push origin vX.Y.Z`
- [ ] 建 GitHub Release，正文取 `CHANGELOG.md` 对应段
- [ ] 把发布结论（版本、tag、冒烟结论、已知缺陷）写进 issue 评论并关掉发布 issue

## 7 发布后

- [ ] `version` 推到下一个 `-dev` 值并提交
- [ ] `docs/dev/compat-matrix.md` 补一行真实环境实测（日期、dsh 版本、结论、证据链接）
- [ ] 观察一周内 issue；出现回滚需求时按 §1 最后一条执行（树不一致即回滚）
