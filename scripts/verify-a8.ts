/**
 * verify:a8 —— 素材导入的可执行判据（M3 出口）。
 *
 * A8 原文（spec §8.3）：四份模板各给一份含 1 处脏数据的样本，**导入即报出且定位到行列**；
 * 干净样本导入后**业务过程覆盖率、术语挂接率、owner 归属完整率、KPI 可算率**四项指标
 * 可算且数值正确。
 *
 * 本脚本不生成 expected 快照：脏数据的期望行列、干净样本的四个比率都是**人写的固定值**
 * （快照会被错误实现自我合法化，见路线图 §5 的纪律）。
 *
 * 用法：node scripts/verify-a8.ts [--verbose]
 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseModel } from "../src/dsl/parse.ts";
import { loadMaterials, parseTemplate, TEMPLATE_SPECS } from "../src/templates/index.ts";
import type { TemplateName } from "../src/templates/index.ts";
import { buildCoverage, formatRate } from "../src/coverage/index.ts";
import { buildRequirementTrace } from "../src/coverage/index.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIRTY = join(ROOT, "tests/fixtures/materials/dirty");
const CLEAN = join(ROOT, "tests/fixtures/materials/clean");
const verbose = process.argv.includes("--verbose");

let checks = 0;
const ok = (cond: boolean, message: string): void => {
  checks++;
  assert.ok(cond, message);
  if (verbose) console.log(`  ok   | ${message}`);
};

console.log("A8 · 四份脏样本各报出并定位行列");

/** 每份模板的脏数据期望（人写死的行列，不用快照） */
const EXPECTED: Record<TemplateName, { code: string; line: number; column: number; reason: string }> = {
  processes: { code: "MAT-003", line: 3, column: 1, reason: "必填 process_id 为空" },
  terms: { code: "MAT-004", line: 3, column: 1, reason: "term_id 重复" },
  metrics: { code: "MAT-005", line: 2, column: 5, reason: "dimensions 用了分号而非逗号" },
  stewards: { code: "MAT-002", line: 1, column: 1, reason: "缺必填列 steward" },
};

for (const spec of TEMPLATE_SPECS) {
  const path = `materials/dirty/${spec.file}`;
  const result = parseTemplate(spec.name, path, readFileSync(join(DIRTY, spec.file), "utf8"));
  const want = EXPECTED[spec.name];
  const hit = result.findings.find((f) => f.code === want.code && f.line === want.line && f.column === want.column);
  ok(Boolean(hit), `${spec.label}：${want.reason} → ${want.code} at ${path}:${want.line}:${want.column}`);
  ok(result.ok === false, `${spec.label}：脏数据的模板不可消费（有 error 级诊断即不消费行）`);
  if (hit) console.log(`       ${hit.path}:${hit.line}:${hit.column} ${hit.code} ${hit.message}`);
}

console.log("\nA8 · 干净样本四率数值正确");

const cleanMaterials = loadMaterials({ dir: CLEAN });
const materialNoise = cleanMaterials.diagnostics.filter((d) => d.severity === "error" || d.severity === "warn");
ok(materialNoise.length === 0, `干净素材无 error/warn 诊断（实际：${materialNoise.map((d) => d.code).join(",") || "无"}）`);
ok(cleanMaterials.present.length === 4, `四份素材全部加载（实际 ${cleanMaterials.present.join(",")}）`);

const entry = "tests/fixtures/materials/clean/model.dbml";
const parsed = parseModel([{ path: entry, text: readFileSync(join(CLEAN, "model.dbml"), "utf8") }], entry);
ok(parsed.ok, `干净模型可 parse（${parsed.findings.map((f) => f.message).join(" | ") || "无诊断"}）`);

const manifest = { governance: {} };
const coverage = buildCoverage({ model: parsed.json!, materials: cleanMaterials, manifest });
const expect = {
  business_process_coverage: 2 / 3,
  term_attachment: 4 / 6,
  owner_ownership: 3 / 3,
  kpi_computability: 2 / 3,
} as const;

for (const [key, want] of Object.entries(expect) as [keyof typeof expect, number][]) {
  const got = coverage.rates[key];
  const rounded = Math.round(want * 10000) / 10000; // Rate.value 保留 4 位（确定性）
  ok(got.value === rounded, `${key} = ${formatRate(got)}（期望 ${(want * 100).toFixed(1)}% = ${got.numerator}/${got.denominator}）`);
}

const trace = buildRequirementTrace({ model: parsed.json!, materials: cleanMaterials });
ok(trace.rows.length === 0, "干净样本未声明需求（追溯矩阵为空是正确结果）");

// 双跑一致（A1）
const again = buildCoverage({ model: parsed.json!, materials: loadMaterials({ dir: CLEAN }), manifest });
ok(JSON.stringify(coverage) === JSON.stringify(again), "同一素材 + 同一模型两次计算字节一致（A1）");

console.log(`\n=== A8 全部通过（${checks} 项断言）===`);
