// 一次性 bootstrap：从 check-catalog.md 机械生成 src/semantics/checks.default.yaml。
//
// 为什么生成而不手抄：141 行 × 9 个字段，手抄必错；且 D24 规定「清单是码号唯一权威」，
// 生成保证了首次落盘时两者逐字一致。生成后 yaml 成为 enabled/severity/phase/params 的权威，
// verify:catalog 双向守「yaml ↔ 清单」不漂移（码号与标题仍以清单为准）。
//
// 用法：node scripts/gen-checks.mjs [--dry]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const CATALOG = "docs/proposal/2026-12-13-govio-model-check-catalog.md";
const OUT = "src/semantics/checks.default.yaml";

// ---- 组前缀 → 组名 / Hoberman 映射（清单 §0「与 Hoberman 十类的映射」）----
const GROUPS = {
  CM: { name: "通用与命名", hoberman: ["Standards", "Structure"] },
  N3: { name: "3NF / 实体档", hoberman: ["Correctness", "Structure"] },
  ST: { name: "维度星型档", hoberman: ["Correctness", "Structure"] },
  DV: { name: "Data Vault 档", hoberman: ["Correctness", "Structure"] },
  XS: { name: "跨层与映射", hoberman: ["Consistency", "Correctness"] },
  GV: { name: "治理与责任", hoberman: ["Completeness"] },
  GL: { name: "术语与定义", hoberman: ["Definitions", "Standards", "Consistency"] },
  CV: { name: "覆盖率与追溯", hoberman: ["Completeness"] },
  DQ: { name: "质量规则与 TDS 映射", hoberman: ["Data"] },
  RV: { name: "逆向与证据", hoberman: ["Correctness"] },
  PH: { name: "物理与方言", hoberman: ["Data", "Structure"] },
  SC: { name: "Scorecard 与门槛", hoberman: [] },
};

// ---- 每条检查的外部输入依赖（决定 Tier 与执行时机，D28）----
// dsl = 只需模型文本；materials = 需 T1–T4 素材；tds = 需 TDS 治理库；
// graph = 需 govio 图谱；reverse = 需逆向证据；stats = 需行数/查询模式等统计素材；
// scorecard = 需全量 findings 汇总；human = 需人裁决
const NEEDS = {
  // CM：全部纯 DSL（CM-003/004/007 另需「规范包」配置文件，随工具发布，无 IO）
  // N3：全部纯 DSL（N3-002/003 依赖 DSL 内的 dependencies 声明）
  // PH：003 需查询模式素材、004 需行数量级 → 其余纯 DSL
  "PH-003": ["dsl", "stats"], "PH-004": ["dsl", "stats"],
  // XS：003 需查 TDS/图谱权威源，其余为模型内跨层比对
  "XS-003": ["dsl", "tds", "graph"],
  // DQ：001/004/011 只看模型内声明，其余要与 TDS 已建规则比对
  "DQ-002": ["dsl", "tds"], "DQ-003": ["dsl", "tds"], "DQ-005": ["dsl", "tds"],
  "DQ-006": ["dsl", "tds"], "DQ-007": ["dsl", "tds"], "DQ-008": ["dsl", "tds"],
  "DQ-009": ["dsl", "tds"], "DQ-010": ["dsl", "tds"],
  // CV：004/009 纯 DSL，其余需素材
  "CV-001": ["dsl", "materials"], "CV-002": ["dsl", "materials"],
  "CV-007": ["materials"], "CV-008": ["dsl", "materials"],
  // GL：006/009 比对 TDS，007 需图谱别名，其余纯 DSL（005/011 另需人裁决）
  "GL-006": ["dsl", "tds"], "GL-009": ["dsl", "tds"], "GL-007": ["dsl", "graph"],
  "GL-005": ["dsl", "human"], "GL-011": ["dsl", "human"],
  // GV：007 需素材/图谱的 CDE 清单，008 需分级分类来源，014 需 T4 归属表，其余纯 DSL
  "GV-007": ["dsl", "materials", "graph"], "GV-008": ["dsl", "materials"],
  "GV-014": ["dsl", "materials"],
  // RV：全部需逆向证据；005 另需 TDS/图谱核对源表登记
  "RV-001": ["dsl", "reverse"], "RV-002": ["dsl", "reverse"], "RV-003": ["dsl", "reverse"],
  "RV-004": ["dsl", "reverse"], "RV-006": ["dsl", "reverse"],
  "RV-005": ["dsl", "reverse", "tds", "graph"], "RV-007": ["dsl", "reverse", "datasource"],
  // SC：汇总类
  "SC-001": ["scorecard"], "SC-002": ["scorecard"], "SC-005": ["scorecard"],
  "SC-003": ["human"], "SC-004": ["config"],
};

