// 重新生成 A6 golden 快照（跨平台，免 cross-env 依赖）。
// 用法：npm run golden:update   —— 之后务必 git diff 逐条看过再提交。
import { spawnSync } from "node:child_process";

const r = spawnSync(
  process.execPath,
  ["--test", "tests/contracts/dbml-core.test.mjs"],
  { stdio: "inherit", env: { ...process.env, UPDATE_GOLDEN: "1" } }
);

if (r.status === 0)
  console.log("\n✓ golden 已更新 —— 提交前请 git diff tests/contracts/golden/ 逐条确认");
process.exit(r.status ?? 1);
