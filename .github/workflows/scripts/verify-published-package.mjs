#!/usr/bin/env node
/**
 * 发布后对线上 tarball 的产物断言；与发布前共用 pack-rules.mjs。
 *
 * 用法：
 *   curl -sSL -o pkg.tgz https://registry.npmjs.org/govio-model/-/govio-model-<ver>.tgz
 *   tar -tzf pkg.tgz | sed 's|^package/||' | node .github/workflows/scripts/verify-published-package.mjs
 */
import { evaluatePack } from "./pack-rules.mjs";

const raw = await new Promise((resolve, reject) => {
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => { buf += chunk; });
  process.stdin.on("end", () => resolve(buf));
  process.stdin.on("error", reject);
});

const paths = raw
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean)
  .map((line) => line.replace(/^package\//, ""))
  .filter((line) => !line.endsWith("/"));

if (paths.length === 0) {
  console.error("verify-published-package: stdin 为空（tar 列表没传进来？）");
  process.exit(1);
}

const { problems, notes } = evaluatePack(paths);

console.log("— verify-published-package（发布后，registry tarball）—");
for (const note of notes) console.log(`  · ${note}`);
if (problems.length === 0) {
  console.log("  ✓ 已上线包内容符合发布口径");
  process.exit(0);
}
console.error(`  ✗ ${problems.length} 处不合规：`);
for (const problem of problems) console.error(`    - ${problem}`);
process.exit(1);
