/**
 * verify:determinism —— A1「同一 DSL 两次导出字节一致」的可执行判据（路线图 §6.2）。
 *
 * 做法：找出 models/ 下所有**入口文件**（未被任何其它 .dbml `use * from` 引用的），
 * 对每个入口按其 `use` 闭包挂载全部源文件，跑 N 轮 parse + export（json / postgres /
 * mysql / oracle），逐字节比对。任何一轮不一致 → 退出码 1，并打印首个差异字节位置。
 *
 * 为什么必须走闭包挂载（M1 实测 F6）：`use * from` **不传递**，单文件挂载会让
 * `models/sample/order.dbml` 这类跨域引用直接报 code 4001「Failed to resolve the
 * non-existent file」——旧版脚本就是这么崩的。
 *
 * 为什么值得单独一个脚本：确定性是架构性约束（禁 Date.now/random/未排序 Map 迭代），
 * 事后补不了。M0 就把它变成 CI 判据，之后每个里程碑自动受它保护。
 *
 * 用法：node scripts/verify-determinism.ts [--runs 5] [--root models]
 */
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ModelExporter } from "@dbml/core";
import { collectSources, parseModel, resolveUse } from "../src/dsl/parse.ts";

const argv = process.argv.slice(2);
const argOf = (name: string, dflt: string): string => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return dflt;
  const v = argv[i + 1];
  return v === undefined ? dflt : v;
};
const RUNS = Number(argOf("runs", "5"));
const ROOT = argOf("root", "models");
const DIALECTS = ["json", "postgres", "mysql", "oracle"] as const;
const USE_RE = /^\s*use\s+\*\s+from\s+['"]([^'"]+)['"]/gm;

const norm = (p: string): string => p.split("\\").join("/");
const rel = (p: string): string => norm(relative(process.cwd(), p));

/** 递归收集目录下所有 .dbml（已排序 —— 确定性纪律） */
function collectDbml(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...collectDbml(full));
    else if (name.endsWith(".dbml")) out.push(full);
  }
  return out;
}

function firstDiff(a: string, b: string): { at: number; a: string; b: string } {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++)
    if (a[i] !== b[i]) return { at: i, a: a.slice(Math.max(0, i - 40), i + 40), b: b.slice(Math.max(0, i - 40), i + 40) };
  return { at: n, a: "<eof>", b: "<eof>" };
}

const all = collectDbml(ROOT).map(rel);
if (all.length === 0) {
  console.error(`✗ ${ROOT}/ 下没有 .dbml 文件`);
  process.exit(1);
}

// 建 import 图：被任何文件 import 的就不是入口
const { readFileSync } = await import("node:fs");
const imported = new Set<string>();
for (const f of all) {
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(USE_RE)) {
    const spec = m[1];
    if (!spec) continue; // 捕获组可能为 undefined
    imported.add(resolveUse(f, spec));
  }
}
const entries = all.filter((f) => !imported.has(f)).sort();

let comparisons = 0;
const failures: string[] = [];
const t0 = performance.now();

for (const entry of entries) {
  const sources = await collectSources(entry);
  const parsed = parseModel(sources, entry);

  if (!parsed.ok || !parsed.database) {
    failures.push(`${entry} 解析失败，无法做确定性比对：` +
      parsed.findings.map((f) => `${f.code} ${f.path}:${f.line}:${f.column} ${f.message}`).join(" / "));
    continue;
  }

  console.log(`  · ${entry}  ← 闭包 ${sources.length} 文件（${sources.map((s) => s.path.split("/").pop()).join(", ")}）`);

  for (const dialect of DIALECTS) {
    const opts = dialect === "json" ? { isNormalized: false } : undefined;
    let baseline: string | null = null;
    for (let run = 0; run < RUNS; run++) {
      // 每轮都重新 parse：既测导出确定性，也测解析确定性
      const fresh = parseModel(sources, entry);
      if (!fresh.ok || !fresh.database) {
        failures.push(`${entry} [${dialect}] 第 ${run} 轮重新解析失败：` +
          fresh.findings.map((f) => `${f.code} ${f.path}:${f.line} ${f.message}`).join(" / "));
        break;
      }
      const out = ModelExporter.export(fresh.database, dialect, opts as never);
      const text = typeof out === "string" ? out : JSON.stringify(out);
      if (baseline === null) baseline = text;
      comparisons++;
      if (text !== baseline) {
        const d = firstDiff(baseline, text);
        failures.push(`${entry} [${dialect}] 第 ${run} 轮字节不一致（偏移 ${d.at}）\n    基准: ${JSON.stringify(d.a)}\n    本次: ${JSON.stringify(d.b)}`);
        break;
      }
    }
  }
}

const ms = performance.now() - t0;
console.log(`\nverify:determinism — ${entries.length} 个入口 × ${DIALECTS.length} 种导出 × ${RUNS} 轮 = ${comparisons} 次比对，${ms.toFixed(0)}ms`);
console.log(`  （models/ 下共 ${all.length} 个 .dbml，其中 ${imported.size} 个是被 import 的依赖，不作为入口重复跑）`);

if (failures.length > 0) {
  console.error(`\n✗ ${failures.length} 处失败：`);
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log("✓ 全部字节一致（A1 判据的一半；另一半「12 节说明书」在 M5）");