// ---- 参数化阈值（清单末「阈值（可配）」+ 各条判据里点名的默认值）----
const PARAMS = {
  "CM-002": { max_identifier_chars: 63, note: "取最严：PG 63 / MySQL 64 / Oracle 128" },
  "PH-004": { large_table_rows: 100000000 },
  "PH-005": { wide_table_columns: 200 },
  "PH-006": { long_text_chars: 255 },
  "RV-003": { min_confidence: 0.6 },
  "ST-014": { max_flag_columns: 5 },
};

const defaultNeeds = (code) => NEEDS[code] || ["dsl"];

// ---- 解析清单表格行 ----
const md = readFileSync(CATALOG, "utf8");
const rows = [];
// 注意：组前缀是「字母 + 字母或数字」（N3 含数字），不能写 [A-Z]{2}
for (const m of md.matchAll(/^\|\s*([A-Z][A-Z0-9])-(\d{3})\s*\|([^\n]*)$/gm)) {
  const group = m[1], num = m[2], code = `${group}-${num}`;
  const cells = m[3].split("|").map((c) => c.trim());
  // cells: [检查什么, 判据/触发, 级别, 自动, '']
  const [title, criterion, levelRaw, autoRaw] = cells;
  const deferred = /⏸/.test(autoRaw || "") || /⏸/.test(levelRaw || "");
  rows.push({ code, group, num, title, criterion, levelRaw, autoRaw, deferred });
}

// ---- severity 归一：清单「级别」列文本较杂，取首个命中的关键词 ----
function severityOf(levelRaw, code) {
  const s = levelRaw.replace(/\*/g, "");
  if (/一期停用/.test(s)) return "info";           // SC-001/002：一期只出分
  if (/^unknown/.test(s) || /\*\*unknown\*\*/.test(levelRaw)) return "unknown";
  const m = s.match(/error|warn|info/);
  return m ? m[0] : "warn";
}
function autoOf(autoRaw) {
  // 🤖 = Agent 出草案 + 人裁决 → **不是全自动**，写 false；
  // 「需人参与」这个信息由 needs 里的 human 承载（不另立第三种 auto 取值，
  // 否则加载器会把字符串当 truthy —— 已踩过这个坑）
  if (/🤖/.test(autoRaw)) return false;
  if (/⏸/.test(autoRaw)) return true;               // 延后条目的自动性照原样保留
  return /✅/.test(autoRaw);
}
// 一期 enabled：⏸ = 延后（D27/D29 整组 + 逐条延后项）
const phaseOf = (r) => (r.deferred ? 2 : 1);

const ambiguous = rows.filter((r) => /error\s*\/\s*warn|warn\s*\/\s*error/.test(r.levelRaw));

// ---- 生成 YAML ----
const q = (s) => `"${String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
let yaml = `# govio-model 产品级默认码表（D30：规则集配置化 / D24：码号以 check-catalog 为唯一权威）
#
# 本文件由 scripts/gen-checks.mjs 从 docs/proposal/2026-12-13-govio-model-check-catalog.md 生成，
# 之后作为 severity / enabled / phase / params / needs 的**权威**；码号与标题仍以清单为准，
# 两者由 npm run verify:catalog 双向守漂移。
#
# 工程级覆盖写在模型工程的 checks.yaml（覆盖须带 reason + approved_by，说明书双口径呈报，D30/R13）。
#
# 字段：
#   code       码号（组前缀-序号）
#   group      码组
#   title      检查什么（与清单逐字一致）
#   criterion  判据/触发
#   severity   error（阻塞定稿）| warn | info | unknown（不报违规，进人工确认清单）
#   auto       true = 可机器判定 | false = 需 Agent 草案 + 人裁决
#   phase      1 = 一期 | 2 = 延后二期（D27 Data Vault 整组 / D29 Star 整组 / 逐条延后项）
#   enabled    phase 2 一律 false
#   needs      外部输入依赖，决定 Tier 与执行时机（D28）：
#              dsl | materials | tds | graph | reverse | stats | scorecard | human | config | datasource
#              编辑时防抖只跑 needs == [dsl] 的规则
#   hoberman   映射到 Hoberman Scorecard 十类（清单 §0）
#   params     可配阈值
#   fixture    夹具目录（A4：enabled 规则逐条 ≥1 用例，夹具目录名 = 码号）

version: 1
generated_from: "docs/proposal/2026-12-13-govio-model-check-catalog.md"

