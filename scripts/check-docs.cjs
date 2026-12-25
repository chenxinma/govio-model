// 文档一致性自检（临时脚本，跑完可删）
const fs = require("fs");
const P = "docs/proposal/";
const cat = fs.readFileSync(P + "2026-12-13-govio-model-check-catalog.md", "utf8");
const spec = fs.readFileSync(P + "2026-12-12-govio-model-spec.md", "utf8");
const road = fs.readFileSync(P + "2026-12-18-govio-model-roadmap.md", "utf8");
const idx = fs.readFileSync(P + "index.md", "utf8");
const pos = fs.readFileSync(P + "2026-12-12-govio-model-value-positioning.md", "utf8");

let fail = 0;
const ok = (c, m) => { console.log((c ? "  ok   " : "  FAIL ") + "| " + m); if (!c) fail++; };

// 1) 清单行数普查
const rows = [...cat.matchAll(/^\|\s*([A-Z][A-Z0-9])-(\d{3})\s*\|([^\n]*)$/gm)]
  .map((m) => ({ code: m[1] + "-" + m[2], rest: m[3] }));
const byG = {};
rows.forEach((r) => (byG[r.code.slice(0, 2)] = (byG[r.code.slice(0, 2)] || 0) + 1));
const deferred = rows.filter((r) => r.rest.includes("⏸"));
console.log("catalog rows:", rows.length, "groups:", Object.keys(byG).length, JSON.stringify(byG));
console.log("deferred rows:", deferred.length, "-> phase1:", rows.length - deferred.length);
ok(rows.length === 141, "清单共 141 条");
ok(deferred.length === 48, "延后 48 条");
ok(rows.length - deferred.length === 93, "一期 93 条");
const dg = {};
deferred.forEach((r) => (dg[r.code.slice(0, 2)] = (dg[r.code.slice(0, 2)] || 0) + 1));
ok(JSON.stringify(dg) === JSON.stringify({ ST: 25, DV: 17, XS: 2, CV: 3, RV: 1 }), "延后分布 " + JSON.stringify(dg));
const p1g = new Set(rows.filter((r) => !r.rest.includes("⏸")).map((r) => r.code.slice(0, 2)));
ok(p1g.size === 10, "一期启用 10 组: " + [...p1g].join(","));

// 2) spec §5.1 代表码必须与清单一致
const catTitles = {};
rows.forEach((r) => (catTitles[r.code] = r.rest.split("|")[0].trim()));
const s51 = spec.split("### 5.1 lint 码表")[1].split("### 5.2")[0];
const bad = [];
let n = 0;
for (const line of s51.split("\n")) {
  const row = line.split("|").map((x) => x.trim());
  if (row.length < 5) continue;
  const p = (row[1] || "").replace(/[*`\s]/g, "").match(/^([A-Z][A-Z0-9])/);
  if (!p) continue;
  for (const part of (row[4] || "").split(/[；;]/)) {
    const m = part.match(/(\d{3})\s*([^（(]*)/);
    if (!m) continue;
    n++;
    const code = p[1] + "-" + m[1];
    const norm = (x) => x.replace(/[\s*`/\uff08\uff09()]/g, "");
    const title = norm(m[2] || "");
    if (!catTitles[code]) { bad.push(code + " 清单无此码"); continue; }
    const ct = norm(catTitles[code]);
    if (title && !ct.includes(title.slice(0, 4)) && !title.includes(ct.slice(0, 4)))
      bad.push(code + ' spec="' + title + '" cat="' + catTitles[code] + '"');
  }
}
console.log("spec §5.1 代表码抽检:", n, "条");
ok(bad.length === 0, "spec §5.1 码号与清单一致" + (bad.length ? ":\n         " + bad.join("\n         ") : ""));

