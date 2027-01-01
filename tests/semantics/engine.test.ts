/**
 * 端到端竖切测试（M2 的核心判据）。
 *
 * 一条链跑通：model.yaml → DSL 闭包解析 → 位置索引 → 规范包 → 规则引擎 → findings
 * → 门槛判定 → PR 评论格式。覆盖 engine / rule / rules/index / rules/anchors /
 * rules/cm / naming-pack 六个模块。
 *
 * 关键设计：**必须同时测「好模型不报」和「坏模型报得出」**。
 * 只测好模型的话，9 条 CM 规则全写成 no-op 也能通过 —— 那不是测试，是装饰。
 */
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { ModelExporter } from "@dbml/core";

import { buildPositions } from "../../src/dsl/positions.ts";
import { loadDefaultChecks } from "../../src/semantics/checks.ts";
import { checkProject, summarize, toPrComments } from "../../src/semantics/engine.ts";
import { fromDocument, isUsable, loadNamingPack } from "../../src/semantics/naming-pack.ts";
import { ALL_RULES, buildRegistry, implementedCodes } from "../../src/semantics/rules/index.ts";
import { runRules } from "../../src/semantics/rule.ts";
import type { Needs } from "../../src/semantics/checks.ts";

const SAMPLE_MANIFEST = "models/sample/model.yaml";
const NAMING_PACK = "config/naming.default.yaml";
const ALL_NEEDS: readonly Needs[] = [
  "dsl", "materials", "tds", "graph", "reverse", "stats", "scorecard", "human", "config", "datasource",
];
/** M5 的 SC 组 5 条走 Scorecard 后置判定，不经 ALL_RULES 注册表 */
const SC_POST_CODES = ["SC-001", "SC-002", "SC-003", "SC-004", "SC-005"] as const;

