#!/usr/bin/env node
/**
 * 发布前的产物清单断言。与 verify-published-package.mjs 共用 pack-rules.mjs。
 *
 * 用法（仓库根目录，已构建）：
 *   npm pack --dry-run --json --ignore-scripts | node .github/workflows/scripts/verify-pack-contents.mjs
 */
import { evaluatePack } from "./pack-rules.mjs";

const raw = await new Promise((resolve, reject) => {
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => { buf += chunk; });
  process.stdin.on("end", () => resolve(buf));
  process.stdin.on("error", reject);
});

let parsed;
try {
  parsed = JSON.parse(raw);
} catch {
  console.error("verify-pack-contents: 无法解析 npm pack --json 输出（stdin 不是 JSON）");
  process.exit(1);
}

const pack = Array.isArray(parsed) ? parsed[0] : parsed;
if (!pack || !Array.isArray(pack.files)) {
  console.error("verify-pack-contents: npm pack 输出缺 files 清单（npm 版本变化？）");
  process.exit(1);
}

const paths = pack.files.map((f) => String(f.path).replaceAll("\\", "/"));
const { problems, notes } = evaluatePack(paths, { size: pack.size, entryCount: paths.length });

console.log("— verify-pack-contents（发布前）—");
console.log(`  · 包名 ${pack.filename ?? "?"}`);
for (const note of notes) console.log(`  · ${note}`);
if (problems.length === 0) {
  console.log("  ✓ 产物清单符合发布口径");
  process.exit(0);
}
console.error(`  ✗ ${problems.length} 处不合规：`);
for (const problem of problems) console.error(`    - ${problem}`);
process.exit(1);