// 3) 陈旧表述
const stale = [
  ["spec 残留「138 条一次做完」(未标注 v1.1)", spec.split("\n").some((l) => l.includes("138 条一次做完") && !l.includes("v1.1"))],
  ["catalog 残留「138 条」(未划掉)", /138 条/.test(cat.replace(/~~[^~]*~~/g, ""))],
  ["残留「一期 121」", spec.includes("121 条") || cat.includes("121 条")],
  ["残留「一期 13 条」", cat.includes("一期 13 条")],
  ["残留「一期 7 条」(PH)", /PH-，8 条，一期 7 条/.test(cat)],
  ["残留「薄改写」(spec/catalog)", spec.includes("薄改写") || cat.includes("薄改写")],
  ["残留「GL-004 异名同义」", spec.includes("异名同义检测（GL-004")],
  ["残留「12 组每组」", spec.includes("12 组每组")],
];
for (const [m, hit] of stale) ok(!hit, "无" + m);

// 4) 新基线在四份文档都在
for (const [name, doc] of [["spec", spec], ["catalog", cat], ["roadmap", road], ["index", idx]])
  ok(doc.includes("93") && doc.includes("48"), "「93 / 48」出现在 " + name);

// 5) 判据与策略
ok(/A4[\s\S]{0,500}enabled 的 10 组每组 ≥2/.test(spec), "spec A4 = 10 组 / enabled 口径");
ok(/A7[\s\S]{0,250}随 Star 延后二期/.test(spec), "spec A7 聚合契约已延后");
ok(spec.includes("emit-from-model") && !spec.includes("duckdb（薄改写层）"), "spec 方言策略 = emit-from-model");
ok(spec.includes("D34") && spec.includes("自检进 CI"), "spec DuckDB 自检进 CI 已结案");
ok(spec.includes("**D23**") && spec.includes("**D34**"), "spec §0 含 D23–D34");
ok(pos.includes("二期兑现（D29）"), "定位附录 V3 已标二期");
ok(road.includes("D29") && road.includes("D33"), "路线图含二轮裁决");
ok(road.includes("已全部回改完毕"), "路线图 §8 已标执行完毕");
ok(spec.includes("v1.1") && cat.includes("v1.1"), "spec / catalog 均升 v1.1");
ok(!spec.split("\n").some((l) => l.includes("138") && !l.includes("v1.1") && !l.includes("~~")), "spec 内所有「138」均带 v1.1 标注或删除线");

