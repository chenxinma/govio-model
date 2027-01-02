# 发版流程（npmjs.com）

> 适用：`govio-model` 发布到公共 npm。CI 门禁见 `.github/workflows/verify.yml`；发布按 `govio-map` 的 X31/X32 口径手动触发。

## 0. 为什么是手动触发

发版是人的裁决动作：npm 的版本一经发布不可修改，`npm unpublish` 会让该版本号永久作废。因此 `publish.yml` **只提供 `workflow_dispatch`**，不挂 `push: tags`、`release: published` 或定时任务。

`0.0.0-stage`、`0.1.0` 为早期手工发布版本（`0.1.0` 缺少 README 与后补的 `repository` / `homepage`）；`0.1.1` 已通过 `publish.yml` 的 OIDC Trusted Publishing 发布并完成 `verify-release.yml` 验证，npmjs 页面包含 README 与完整元信息。后续版本统一走 Actions。

## 1. 一次性配置（二选一）

### 方式 A（推荐）Trusted Publishing（OIDC，无长期 token）

1. npmjs.com → `govio-model` 包 → Settings → Trusted publishing → 添加 GitHub Actions：
   - Owner/Repo：`chenxinma/govio-model`
   - Workflow filename：`publish.yml`（只填文件名，改名必须回来重配）
   - Environment：留空
   - Allowed actions：**开启 `npm publish`**（以及按需 `npm dist-tag`）。npm stage publish 默认允许，但直接 publish 必须单独授权；否则 registry 会返回 `E403 OIDC permission denied for this action`。
2. 仓库无需 secret。workflow 已声明 `permissions.id-token: write`，发布时自动用 OIDC 换取短期凭证并附带 provenance。

### 方式 B（兜底）Granular token

1. npmjs → Access Tokens → 生成 **Granular** token，权限最小化为「仅 `govio-model` 包 + Read and write」。
2. 仓库 Settings → Secrets and variables → Actions → 新建 `NPM_TOKEN`。
3. workflow 检测到该 secret 时优先用 token 模式；否则走 OIDC。

## 2. 准备版本（走 PR）

1. 修改 `package.json` 的 `version`（同步 `package-lock.json` 根条目）。当前 `0.1.1` 已发布；下面的命令以 `0.2.0` 为例，实际请填写当前 `package.json` 的版本号，并确保 registry 尚未发布该版本。
2. 如有需要，补充 `docs/release-v<version>.md` 发布说明。
3. 开 PR → CI 绿 → 合并到 `main`。

## 3. 演练（dry-run，必做）

在 GitHub Actions 手动运行 `Publish to npm (manual)`，或：

```bash
gh workflow run publish.yml -f version=0.2.0 -f dry_run=true
gh run watch
```

或在 Actions 页面选择 `Publish to npm (manual)`，填写：

| 输入 | 值 |
|---|---|
| `version` | `0.2.0`（必须与 `package.json` 完全一致，允许 `v` 前缀） |
| `dry_run` | `true` |

演练会真实执行：`npm ci` + `web` 依赖安装 → 版本一致性与未发布校验 → `npm run build` + `npm run build:web` → `npm pack --dry-run` 产物断言（`.github/workflows/scripts/verify-pack-contents.mjs`）→ `npm publish --dry-run`。不会写入 registry。

## 4. 真实发布

同一 workflow 改 `dry_run=false`：

```bash
gh workflow run publish.yml -f version=0.2.0 -f dry_run=false
gh run watch
```

发布成功后会上传 artifact `npm-tgz-0.2.0`（包含 `.tgz` 与 `.sha256`）。发布步骤本身不等待 validating。

## 5. 发布后验证（独立 workflow）

收到 npm 成功邮件 / npmjs 版本从 validating 变为正常后执行：

```bash
gh workflow run verify-release.yml -f version=0.2.0
gh run watch
```

`Verify published package (manual)` 只读验证：

1. registry 版本可达（HTTP 200，可配置等待上限）；
2. 元信息完整（license/description/author/repository/homepage/keywords/dist.integrity）；
3. 线上 tarball 符合 `pack-rules.mjs` 发布口径；
4. npm publish attestation + SLSA provenance 齐全；
5. 安装到临时 prefix 后能启动 Studio 并返回首页 HTML。

## 6. GitHub Release（人工）

workflow 不自动创建 Release。需要时下载 artifact 中的 tgz 后人工创建：

```bash
gh release create v0.2.0 govio-model-0.2.0.tgz \
  --title "Govio Model v0.2.0" \
  --notes-file docs/release-v0.2.0.md
```

## 7. 包内容口径（硬断言）

`.github/workflows/scripts/pack-rules.mjs` 在发布前、发布后共用：

- **必须包含**：`package.json`、`LICENSE`、`bin/govio-model.js`、服务端/内核关键 `.js`、`src/semantics/checks.default.yaml`、`config/APPEND_SYSTEM.md`、`config/naming.default.yaml`、两份技能 `skills/govio-model/SKILL.md` / `skills/dbml-authoring/SKILL.md`、`models/sample/*`、`web/dist/index.html` 及前端 JS/CSS 资源；
- **`.ts` 与 `.js` 配对**：源码保留在包内，且每个 `server/src/shared` 下的 `.ts` 必须有同目录 `.js` 编译产物；
- **绝不能包含**：`node_modules/`、`tests/`、`scripts/`、`.github/`、`.git/`、`.govio-model/`、`web/src/`、`.agents/`、覆盖率/临时目录、`.env*`、`.npmrc`、`pilot-log.jsonl`、`*.tgz`；
- 上限：文件数 ≤ 400，包体积 ≤ 20 MB。

## 8. 失败与回滚

| 场景 | 处理 |
|---|---|
| 版本已在 registry | workflow 在发布前失败，不改 registry。不要 `unpublish`，改用新版本号 |
| publish 报 E403/OIDC 权限错误 | 检查 npmjs 包 Settings 的 Trusted Publishing binding：repo/workflow 文件名（`publish.yml`）、environment 一致，且 Allowed actions 已开启 `npm publish` 后重跑 |
| 元信息/自检失败 | 包已发布但元信息不达标：修 `package.json` 后升新版本重发，已发布版本不可改 |
| 需要撤回 | 优先 `npm deprecate govio-model@<version> "原因"`；`unpublish` 仅在极端场景且接受版本号永久作废 |
| 发布后验证超时 | npm 可能仍在 validating；稍后重跑 `verify-release.yml`，不要重发同版本 |