/** 建一个临时工程（manifest + 单个 dbml），返回 manifest 路径与清理函数 */
function tempProject(dbml: string, manifestExtra = ""): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "govio-proj-"));
  const entry = join(dir, "source.dbml").split("\\").join("/");
  writeFileSync(entry, dbml, "utf8");
  const manifest = join(dir, "model.yaml").split("\\").join("/");
  writeFileSync(
    manifest,
    ["name: t", "version: 0.1.0", "paradigm: 3nf", "inputs:", `  entry: ${entry}`, manifestExtra].join("\n"),
    "utf8"
  );
  return { path: manifest, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const codes = (fs: { code: string }[]) => fs.map((f) => f.code);
const SEV_RANK = { error: 0, warn: 1, info: 2, unknown: 3 } as const;

describe("规范包加载（CM-003/004/007/009 的判据来源）", () => {
  it("默认包可用，且关键判据都已配置", () => {
    const pack = loadNamingPack(NAMING_PACK);
    assert.equal(isUsable(pack), true, "默认包必须 usable，否则 CM-003/004/007 全降 unknown");
    assert.deepEqual(pack.findings, [], pack.findings.map((f) => f.message).join("\n"));
    assert.equal(pack.max_identifier_chars, 63);
    assert.ok(pack.identifier.reserved_words.includes("order"));
    assert.ok(pack.blacklist.exact.includes("tmp"));
    assert.ok(pack.types.allowed.includes("varchar"));
    assert.ok(pack.types.forbidden_usage.length >= 2);
    assert.equal(pack.naming.case_style, "snake_case");
  });

  it("默认包不开启会误报的启发式（§5：禁止同义词典式猜测）", () => {
    const pack = loadNamingPack(NAMING_PACK);
    // table_plural 必须为 none：singular 会与保留字规则冲突（order 是保留字 → 正确写法是 orders）
    assert.equal(pack.naming.table_plural, "none");
    // patterns 默认为空：内置辅音正则会把 qty / sku 误判成拼音缩写
    assert.deepEqual(pack.blacklist.patterns, []);
  });

  it("包文件不存在 → 退回内置空包 + CFG-056 warn，不抛（D28）", () => {
    const pack = loadNamingPack("config/nope.yaml");
    assert.equal(isUsable(pack), false);
    assert.ok(pack.findings.some((f) => f.code === "CFG-056"));
    assert.deepEqual(pack.types.allowed, [], "空包不检查类型白名单");
  });

  it("非法正则被报出来而不是静默失效（CFG-052）", () => {
    const pack = fromDocument({ blacklist: { patterns: ["[未闭合"] } }, "mem.yaml");
    assert.ok(pack.findings.some((f) => f.code === "CFG-052"));
    assert.deepEqual(pack.blacklist.badPatterns, ["[未闭合"]);
  });

  it("默认规范包相对模块解析：cwd 不在仓库时仍可用（#2）", () => {
    const p = tempProject('Table tmp {\n  id int [pk, definition: "x"]\n}\n');
    const prev = process.cwd();
    try {
      process.chdir(tmpdir());
      const rr = checkProject({ manifestPath: p.path });
      assert.equal(isUsable(rr.namingPack), true, "默认包不得因 cwd 变化退回 <builtin>");
      assert.ok(rr.findings.some((f) => f.code === "CM-004"), `应命中黑名单 tmp，实际 ${codes(rr.findings).join(",")}`);
    } finally {
      process.chdir(prev);
      p.cleanup();
    }
  });
});

describe("注册表与码表对齐（D24/D30）", () => {
  it("已实现规则 = 44 条（CM 9 · N3 13 · XS 7 · CV 1 · PH 8 · RV 6；N3-004/CV-009/DQ 按 owner 裁决不做），且码号都在产品码表里", () => {
    assert.deepEqual(implementedCodes(), [
      "CM-001", "CM-002", "CM-003", "CM-004", "CM-005", "CM-006", "CM-007", "CM-008", "CM-009",
      "CV-004",
      "N3-001", "N3-002", "N3-003", "N3-005", "N3-006", "N3-007",
      "N3-008", "N3-009", "N3-010", "N3-011", "N3-012", "N3-013", "N3-014",
      "PH-001", "PH-002", "PH-003", "PH-004", "PH-005", "PH-006", "PH-007", "PH-008",
      "RV-001", "RV-002", "RV-003", "RV-004", "RV-005", "RV-006",
      "XS-001", "XS-004", "XS-005", "XS-006", "XS-007", "XS-008", "XS-009",
    ]);
    const { checks } = loadDefaultChecks();
    const known = new Set(checks.map((c) => c.code));
    for (const code of implementedCodes()) assert.ok(known.has(code), `${code} 不在码表里（码号权威在清单）`);
  });

  it("注册表无重复码号；scope 都合法", () => {
    const reg = buildRegistry();
    assert.equal(reg.size, ALL_RULES.length);
    for (const r of ALL_RULES) assert.ok(["model", "table", "field", "ref"].includes(r.scope));
    assert.throws(() => buildRegistry([...ALL_RULES, ALL_RULES[0]!]), /重复注册/);
  });

  it("每条已实现规则在码表里都是 phase 1 且 enabled；Tier-0 组只有 dsl，PH-003/004 需 stats，RV 组要 reverse", () => {
    const { checks } = loadDefaultChecks();
    for (const code of implementedCodes()) {
      const c = checks.find((x) => x.code === code)!;
      assert.equal(c.phase, 1, `${code} 应是 phase 1`);
      assert.equal(c.enabled, true, `${code} 应 enabled`);
      if (code.startsWith("RV-")) {
        assert.ok(c.needs.includes("reverse"), `${code} 需要逆向输入（needs 含 reverse）`);
      } else {
        const expected = code === "PH-003" || code === "PH-004" ? ["dsl", "stats"] : ["dsl"];
        assert.deepEqual(c.needs, expected, `${code} 的 needs 应是 ${expected.join("+")}`);
      }
    }
  });
});

describe("样例工程：三主题域（M1 演示语料，含故意植入的 N3 违例）", () => {
  const r = checkProject({ manifestPath: SAMPLE_MANIFEST, namingPackPath: NAMING_PACK });

  it("工程加载成功，manifest 与解析都 ok", () => {
    assert.equal(r.ok, true, r.findings.map((f) => `${f.code} ${f.message}`).join("\n"));
    assert.ok(r.manifest);
    assert.equal(r.manifest!.paradigm, "3nf");
    assert.equal(r.parsed?.ok, true);
  });

  it("CM 组零违规（样例是按规范写的）", () => {
    const cm = r.findings.filter((f) => f.code.startsWith("CM-") && f.severity !== "info" && f.severity !== "unknown");
    assert.deepEqual(cm, [], cm.map((f) => `${f.code} ${f.path}:${f.line} ${f.message}`).join("\n"));
  });

  it("六表都跑到了；CM-006 不缺定义（每列都有 definition 或 Note）", () => {
    assert.equal(r.parsed!.json!.schemas![0].tables!.length, 6);
    assert.equal(r.findings.filter((f) => f.code === "CM-006").length, 0);
  });

  it("CM-005 对「已用 term_id 消歧」的跨域同名列只出 info，不出 error（O15）", () => {
    const cm5 = r.findings.filter((f) => f.code === "CM-005");
    assert.ok(cm5.every((f) => f.severity === "info"), `应全为 info，实际 ${cm5.map((f) => f.severity).join(",")}`);
    assert.ok(cm5.some((f) => /term_id/.test(f.message) && /消歧/.test(f.message)));
  });

  it("已实现规则全部有判定状态（PH-003/004 缺统计素材、RV 组缺逆向输入被 skip 并记 unknown；其余真跑）", () => {
    const needStats = new Set(["PH-003", "PH-004"]);
    for (const code of implementedCodes()) {
      assert.ok(!r.rules.unimplemented.includes(code), `${code} 不该在 unimplemented 里`);
      assert.ok(code in r.rules.states, `${code} 应有判定状态`);
      if (code.startsWith("RV-")) {
        assert.ok(r.rules.skipped.some((s) => s.code === code), `${code} 无逆向输入应被 skip`);
        assert.equal(r.rules.states[code], "unknown", `${code} 缺输入应记 unknown`);
      } else if (needStats.has(code)) {
        assert.ok(r.rules.skipped.some((s) => s.code === code), `${code} 缺统计素材应被 skip（降 unknown）`);
      } else assert.ok(!r.rules.skipped.some((s) => s.code === code), `${code} 只需 dsl，不该被 skip`);
    }
  });

  it("未实现的规则如实登记在 unimplemented（M2 之后的进度看板，不是漏跑）", () => {
    assert.ok(r.rules.unimplemented.includes("GV-001"), "GV 组（M3）尚未实现");
    assert.ok(r.rules.unimplemented.includes("N3-004"), "N3-004 按 owner 裁决不做");
    assert.ok(r.rules.unimplemented.includes("DQ-001"), "DQ 组按 owner 裁决不做检查规则");
    // 账要平：enabled = 已实现 + SC 后置五条 + 缺输入被 skip（且未实现） + 尚未实现（不重不漏）
    // PH-003/004 已实现但缺统计素材 → 先算在「已实现」里，不计入 skip 的那一份
    const enabled = r.checks.filter((c) => c.enabled).length;
    assert.equal(enabled, 93);
    const skippedUnimplemented = r.rules.skipped.filter((s) => !implementedCodes().includes(s.code)).length;
    assert.equal(
      implementedCodes().length + SC_POST_CODES.length + skippedUnimplemented + r.rules.unimplemented.length,
      enabled,
      `已实现 ${implementedCodes().length} + SC ${SC_POST_CODES.length} + skip ${skippedUnimplemented} + 未实现 ${r.rules.unimplemented.length} 应等于 enabled ${enabled}`
    );
    assert.deepEqual(r.rules.unimplemented.filter((c) => implementedCodes().includes(c)), [], "已实现的规则不该在 unimplemented 里");
    // needs 超出 [dsl] 的规则应进 skipped 而不是 unimplemented
    assert.ok(r.rules.skipped.some((s) => s.code === "GV-007"), "需外部输入的规则应被 skip");
  });

  it("findings 全局有序（severity → code → path → line → column）", () => {
    const f = r.findings;
    for (let i = 1; i < f.length; i++) {
      const a = f[i - 1]!, b = f[i]!;
      const cmp = SEV_RANK[a.severity] - SEV_RANK[b.severity]
        || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
        || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
        || a.line - b.line || a.column - b.column;
      assert.ok(cmp <= 0, `第 ${i} 项排序错乱：${a.code} ${a.path}:${a.line} vs ${b.code} ${b.path}:${b.line}`);
    }
  });

  it("样例里的两处故意传递依赖都被 N3-003 报出（规则真的判得出，不是 no-op）", () => {
    const n3 = r.findings.filter((f) => f.code === "N3-003");
    assert.equal(n3.length, 2, n3.map((f) => `${f.path}:${f.line} ${f.message}`).join("\n"));
    assert.ok(n3.some((f) => f.path === "models/sample/crm.dbml" && /region_code>region_name/.test(f.message)));
    assert.ok(n3.some((f) => f.path === "models/sample/order.dbml" && /product_id>product_name/.test(f.message)));
    assert.ok(n3.every((f) => f.severity === "error"));
  });

  it("门槛：样例含 error 级违例 → 不得定稿；PR 评论格式合规（A7）", () => {
    assert.equal(r.gate.pass, false, "样例故意留了 N3-003，门槛应拦住");
    assert.ok(r.gate.blocking.length > 0);
    assert.ok(r.gate.blocking.every((f) => f.severity === "error"));
    for (const line of toPrComments(r.findings).split("\n").filter(Boolean))
      assert.match(line, /^[^:]+:\d+:[A-Z][A-Z0-9]{1,3}-\d{3,4}:/, `应为 path:line:code:message，实际 ${line}`);
  });

  it("确定性：同工程两次校验字节一致（A1）", () => {
    const again = checkProject({ manifestPath: SAMPLE_MANIFEST, namingPackPath: NAMING_PACK });
    assert.equal(JSON.stringify(again.findings), JSON.stringify(r.findings));
    assert.equal(JSON.stringify(again.rules.states), JSON.stringify(r.rules.states));
    assert.equal(JSON.stringify(summarize(again.findings)), JSON.stringify(summarize(r.findings)));
  });

  it("每条 finding 都带真实路径与行列（F3/F7，不是 /main.dbml 假路径）", () => {
    assert.ok(r.findings.length > 0, "样例应至少有 info/unknown 级 finding（素材与 TDS 缺失）");
    for (const f of r.findings) {
      assert.ok(!/^\/?main\.dbml$/.test(f.path), `路径不应是 DBML 的假默认值：${f.path}`);
      assert.ok(f.line >= 1 && f.column >= 1);
      assert.ok(/\.(dbml|yaml)$/.test(f.path), `路径应指向真实文件：${f.path}`);
    }
  });
});

describe("坏模型：CM 规则必须真的报得出来", () => {
  // 每种植入的违规对应一条规则；只测好模型的话规则全写成 no-op 也能过
  const BAD = [
    'Table ORDER [',                              // CM-001 保留字 + CM-003 大写
    '  layer: "source",',
    '  kind: "entity",',
    '  domain: "crm"',
    '] {',
    '  id bigint [pk]',
    '  amount float [definition: "订单金额"]',     // CM-007 金额用浮点
    '  price decimal [definition: "单价"]',        // CM-008 decimal 无 precision
    '  CustomerName varchar(200) [definition: "客户名"]',  // CM-003 非 snake_case
    '  col_x varchar [definition: "x"]',          // CM-003 禁止前缀 + CM-007 varchar 无长度
    '}',
    '',
    'Table tmp_bak1 {',                           // CM-004 黑名单 + 数字结尾；CM-006 无定义
    '  averyveryveryveryveryveryveryveryveryveryveryveryveryveryveryverylongname int [pk]',  // CM-002 超长
    '}',
  ].join("\n");

  const proj = tempProject(BAD);
  after(() => proj.cleanup());

  const r = checkProject({ manifestPath: proj.path, namingPackPath: NAMING_PACK });
  const hit = (code: string) => r.findings.filter((f) => f.code === code);

  it("工程能加载（语法合法，只是不合规）", () => {
    assert.equal(r.ok, true, r.findings.map((f) => `${f.code} ${f.message}`).join("\n"));
  });

  it("CM-001 保留字 / CM-002 超长 / CM-003 风格与前缀 都命中", () => {
    assert.ok(hit("CM-001").length >= 1, `CM-001 应命中 ORDER，实际 ${codes(r.findings).join(",")}`);
    assert.match(hit("CM-001")[0]!.message, /保留字/);
    assert.ok(hit("CM-002").length >= 1, "CM-002 应命中超长名");
    assert.match(hit("CM-002")[0]!.message, /超过上限 63/);
    assert.ok(hit("CM-003").length >= 2, `CM-003 应命中大写表名 + 非 snake_case 字段 + col_ 前缀，实际 ${hit("CM-003").length}`);
  });

  it("CM-004 黑名单 / CM-006 缺定义 都命中", () => {
    assert.ok(hit("CM-004").length >= 1, `CM-004 应命中 tmp_bak1，实际 ${codes(r.findings).join(",")}`);
    assert.ok(hit("CM-006").length >= 1, "CM-006 应命中 tmp_bak1 表无 definition/Note");
  });

  it("CM-007 禁用组合（金额用 float、varchar 无长度）/ CM-008 decimal 无 precision 都命中", () => {
    const m7 = hit("CM-007").map((f) => f.message).join(" | ");
    assert.ok(hit("CM-007").length >= 2, `CM-007 应至少命中 float 金额 + varchar 无长度，实际 ${m7}`);
    assert.match(m7, /金额类字段禁用浮点/);
    assert.match(m7, /应声明长度/);
    assert.ok(hit("CM-008").length >= 1, "CM-008 应命中 decimal 无 precision");
    assert.match(hit("CM-008")[0]!.message, /未声明 precision/);
  });

  it("CM-007 目标方言只有 duckdb 时不要求 varchar 长度，但金额浮点仍报", () => {
    const p = tempProject(
      'Table t {\n  id bigint [pk, definition: "主键"]\n  code varchar [definition: "编码"]\n  amount float [definition: "金额"]\n}\n',
      "targets: [duckdb]"
    );
    try {
      const rr = checkProject({ manifestPath: p.path, namingPackPath: NAMING_PACK });
      const m7 = rr.findings.filter((f) => f.code === "CM-007");
      assert.equal(m7.length, 1, m7.map((f) => f.message).join(" | "));
      assert.match(m7[0]!.message, /金额类字段禁用浮点/);
      assert.doesNotMatch(m7[0]!.message, /应声明长度/);
    } finally { p.cleanup(); }
  });

  it("CM-007 多方言含 postgres 时仍要求 varchar 长度", () => {
    const p = tempProject(
      'Table t {\n  id bigint [pk, definition: "主键"]\n  code varchar [definition: "编码"]\n}\n',
      "targets: [duckdb, postgres]"
    );
    try {
      const rr = checkProject({ manifestPath: p.path, namingPackPath: NAMING_PACK });
      const m7 = rr.findings.filter((f) => f.code === "CM-007");
      assert.ok(m7.some((f) => /应声明长度/.test(f.message)), m7.map((f) => f.message).join(" | "));
    } finally { p.cleanup(); }
  });

  it("F9 回归：带参数的类型不被误判为「不在允许清单」", () => {
    // varchar(200) / decimal(18,2) 必须能匹配白名单里的 varchar / decimal
    const bad = hit("CM-007").map((f) => f.message).join(" | ");
    assert.ok(!/不在企业允许清单/.test(bad), `带参数类型被误报：${bad}`);
  });

  it("F9 回归：decimal(18,20)（scale > precision）这种真违规不会被漏掉", () => {
    const p = tempProject('Table t {\n  a decimal(18,20) [definition: "x"]\n}\n');
    try {
      const rr = checkProject({ manifestPath: p.path, namingPackPath: NAMING_PACK });
      const m = rr.findings.filter((f) => f.code === "CM-008").map((f) => f.message).join(" | ");
      assert.match(m, /scale\(20\) 大于 precision\(18\)/);
    } finally { p.cleanup(); }
  });

  it("CM-005 混合场景：已消歧 info 与未消歧 error 各自保留 severity，门槛不放行（#1/#7）", () => {
    const MIXED = [
      'Table a [',
      '  domain: "crm"',
      '] {',
      '  code varchar(32) [definition: "甲编码", term_id: "T_A_CODE"]',
      '  name varchar(64) [definition: "甲名称"]',
      "  Note: 'a'",
      '}',
      'Table b [',
      '  domain: "order"',
      '] {',
      '  code varchar(32) [definition: "乙编码", term_id: "T_B_CODE"]',
      '  name varchar(64) [definition: "乙名称"]',
      "  Note: 'b'",
      '}',
    ].join("\n");
    const p = tempProject(MIXED);
    try {
      const rr = checkProject({ manifestPath: p.path, namingPackPath: NAMING_PACK });
      const cm5 = rr.findings.filter((f) => f.code === "CM-005");
      const resolved = cm5.find((f) => /列名 "code"/.test(f.message));
      const unresolved = cm5.find((f) => /列名 "name"/.test(f.message));
      assert.equal(resolved?.severity, "info", "已消歧应保持 info");
      assert.equal(unresolved?.severity, "error", "未消歧是真违规，不得被 info 压平");
      assert.equal(rr.gate.pass, false, "有 error 级违规时不得通过门槛");
      assert.ok(rr.gate.blocking.includes(unresolved!));
    } finally { p.cleanup(); }
  });

  it("CM-005 表级同口径（O15）：跨域未挂 term_id → error；双 term_id → info；同域不报", () => {
    const tableCase = (domainA: string, termA: string, domainB: string, termB: string): string => {
      const block = (schema: string, domain: string, definition: string, term: string, note: string): string[] => [
        `Table ${schema}.thing [`,
        `  domain: "${domain}",`,
        `  definition: "${definition}"${term !== "" ? "," : ""}`,
        ...(term !== "" ? [`  term_id: "${term}"`] : []),
        "] {",
        '  id bigint [pk, definition: "主键"]',
        `  Note: '${note}'`,
        "}",
      ];
      return [
        ...block("s1", domainA, "甲实体", termA, "t1"),
        ...block("s2", domainB, "乙实体", termB, "t2"),
      ].join("\n");
    };
    const errP = tempProject(tableCase("crm", "", "sales", ""));
    try {
      const rr = checkProject({ manifestPath: errP.path, namingPackPath: NAMING_PACK });
      const hit = rr.findings.find((f) => f.code === "CM-005" && /表名 "thing"/.test(f.message));
      assert.equal(hit?.severity, "error", "跨域同名表不同义且未挂 term_id → error");
    } finally { errP.cleanup(); }
    const infoP = tempProject(tableCase("crm", "T_A", "sales", "T_B"));
    try {
      const rr = checkProject({ manifestPath: infoP.path, namingPackPath: NAMING_PACK });
      const hits = rr.findings.filter((f) => f.code === "CM-005" && /表名 "thing"/.test(f.message));
      assert.ok(hits.length === 1 && hits[0]!.severity === "info", "双 term_id 消歧应降 info");
    } finally { infoP.cleanup(); }
    const sameDomainP = tempProject(tableCase("crm", "", "crm", ""));
    try {
      const rr = checkProject({ manifestPath: sameDomainP.path, namingPackPath: NAMING_PACK });
      assert.deepEqual(
        rr.findings.filter((f) => f.code === "CM-005" && /表名 "thing"/.test(f.message)),
        [],
        "同 domain 内同名表不构成 CM-005"
      );
    } finally { sameDomainP.cleanup(); }
  });

  it("门槛生效：有 error 级 finding → gate.pass = false 且阻塞清单非空（A9 雏形）", () => {
    assert.equal(r.gate.pass, false, "CM-002/003/007/008 是 error 级，应阻塞定稿");
    assert.ok(r.gate.blocking.length >= 1);
    assert.ok(r.gate.blocking.every((f) => f.severity === "error"));
  });

  it("缺规范包时 CM-003/004/007/009 降 unknown，而不是全报违规（宁可 unknown 不误报）", () => {
    const noPack = checkProject({ manifestPath: proj.path, namingPackPath: "config/nope.yaml" });
    const unk = noPack.findings.filter((f) => f.severity === "unknown" && f.code.startsWith("CM-"));
    assert.ok(unk.length >= 1, `应产出 CM- 的 unknown，实际 ${codes(noPack.findings).join(",")}`);
    assert.match(unk[0]!.message, /未加载企业规范包/);
    // 不依赖规范包的 CM-001/002/005/006/008 照常判
    assert.ok(noPack.findings.some((f) => f.code === "CM-002"), "CM-002 不依赖规范包，应照常命中");
  });

  it("manifest 可指定自己的规范包（naming_pack 字段生效）", () => {
    const custom = tempProject(BAD, `naming_pack: ${NAMING_PACK}`);
    try {
      const rc = checkProject({ manifestPath: custom.path });
      assert.equal(rc.manifest!.naming_pack, NAMING_PACK);
      assert.equal(isUsable(rc.namingPack), true);
      assert.ok(rc.findings.some((f) => f.code === "CM-003"), "用 manifest 指定的包应能判 CM-003");
    } finally { custom.cleanup(); }
  });

  it("规则抛错时引擎不崩，转成 error finding 并记入 errors（一条规则炸不毁整轮）", () => {
    const reg = new Map(buildRegistry());
    reg.set("CM-002", { code: "CM-002", scope: "table", run: () => { throw new Error("故意炸"); } });
    const report = runRules(reg, r.checks, {
      manifest: r.manifest!,
      model: r.parsed!.json!,
      positions: buildPositions(r.parsed!.database, r.manifest!.inputs.entry),
      namingPack: r.namingPack,
    });
    assert.ok(report.errors.some((e) => e.code === "CM-002"), "应记录规则异常");
    assert.ok(report.findings.some((f) => f.code === "CM-002" && /执行异常/.test(f.message)));
    // 其余规则照常跑完
    assert.ok(report.findings.some((f) => f.code === "CM-001"));
  });
});

describe("编辑时防抖：只跑 needs=[dsl] 的规则（D28）", () => {
  it("默认 available 下需外部输入的规则全部 skip 且状态为 unknown", () => {
    const r = checkProject({ manifestPath: SAMPLE_MANIFEST, namingPackPath: NAMING_PACK });
    const skipped = r.rules.skipped;
    assert.ok(skipped.length > 0);
    assert.ok(skipped.every((s) => s.missing.length > 0));
    for (const s of skipped) assert.equal(r.rules.states[s.code], "unknown");
    assert.ok(skipped.some((s) => s.code === "DQ-003" && s.missing.includes("tds")), "Tier-2 的 DQ-003 需 tds，应被 skip");
  });

  it("放开 available 后 skip 减少（模拟保存时机的全量校验）", () => {
    const full = checkProject({ manifestPath: SAMPLE_MANIFEST, namingPackPath: NAMING_PACK, available: ALL_NEEDS });
    const editOnly = checkProject({ manifestPath: SAMPLE_MANIFEST, namingPackPath: NAMING_PACK });
    assert.ok(full.rules.skipped.length < editOnly.rules.skipped.length,
      `全量时机 skip 应更少：${full.rules.skipped.length} vs ${editOnly.rules.skipped.length}`);
  });
});

describe("输出形态", () => {
  it("summarize 四态计数之和 = findings 总数", () => {
    const r = checkProject({ manifestPath: SAMPLE_MANIFEST, namingPackPath: NAMING_PACK });
    const s = summarize(r.findings);
    assert.equal(s.error! + s.warn! + s.info! + s.unknown!, r.findings.length);
  });

  it("toPrComments 空输入给空串，不产出孤行", () => {
    assert.equal(toPrComments([]), "");
  });

  it("manifest 缺 entry 指向的文件 → CFG-060 error，不抛", () => {
    const p = tempProject("Table t {\n id int [pk]\n}\n");
    // 改掉 entry 指向不存在的文件（version 必须加引号：YAML 会把 1.10 当数字 1.1）
    const dir = p.path.replace(/model\.yaml$/, "");
    writeFileSync(p.path, `name: t\nversion: "1.0.0"\nparadigm: 3nf\ninputs:\n  entry: ${dir}nope.dbml\n`, "utf8");
    try {
      const r = checkProject({ manifestPath: p.path });
      assert.equal(r.ok, false);
      assert.ok(r.findings.some((f) => f.code === "CFG-060"), codes(r.findings).join(","));
    } finally { p.cleanup(); }
  });

  it("version 写成数字（YAML 隐式类型）时报可读错误，而不是含糊的「缺 version」", () => {
    const p = tempProject("Table t {\n id int [pk]\n}\n");
    writeFileSync(p.path, "name: t\nversion: 1.10\nparadigm: 3nf\ninputs:\n  entry: x.dbml\n", "utf8");
    try {
      const r = checkProject({ manifestPath: p.path });
      const f = r.findings.find((x) => x.code === "CFG-024");
      assert.ok(f, codes(r.findings).join(","));
      assert.match(f!.message, /请加引号/, "错误消息应告诉用户怎么修");
      assert.match(f!.message, /1\.1/, "应指出 YAML 把 1.10 当成了 1.1");
    } finally { p.cleanup(); }
  });

  it("类型归一在 DDL 导出前生效（R1）：样例导出不含带引号的参数化类型", () => {
    const r = checkProject({ manifestPath: SAMPLE_MANIFEST, namingPackPath: NAMING_PACK });
    assert.ok(r.parsed?.database);
    const ddl = ModelExporter.export(r.parsed!.database!, "postgres") as string;
    assert.doesNotMatch(ddl, /"[a-z]+\(\d/, "归一后不应出现带引号的参数化类型");
  });
});