checks:
`;

for (const r of rows) {
  const g = GROUPS[r.group] || { name: r.group, hoberman: [] };
  const phase = phaseOf(r);
  const needs = defaultNeeds(r.code);
  const sev = severityOf(r.levelRaw, r.code);
  yaml += `  - code: ${r.code}\n`;
  yaml += `    group: ${r.group}\n`;
  yaml += `    title: ${q(r.title)}\n`;
  yaml += `    criterion: ${q(r.criterion)}\n`;
  yaml += `    severity: ${sev}\n`;
  yaml += `    auto: ${autoOf(r.autoRaw)}\n`;
  yaml += `    phase: ${phase}\n`;
  yaml += `    enabled: ${phase === 1}\n`;
  yaml += `    needs: [${needs.join(", ")}]\n`;
  yaml += `    hoberman: [${g.hoberman.join(", ")}]\n`;
  if (PARAMS[r.code]) {
    yaml += `    params:\n`;
    for (const [k, v] of Object.entries(PARAMS[r.code]))
      yaml += typeof v === "string" ? `      ${k}: ${q(v)}\n` : `      ${k}: ${v}\n`;
  }
  yaml += `    fixture: tests/fixtures/${r.group}/${r.code}\n`;
}

// ---- 统计 ----
const p1 = rows.filter((r) => phaseOf(r) === 1);
// Tier 判定规则：**一条检查的 Tier = 它需要的最高权限输入**（有 tds/graph 就归 Tier-2，
// 即使它同时也只需 dsl 就能跑一半）——因为执行时机与降级行为由最贵的那个输入决定。
const tier = { "Tier-0 只需 DSL": 0, "Tier-1 需素材": 0, "Tier-2 需 TDS/图谱": 0, "Tier-3 逆向/汇总": 0 };
for (const r of p1) {
  const n = defaultNeeds(r.code);
  if (n.includes("reverse") || n.includes("scorecard") || n.includes("human") || n.includes("config")) tier["Tier-3 逆向/汇总"]++;
  else if (n.includes("tds") || n.includes("graph")) tier["Tier-2 需 TDS/图谱"]++;
  else if (n.includes("materials") || n.includes("stats")) tier["Tier-1 需素材"]++;
  else tier["Tier-0 只需 DSL"]++;
}
const byGroup = {};
for (const r of p1) byGroup[r.group] = (byGroup[r.group] || 0) + 1;
const allGroups = new Set(rows.map((r) => r.group));

console.log(`解析 ${rows.length} 条（应为 141）· 全量 ${allGroups.size} 组（应为 12）`);
if (rows.length !== 141) { console.error(`✗ 解析到 ${rows.length} 条，与清单 141 条不符 —— 正则或清单表格形状变了`); process.exit(1); }
if (allGroups.size !== 12) { console.error(`✗ 全量组数 ${allGroups.size} ≠ 12`); process.exit(1); }
if (Object.keys(byGroup).length !== 10) { console.error(`✗ 一期启用组数 ${Object.keys(byGroup).length} ≠ 10（ST/DV 应整组延后）`); process.exit(1); }
console.log(`一期 enabled: ${p1.length}（应为 93）· 延后: ${rows.length - p1.length}（应为 48）· 启用组数: ${Object.keys(byGroup).length}`);
if (p1.length !== 93) { console.error(`✗ 一期 ${p1.length} 条 ≠ 93 —— 延后标记（⏸）解析异常`); process.exit(1); }
console.log(`分组: ${JSON.stringify(byGroup)}`);
console.log(`severity 分布: ${JSON.stringify(p1.reduce((a, r) => ((a[severityOf(r.levelRaw, r.code)] = (a[severityOf(r.levelRaw, r.code)] || 0) + 1), a), {}))}`);
console.log(`非全自动（需 Agent 草案 + 人判，靠 needs 里的 human 识别）: ${p1.filter((r) => defaultNeeds(r.code).includes("human")).map((r) => r.code).join(", ")}`);
console.log(`auto=false 的条目: ${rows.filter((r) => autoOf(r.autoRaw) === false).map((r) => r.code).join(", ")}`);
console.log(`Tier 分布: ${JSON.stringify(tier)}`);
if (ambiguous.length) console.log(`⚠ 级别列含糊（error/warn 并列）: ${ambiguous.map((r) => r.code + "=" + r.levelRaw).join(" | ")}`);

if (process.argv.includes("--dry")) { console.log("\n[--dry] 未写盘"); process.exit(0); }
mkdirSync("src/semantics", { recursive: true });
writeFileSync(OUT, yaml, "utf8");
console.log(`\n✓ 已写 ${OUT}（${yaml.split("\n").length} 行）`);
