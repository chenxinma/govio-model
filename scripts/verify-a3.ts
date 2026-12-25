/**
 * verify:a3 —— **逆向链路**的实跑断言（出口判据 A3）：
 *   `observe info` → 元数据 → import → 类型归一 → **画布出节点**；FK 基数 unknown；evidence 可见。
 *
 * 走 stub govio-cli（tests/fixtures/reverse/govio-cli-stub.mjs），不连数据库、不读凭据、不联网——
 * 与 `npm test` 同一份代码路径，保证「能测的才叫完成」。
 *
 * 同时断言降级契约（D28）：图谱/TDS 快照缺席时 RV-005 降 unknown 而不是误报。
 * 任何一条不成立 → 退出码 1。
 */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSingle } from "../src/dsl/parse.ts";
import { buildPositions } from "../src/dsl/positions.ts";
import { loadDefaultChecks } from "../src/semantics/checks.ts";
import { runRules } from "../src/semantics/rule.ts";
import type { RuleInput } from "../src/semantics/rule.ts";
import { ALL_RULES, buildRegistry } from "../src/semantics/rules/index.ts";
import { loadNamingPack } from "../src/semantics/naming-pack.ts";
import type { ModelManifest } from "../src/project/manifest.ts";
import { nodeScriptRunner } from "../src/reverse/cli.ts";
import { reverseSource, snapshotOf } from "../src/reverse/pipeline.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const STUB = join(ROOT, "tests/fixtures/reverse/govio-cli-stub.mjs");

let failed = 0;
const ok = (cond: boolean, label: string, detail = ""): void => {
  console.log(`  ${cond ? "ok  " : "FAIL"} | ${label}${detail !== "" ? ` — ${detail}` : ""}`);
  if (!cond) failed++;
};

const runner = nodeScriptRunner(STUB);
const result = reverseSource({
  runner,
  datasource: "shop",
  schema: "sales",
  tables: ["customers", "orders"],
});

console.log("A3 逆向链路（stub govio-cli，无数据库/无网络）");

// 1) observe info --datasource：数据源已登记
const dsRun = runner.run(["observe", "info", "--datasource"]);
ok(dsRun.ok && dsRun.stdout.includes('"shop"'), "observe info --datasource 返回已登记数据源", dsRun.stdout.trim().split("\n").join(" "));

// 2) 元数据 → CREATE TABLE → importer.import
ok(result.ok, "逆向整链 ok（无 error finding）", result.findings.map((f) => `${f.code} ${f.message}`).join(" | "));
ok(result.tables.length === 2, "从 information_schema 拉到 2 张表的列元数据", result.tables.map((t) => t.name).join(","));
ok(
  result.tables.every((t) => t.columns.length === 4 && t.primaryKey.length === 1),
  "列与主键元数据完整（4 列 + 单列 PK）"
);
ok(/^Table /m.test(result.dsl), "@dbml/core importer.import 产出了 DBML", `${result.dsl.split("\n").length} 行`);

// 3) 类型归一 pass：改写过，且产物里没有大写类型（R1）
ok(result.rewrites.length >= 4, "类型归一 pass 留下前后值日志（RV-004 的输入）", `${result.rewrites.length} 条`);
ok(!/VARCHAR|DECIMAL|BIGINT/.test(result.dsl), "提议区文本里的类型已归一为小写");

// 4) 画布出节点：同一份 model JSON + PositionIndex（画布点击节点跳 DSL 行的锚点）
const parsed = parseSingle(result.path, result.dsl);
ok(parsed.ok, "提议区文本可被 parse（同一条 check 链路）");
const positions = buildPositions(parsed.database, result.path);
const tables = parsed.json?.schemas?.flatMap((s) => s.tables ?? []) ?? [];
ok(tables.length === 2, "画布节点数 = 2（与逆向表数一致）", tables.map((t) => t.name).join(","));
ok(
  tables.every((t) => (t.fields ?? []).length === 4),
  "每个节点带 4 个字段（画布字段行）"
);
const dslLines = result.dsl.split("\n");
ok(
  tables.every((t) => {
    const p = positions.table(t.name);
    return p !== undefined && new RegExp(`Table\\s+"[^"]*"\\."${t.name}"`).test(dslLines[p.line - 1] ?? "");
  }),
  "节点锚点指向真实 DSL 行（A5 点节点跳行）"
);

