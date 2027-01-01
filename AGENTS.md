# AGENTS.md

## 页面检查：使用 Moli

- **页面检查必须使用 Moli**，包括 Studio 本地页面、页面渲染、布局与按钮对齐、交互、控制台和网络错误、截图。
- 不得默认改用 Orca 内置浏览器、Chrome/Edge 或其他浏览器工具；替换工具须得到用户明确允许。
- 普通 HTTP/API 调试可以使用 HTTP 工具，但不能用 HTTP 200 或构建成功代替实际页面检查。

## 执行规范

1. 先执行 `moli --version`，并用对应命令的 `--help` 核对参数，不照搬其他版本的用法。
2. 单次页面读取或截图使用 `moli fetch`；需要点击、输入、多步导航、交互或重复截图时，使用 `moli serve` 和 CDP 客户端。
3. 真实布局、元素几何和截图必须开启 `--layout`。Moli 服务默认仅绑定 `127.0.0.1`，默认端口为 `9222`；并行检查使用独立端口。
4. CDP 模式先检查 `http://127.0.0.1:9222/json/version`，再通过客户端的远程连接接口接入 Moli。使用已有的 Playwright/Puppeteer 或其他支持 CDP 的客户端，不另启其他 Chromium。

启动本地 Moli CDP 服务：

```bash
moli serve --layout --host 127.0.0.1 --port 9222
```

- 等待具体页面内容或明确的就绪条件，检查 DOM、元素位置和操作结果，不用固定延时代替验证。
- 截图写入文件，确认命令成功且文件非空，不把 PNG 二进制打印到终端。
- Studio 页面检查涉及保存、删除文件、新建工程等写操作时，使用隔离的数据根和测试工程，禁止修改用户模型或覆盖未保存草稿。

## 失败处理与资源清理

- Moli 不可用、CDP 客户端缺失或协议不支持时，明确报告实际失败环节、命令、错误及未验证内容。不得把“客户端缺依赖”说成“Moli 截图失败”，也不得声称未执行的检查已通过。
- 优先复用已启动且满足本次检查能力要求的 Moli 服务。结束时只关闭本任务创建的客户端和服务，不关闭用户已有进程。

## 发布（npmjs）最佳实践

操作细节以 `docs/release-process.md` 为准，执行发布时遵守以下纪律：

1. **发布是手动裁决**：只通过 `.github/workflows/publish.yml` 的 `workflow_dispatch` 发布，不加 `push: tags` / `release: published` 等自动触发；版本发布后不可修改，禁止随意 `npm unpublish`，撤回优先用 `npm deprecate`。
2. **版本先走 PR**：同步提升 `package.json` 与 `package-lock.json` 根版本；确保 `README.md`、`repository`、`homepage` 等元信息随包发布；`npm run verify` 与 CI 通过并合并 `main` 后再发布。
3. **先 dry-run 再真实发布**：输入 `version` 必须与 `package.json` 完全一致，并确认 registry 尚无该版本；先运行 `dry_run=true` 验证依赖安装、构建、打包内容断言与 artifact，再运行 `dry_run=false`。
4. **认证优先 OIDC**：npmjs Trusted Publishing 绑定仓库 `chenxinma/govio-model`、workflow 文件名 `publish.yml`、environment 留空，并**单独开启 `npm publish`（Allow npm publish）权限**；仅允许 stage publish 会导致 `E403 OIDC permission denied`。`NPM_TOKEN` 只作兜底 secret，凭据不得写入仓库、日志或命令输出。
5. **明确指定 npmjs**：本机默认 registry 可能是镜像（如 npmmirror）；手工命令必须显式 `--registry=https://registry.npmjs.org`，workflow 需保留 registry 设置与 provenance。
6. **发布与验证分离**：`publish.yml` 只负责发布，不等待 npm validating；发布成功后另行运行 `verify-release.yml`，确认 registry 可见、元信息、线上 tarball 内容、provenance 与临时全局安装启动均通过。
7. **诚实处理交互认证**：本地 `npm publish` / `npm trust` 若遇 `EOTP`（需要 2FA/OTP），由维护者在浏览器或终端完成授权；Agent 不得伪造成功、绕过 OTP 或把交互凭据写入文件/日志。
8. **发布后清理**：确认 npmjs 版本和 `verify-release.yml` 通过后，再清理已合并的本地/远端分支与构建副产物（`npm run clean`），保持 `main` 与工作区干净。
