/**
 * verify:a5 —— **双向定位 + 诊断钉节点** 的实跑断言（出口判据 A5；D26：只读，不做写回）。
 *
 * 用的全是**画布真正调用的那几条纯函数**（`shared/canvas.ts`），因此脚本绿 = 画布上的定位绿：
 *   1. 点节点 → 跳 DSL 行：`anchorOfTable()`，锚点行必须真的以 `Table <名>` 开头
 *   2. DSL 行 → 节点：`tableAtLine()`，表块内任意行命中该表、块外行命中 null
 *   3. 诊断 → 节点：`tableOfFinding()`，真实 findings（含 **缺失型** CM-006 与 unknown 类）都要能钉到表
 *   4. 三视图：`viewLayout()` / `groupOf()` / `sortGroups()` 的策略与分组序
 *
 * 模型用仓库里真实的两份语料：`models/sample`（三主题域）与临时工程（缺失型 finding）。
 * 矩阵视图按 roadmap §7 第 4 行**延后**（说明书第 2 节表格已可出），脚本里显式声明不阻塞。
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CANVAS_VIEWS, anchorOfTable, groupOf, refEdgeHandles, sortGroups, tableAtLine, tableOfFinding, viewLayout } from "../shared/canvas.ts";
import { collectSources, parseModel } from "../src/dsl/parse.ts";
import { buildPositions, toAnchorSet } from "../src/dsl/positions.ts";
import type { AnchorSet } from "../src/dsl/positions.ts";
import { checkProject } from "../src/semantics/engine.ts";
import { ALL_RULES } from "../src/semantics/rules/index.ts";

const MODEL_SCOPE = new Set(ALL_RULES.filter((r) => r.scope === "model").map((r) => r.code));

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ENTRY = "models/sample/main.dbml";

let failed = 0;
const ok = (cond: boolean, label: string, detail = ""): void => {
  console.log(`  ${cond ? "ok  " : "FAIL"} | ${label}${detail !== "" ? ` — ${detail}` : ""}`);
  if (!cond) failed++;
};

console.log("A5 双向定位（脚本与画布共用 shared/canvas.ts 的同一份纯函数）");

// ---- 1. 真实模型的位置旁路（与 ws check 桥同一份转换 toAnchorSet）----
const sources = collectSources(ENTRY);
const parsed = parseModel(sources, ENTRY);
const positions = buildPositions(parsed.database, ENTRY);
const anchors: AnchorSet = toAnchorSet(positions);
const textOf = new Map(sources.map((s) => [s.path, s.text.split("\n")]));
const tables = parsed.json?.schemas?.flatMap((s) => s.tables ?? []) ?? [];

ok(parsed.ok && tables.length === 6, "样例工程解析出 6 张表（三主题域）");
ok(Object.keys(anchors.tables).length === 6 && Object.keys(anchors.ranges).length === 6, "位置旁路覆盖全部表");

// ---- 1) 点节点 → 跳 DSL 行 ----
const tableLineMisses: string[] = [];
for (const t of tables) {
  const pos = anchorOfTable(anchors, t.name);
  const line = pos ? (textOf.get(pos.path)?.[pos.line - 1] ?? "") : "";
  if (!pos || !new RegExp(`Table\\s+(?:"[^"]+"\\.)?"?${t.name}"?`).test(line)) tableLineMisses.push(t.name);
}
ok(tableLineMisses.length === 0, "每张表的锚点行都是 `Table <名>` 声明行（点节点跳行无偏移）", tableLineMisses.join(","));

// ---- 2) DSL 行 → 节点 ----
const lineMisses: string[] = [];
for (const t of tables) {
  const range = anchors.ranges[t.name]!;
  for (const line of [range.startLine, Math.min(range.startLine + 2, range.endLine), range.endLine]) {
    const hit = tableAtLine(anchors, range.path, line);
    if (hit !== t.name) lineMisses.push(`${t.name}@${line}→${hit}`);
  }
  // 表块下一行（块外）不该被吸进任何节点
  const outside = tableAtLine(anchors, range.path, range.endLine + 30);
  if (outside !== null && outside !== t.name) lineMisses.push(`${t.name} 块外 → ${outside}`);
}
ok(lineMisses.length === 0, "表块内任意行都命中该表（DSL 行 → 节点反向定位）", lineMisses.join(","));
ok(tableAtLine(anchors, ENTRY, 1) === null, "非表块行（第 1 行 use 语句）不命中任何节点");

// ---- 3) 诊断 → 节点（真实 findings，含缺失型 / unknown 类）----
const project = checkProject({ manifestPath: "models/sample/model.yaml" });
// 模型级规则（如 PH-001 目标方言）本来就无节点可钉；A5 只要求构件级 finding 能被钉住
const inSource = project.findings.filter(
  (f) => f.code !== "CFG-034" && f.code !== "CFG-036" && !f.path.endsWith("model.yaml") && !MODEL_SCOPE.has(f.code)
);
const pinned = inSource.map((f) => ({ f, table: tableOfFinding(anchors, f) }));
const unpinned = pinned.filter((p) => p.table === null);
ok(pinned.length > 0, "真实 findings 可逐条尝试钉节点", `${pinned.length} 条`);
ok(unpinned.length === 0, "所有 DSL 级 findings 都能钉到表（缺定位 = A5 静默失效）", unpinned.map((p) => `${p.f.code}@${p.f.path}:${p.f.line}`).join(","));
const n3 = pinned.find((p) => p.f.code === "N3-003");
ok(n3?.table === "customer", "N3-003（传递依赖）钉在 customer 节点上", String(n3?.table));
const unknownLike = pinned.filter((p) => p.f.severity === "unknown");
ok(unknownLike.length > 0 && unknownLike.every((p) => p.table !== null), "unknown 级 finding（含缺失型判据）同样能钉节点", `${unknownLike.length} 条`);

// ---- 3b) 缺失型 finding（字段缺 definition → CM-006）----
const dir = mkdtempSync(join(tmpdir(), "govio-a5-"));
try {
  const entry = join(dir, "missing.dbml").split("\\").join("/");
  writeFileSync(
    entry,
    ["Table bare_field {", "  id bigint [pk]", "  stray varchar(10)", "}"].join("\n"),
    "utf8"
  );
  const manifest = join(dir, "model.yaml").split("\\").join("/");
  writeFileSync(manifest, ["name: a5", "version: 0.1.0", "paradigm: 3nf", "inputs:", `  entry: ${entry}`].join("\n"), "utf8");
  const missingProject = checkProject({ manifestPath: manifest });
  const missingAnchors = (() => {
    const p = missingProject.parsed;
    return p?.ok && p.database ? toAnchorSet(buildPositions(p.database, p.entry)) : null;
  })();
  const cm006 = missingProject.findings.filter((f) => f.code === "CM-006");
  ok(cm006.length > 0, "缺 definition 报出 CM-006（缺失型判据）", `${cm006.length} 条`);
  ok(
    missingAnchors !== null && cm006.every((f) => tableOfFinding(missingAnchors, f) === "bare_field"),
    "缺失型 finding（无 metadata 可借 token）靠 PositionIndex 仍能钉到 bare_field 节点"
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// ---- 4) 三视图（概念 / 逻辑 / 物理；主题域视图已去除）----
ok(CANVAS_VIEWS.map((v) => v.view).join(",") === "concept,logical,physical", "三视图齐全（主题域视图已去除）");
const concept = viewLayout("concept");
const logical = viewLayout("logical");
const physical = viewLayout("physical");
ok(!concept.showFields && concept.tableLabel === "desc", "概念视图：只看实体（definition 作标题，不展字段）");
ok(logical.showFields && !logical.showTypes && logical.groupBy === "domain", "逻辑视图：字段按主题域分组、不显类型");
ok(physical.showTypes && physical.groupBy === "layer", "物理视图：显类型、按分层分组");

const sampleTables = parsed.json?.schemas?.flatMap((s) => s.tables ?? []) ?? [];
const domains = sortGroups(sampleTables.map((t) => groupOf(t.metadata, "domain")), "domain");
ok(JSON.stringify(domains) === JSON.stringify(["crm", "order", "product"]), "主题域分组序（字典序，确定性）", domains.join(","));
const layers = sortGroups([...sampleTables.map((t) => groupOf(t.metadata, "layer")), "mart"], "layer");
ok(JSON.stringify(layers) === JSON.stringify(["source", "mart"]), "分层分组序（source → vault → mart，非字典序）", layers.join(","));
ok(groupOf(undefined, "domain") === "未分组", "缺 domain 键归「未分组」，不猜");
ok(groupOf(undefined, "none") === "", "概念视图不分组的键为空串");

// ---- 4b) 表关系边端点（自表关联 right→top，普通跨表 right→left）----
const selfEdge = refEdgeHandles("table:customer", "table:customer");
const crossEdge = refEdgeHandles("table:orders", "table:customer");
ok(
  selfEdge.sourceHandle === "source-right" && selfEdge.targetHandle === "target-top",
  "自表关联固定 right→top（不横穿自身卡片）",
  `${selfEdge.sourceHandle} → ${selfEdge.targetHandle}`
);
ok(
  crossEdge.sourceHandle === "source-right" && crossEdge.targetHandle === "target-left",
  "普通跨表关联仍是 right→left（多一个 top target 后不会被顶部锚点抢走）",
  `${crossEdge.sourceHandle} → ${crossEdge.targetHandle}`
);

// ---- 5) 矩阵视图：如实声明延后，不阻塞 ----
console.log("  note | 矩阵视图（业务过程 × 实体/表）按 roadmap §7 第 4 行延后；说明书第 2 节表格已可出，不阻塞 A5");

console.log(failed === 0 ? "\n=== verify:a5 全部通过 ===" : `\n=== verify:a5 ${failed} 项待修 ===`);
process.exit(failed === 0 ? 0 : 1);