// 5) FK 基数显示 unknown（D8）
const refs = parsed.json?.schemas?.flatMap((s) => s.refs ?? []) ?? [];
ok(refs.length === 1, "逆向出 1 条关系（FK）");
ok(
  refs.every((r) => r.metadata?.["cardinality"]?.value === "unknown"),
  "FK 基数显示 unknown（SQL 不表达基数，人工确认后升级）"
);

// 6) evidence 可见（表级 + ref 级 + 台账）
const customer = tables.find((t) => t.name === "customers");
ok(
  customer?.metadata?.["source"]?.value === "shop.sales.customers" &&
    customer?.metadata?.["evidence"]?.value === "info_schema:table",
  "表级 evidence/source 可见"
);
ok(
  refs.every((r) => String(r.metadata?.["evidence"]?.value ?? "").startsWith("info_schema:fk:")),
  "ref 级证据可见（info_schema:fk:<约束名>）"
);
ok(result.evidence.length === 3, "证据台账 3 条（2 表 + 1 FK）", result.evidence.map((e) => e.kind).join(","));
ok(
  result.evidence.every((e) => e.confidence === 1 && e.kind.length > 0),
  "证据带来源与置信度（可复现）"
);

// 7) 提议区 + RV 组：同一份 model 过真实规则引擎
const manifest: ModelManifest = {
  name: "reverse-a3",
  version: "0.0.0",
  paradigm: "3nf",
  lifecycle_state: "draft",
  governance: {},
  inputs: { entry: result.path, materials: [], tds_source: null },
  checks: { mode: "default" },
  gate: { mode: "strict", block_on: ["error"], scorecard_thresholds: null },
  raw: {},
};
const input: RuleInput = {
  manifest,
  model: parsed.json ?? { schemas: [] },
  positions,
  namingPack: loadNamingPack(join(ROOT, "config/naming.default.yaml")),
  reverse: snapshotOf(result),
};
const report = runRules(buildRegistry(ALL_RULES), loadDefaultChecks().checks, input, { available: ["dsl", "reverse"] });
const byCode = (code: string) => report.findings.filter((f) => f.code === code);
ok(byCode("RV-001").length === 1 && byCode("RV-001")[0]!.severity === "info", "RV-001 基数未确认 → info（进人工确认清单）");
ok(byCode("RV-006").length === result.proposals.length, "RV-006 提议区未处理 → 每条 pending 提案一条 info", `${byCode("RV-006").length} 条`);
ok(byCode("RV-005").length === 0, "RV-005 缺图谱/TDS → 不误报（引擎按 needs 降 unknown）");
ok(
  report.findings.filter((f) => f.code.startsWith("RV-") && f.code !== "RV-002" && f.code !== "RV-003").every((f) => f.severity === "info"),
  "RV 一期命中都是 info 级（不阻塞定稿）"
);

// 8) 确定性（A1）：同输入两次结果字节一致
const again = reverseSource({ runner, datasource: "shop", schema: "sales", tables: ["customers", "orders"] });
const strip = (r: typeof result): string => JSON.stringify({ ...r, positions: undefined, model: undefined });
ok(strip(again) === strip(result), "同一输入跑两遍，逆向结果字节一致");

console.log(failed === 0 ? "\n=== verify:a3 全部通过 ===" : `\n=== verify:a3 ${failed} 项待修 ===`);
process.exit(failed === 0 ? 0 : 1);