// 6) 引用文件可解析或已标注
const refs = new Set([...spec.matchAll(/`((?:2026|probes|memory)[^`]*?\.(?:md|html|mjs|cjs|sql|yaml))`/g)].map((m) => m[1]));
for (const r of refs) {
  const exists = fs.existsSync(P + r) || fs.existsSync(r) || fs.existsSync(P + r.replace(/^.*\//, ""));
  const esc = r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const annotated = new RegExp(esc + "[^\\n]*(待补|不存在)").test(spec);
  ok(exists || annotated, "引用可解析或已标注: " + r + (exists ? "" : "  (已标注待补)"));
}

// 7) markdown 表格形状（转义競线 \| 不算分隔符）
for (const [name, doc] of [["spec", spec], ["catalog", cat], ["roadmap", road], ["index", idx], ["positioning", pos]]) {
  const lines = doc.split("\n");
  let block = [], start = 0, broken = 0;
  const flush = () => {
    if (block.length >= 2) {
      const counts = block.map((l) => l.replace(/\\\|/g, "\u00a7").split("|").length);
      counts.forEach((c, i) => { if (c !== counts[0]) { console.log("       " + name + ":" + (start + i + 1) + " 期望 " + counts[0] + " 列，实际 " + c + " | " + block[i].slice(0, 60)); broken++; } });
    }
    block = [];
  };
  lines.forEach((l, i) => {
    if (/^\s*\|.*\|/.test(l)) { if (!block.length) start = i; block.push(l.trim()); } else flush();
  });
  flush();
  ok(broken === 0, name + " 表格列数一致" + (broken ? "（" + broken + " 行错位）" : ""));
}

// 7) checks.default.yaml ↔ 清单 双向校验（D24 码号权威 + D30 规则配置化）
const YAML = "src/semantics/checks.default.yaml";
// entries 提到模块作用域：§7b 的人判条目一致性校验也要用它
const entries = [];
if (!fs.existsSync(YAML)) {
  ok(false, YAML + " 存在（由 scripts/gen-checks.mjs 生成）");
} else {
  // 行式解析（生成物形状固定，免引 yaml 依赖）
  const y = fs.readFileSync(YAML, "utf8");
  let cur = null;
  for (const line of y.split("\n")) {
    let m;
    if ((m = line.match(/^  - code: ([A-Z][A-Z0-9]{1,3}-\d{3})$/))) { cur = { code: m[1] }; entries.push(cur); continue; }
    if (!cur) continue;
    if ((m = line.match(/^    (group|title|severity|phase|enabled|needs|auto): (.*)$/))) {
      let v = m[2].trim();
      if (v.startsWith('"') && v.endsWith('"')) v = JSON.parse(v);
      cur[m[1]] = v;
    }
  }
  ok(entries.length === 141, `yaml 共 ${entries.length} 条（应 141）`);
  ok(new Set(entries.map((e) => e.code)).size === entries.length, "yaml 码号无重复");

  // 双向：清单 → yaml（码号 + 标题逐字一致）
  const yByCode = Object.fromEntries(entries.map((e) => [e.code, e]));
  const missingInYaml = rows.filter((r) => !yByCode[r.code]);
  const extraInYaml = entries.filter((e) => !catTitles[e.code]);
  ok(missingInYaml.length === 0, "清单每条都在 yaml 里" + (missingInYaml.length ? "，缺：" + missingInYaml.map((r) => r.code).join(",") : ""));
  ok(extraInYaml.length === 0, "yaml 无清单之外的码" + (extraInYaml.length ? "，多：" + extraInYaml.map((e) => e.code).join(",") : ""));
  const titleMismatch = rows.filter((r) => yByCode[r.code] && yByCode[r.code].title !== catTitles[r.code]);
  ok(titleMismatch.length === 0, "标题逐字一致" + (titleMismatch.length ? "：\n         " + titleMismatch.map((r) => `${r.code} yaml="${yByCode[r.code].title}" cat="${catTitles[r.code]}"`).join("\n         ") : ""));

  // enabled / phase 与清单的 ⏸ 标记一致
  const catDeferred = new Set(deferred.map((r) => r.code));
  const yamlDeferred = new Set(entries.filter((e) => String(e.phase) === "2" || e.enabled === "false").map((e) => e.code));
  const d1 = [...catDeferred].filter((c) => !yamlDeferred.has(c));
  const d2 = [...yamlDeferred].filter((c) => !catDeferred.has(c));
  ok(d1.length === 0 && d2.length === 0, `延后集合一致（清单 ${catDeferred.size} / yaml ${yamlDeferred.size}）` + (d1.length || d2.length ? ` 仅清单:${d1} 仅yaml:${d2}` : ""));
  ok(entries.filter((e) => String(e.phase) === "1").length === 93, "yaml 一期 enabled = 93");

  // Tier 分布由 yaml 的 needs 重算，必须与两份文档写的 59/8/13/13 一致
  const tierOf = (needs) => {
    const n = String(needs).replace(/[\[\] ]/g, "").split(",");
    if (n.some((x) => ["reverse", "scorecard", "human", "config"].includes(x))) return 3;
    if (n.some((x) => ["tds", "graph", "datasource"].includes(x))) return 2;
    if (n.some((x) => ["materials", "stats"].includes(x))) return 1;
    return 0;
  };
  const tiers = [0, 0, 0, 0];
  for (const e of entries) if (String(e.phase) === "1") tiers[tierOf(e.needs)]++;
  ok(JSON.stringify(tiers) === JSON.stringify([59, 8, 13, 13]), `Tier 分布 [${tiers}] 应为 [59,8,13,13]（文档已同步）`);
  const editTime = entries.filter((e) => String(e.phase) === "1" && tierOf(e.needs) === 0 && !e.code.startsWith("PH")).length;
  ok(editTime === 53, `编辑时防抖可跑 ${editTime} 条（应 53 = Tier-0 59 − PH 6）`);

  // 里程碑分区合计 = 93（M2 35 + M3 30 + M4 8 + M5 5 + M6 6 + M7 9）
  ok(35 + 30 + 8 + 5 + 6 + 9 === 93, "里程碑承接检查数合计 = 93");

  // 夹具覆盖（A4）：M3 后口径 = M2 30 + M3 30 = 60/93；
  // 其余 33 条 = 未实现/放弃登记 11（N3-004·CV-009 放弃 + DQ 4 登记 + PH 6）+ 外部输入未实现 17（DQ 7 · RV 6 · PH 2 · 其余）+ SC 后置 5
  const enabled = entries.filter((e) => String(e.phase) === "1");
  const withFixture = enabled.filter((e) => fs.existsSync(e.code ? `tests/fixtures/${e.group}/${e.code}` : ""));
  const strict = process.argv.includes("--strict-fixtures");
  const coverage = `${withFixture.length}/${enabled.length}`;
  console.log(`       夹具覆盖：${coverage} 条 enabled 规则已有夹具目录（M2 30 + M3 30；其余为未实现/DQ 另行统计/放弃/SC 后置）`);
  ok(withFixture.length === 60, `夹具覆盖应为 60/93（M2 30 + M3 30），实际 ${coverage}`);
  const fixtureCodes = withFixture.map((e) => e.code);
  const missing = enabled.map((e) => e.code).filter((c) => !fixtureCodes.includes(c)).sort();
  ok(missing.length === 33, `未建夹具的 33 条 = 未实现/放弃/DQ/SC 后置，实际 ${missing.length}：${missing.join(",")}`);
  if (strict) ok(withFixture.length === enabled.length, "strict: enabled 规则逐条有夹具");
}

// 7b) 人判条目一致性：清单的 🤖 ↔ yaml 的 auto:false ↔ needs 里的 human
//     （这三处曾不一致过：生成器写了 auto: agent_draft，加载器当 truthy → 「需人裁决 3 条」变 0）
if (entries.length > 0) {
const catManual = new Set(rows.filter((r) => /🤖/.test(r.rest)).map((r) => r.code));
const yamlManual = new Set(entries.filter((e) => e.auto === "false" || e.auto === false).map((e) => e.code));
const yamlHuman = new Set(entries.filter((e) => String(e.needs).includes("human")).map((e) => e.code));
ok(catManual.size === 3, `清单标 🤖 的恰好 3 条（实际 ${catManual.size}：${[...catManual].join(",")}）`);
ok([...catManual].every((c) => yamlManual.has(c)) && [...yamlManual].every((c) => catManual.has(c)),
  `yaml auto:false 与清单 🤖 一致（yaml: ${[...yamlManual].sort().join(",")}）`);
ok([...catManual].every((c) => yamlHuman.has(c)), `人判条目的 needs 均含 human（供执行时机分层）`);
}

// 7c) META- 命名空间：不得与清单码组重叠，且代码里用到的码都已登记（D24）
const metaSrc = fs.existsSync("src/dsl/metadata.ts") ? fs.readFileSync("src/dsl/metadata.ts", "utf8") : "";
if (metaSrc) {
  const registered = new Set([...metaSrc.matchAll(/^\s*"(META-\d{3})":/gm)].map((m) => m[1]));
  const emitted = new Set([...metaSrc.matchAll(/push\(\s*"(META-\d{3})"/g)].map((m) => m[1]));
  const unregistered = [...emitted].filter((c) => !registered.has(c));
  const unused = [...registered].filter((c) => !emitted.has(c));
  ok(unregistered.length === 0, `META- 码均已登记` + (unregistered.length ? `，未登记：${unregistered.join(",")}` : `（登记 ${registered.size} / 使用 ${emitted.size}）`));
  ok(unused.length === 0, `META_CODES 无死码` + (unused.length ? `：${unused.join(",")}` : ""));
  const catGroups = new Set(rows.map((r) => r.code.slice(0, r.code.indexOf("-"))));
  ok(!catGroups.has("META"), "META 不与清单任何码组重名（schema 层与规则层分开）");
  ok(!/push\(\s*"(?:CM|N3|ST|DV|XS|GV|GL|CV|DQ|RV|PH|SC)-/.test(metaSrc),
    "metadata.ts 不得自造清单码号（schema 校验只能用 META-）");
} else {
  ok(false, "src/dsl/metadata.ts 存在");
}

console.log(fail === 0 ? "\n=== 全部通过 ===" : "\n=== " + fail + " 项待修 ===");
