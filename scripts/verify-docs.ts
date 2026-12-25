/**
 * verify:docs —— A1 的可执行判据（M5 出口）。
 *
 * 两件事：
 *   1. **12 节齐**：按 spec §8.1 的 12 节渲染，节标题与 `DOC_SECTIONS` 逐一对上；
 *      第 7 节是占位节（D29/O10），算满足。
 *   2. **双跑字节一致**：同工程连续渲染两次，说明书与 scorecard.json 必须逐字节相同
 *      （管线内无 Date.now / Math.random / 未排序迭代）。
 *
 * 用法：node scripts/verify-docs.ts [--out <dir>]
 */
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DOC_SECTIONS, renderDesignDoc } from "../src/docs/design-doc.ts";
import { checkProject } from "../src/semantics/engine.ts";
import type { ProjectReport } from "../src/semantics/engine.ts";
import { evaluateScoreGate, renderScorecardJson } from "../src/scorecard/scorecard.ts";

const argv = process.argv.slice(2);
const outIdx = argv.indexOf("--out");
const outDir = outIdx >= 0 ? argv[outIdx + 1] : undefined;

const norm = (p: string): string => p.split("\\").join("/");

/** 递归收集含 model.yaml 的工程目录（排序 —— 确定性） */
function projects(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...projects(full));
    else if (name === "model.yaml") out.push(full);
  }
  return out;
}

function firstDiff(a: string, b: string): string {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++)
    if (a[i] !== b[i])
      return `偏移 ${i}：${JSON.stringify(a.slice(Math.max(0, i - 30), i + 30))} vs ${JSON.stringify(b.slice(Math.max(0, i - 30), i + 30))}`;
  return `长度不同：${a.length} vs ${b.length}`;
}

function sectionHeadings(md: string): string[] {
  return md.split("\n").filter((l) => /^## \d+\. /.test(l)).map((l) => l.replace(/^## /, ""));
}

/** 一个工程 → 说明书 + scorecard JSON（两个导出物都走同一入口，保证可复现） */
function renderOnce(r: ProjectReport): { doc: string; scorecard: string } {
  const manifest = r.manifest!;
  return {
    doc: renderDesignDoc({
      manifest,
      model: r.parsed!.json!,
      sources: r.dslSources,
      findings: r.findings,
      rules: r.rules,
      scorecard: r.scorecard,
      gate: evaluateScoreGate({ manifest, findings: r.findings, scorecard: r.scorecard }),
      checks: r.checks,
      typeRewrites: r.typeRewrites,
      namingPack: r.namingPack,
    }),
    scorecard: renderScorecardJson(r.scorecard),
  };
}

const findex = projects("models");
if (findex.length === 0) {
  console.error("✗ models/ 下没有 model.yaml 工程");
  process.exit(1);
}

const failures: string[] = [];
let docs = 0;

for (const manifestPath of findex) {
  const rel = norm(manifestPath);
  const first = checkProject({ manifestPath });
  if (!first.ok || !first.manifest) {
    failures.push(`${rel} 工程不可用于出说明书：${first.findings.map((f) => `${f.code} ${f.message}`).join(" / ")}`);
    continue;
  }
  const second = checkProject({ manifestPath });

  const a = renderOnce(first);
  const b = renderOnce(second);
  if (a.doc !== b.doc) failures.push(`${rel} 说明书双跑字节不一致：${firstDiff(a.doc, b.doc)}`);
  if (a.scorecard !== b.scorecard) failures.push(`${rel} scorecard.json 双跑字节不一致：${firstDiff(a.scorecard, b.scorecard)}`);

  const headings = sectionHeadings(a.doc);
  const expected = DOC_SECTIONS.map((s) => `${s.no}. ${s.title}`);
  if (headings.length !== 12) failures.push(`${rel} 说明书只有 ${headings.length} 节（应 12）`);
  for (const [i, want] of expected.entries())
    if (headings[i] !== want) failures.push(`${rel} 第 ${i + 1} 节标题不符：实际 "${headings[i] ?? "缺失"}"，应 "${want}"`);

  const gate = evaluateScoreGate({ manifest: first.manifest, findings: first.findings, scorecard: first.scorecard });
  docs += 1;
  console.log(`  · ${rel} → 12 节齐、双跑一致（${gate.pass ? "✅ 可 approved" : "⛔ 阻塞"}，findings ${first.findings.length} 条，auto_total ${first.scorecard.auto_total ?? "未计分"}）`);

  if (outDir) {
    const dest = join(outDir, rel.replace(/model\.yaml$/, ""));
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, "design-doc.md"), a.doc, "utf8");
    writeFileSync(join(dest, "scorecard.json"), a.scorecard, "utf8");
  }
}

if (failures.length > 0) {
  console.error(`\n✗ ${failures.length} 处失败：`);
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log(`\n✓ verify:docs 全部通过：${docs} 个工程 × 12 节 + 双跑字节一致（A1）`);
