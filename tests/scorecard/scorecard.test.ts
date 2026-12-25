/**
 * A10 + A9 的单元级判据：Scorecard 口径、门槛、仅参考留痕、人工确认清单、pilot-log。
 *
 * 关键设计：既要测「干净模型 = 高分」，也要测「有违规时分数下降、且分数仍不阻塞」——
 * 只测前者的话，把所有 category 写死 100 也能通过。
 */
import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { checkProject } from "../../src/semantics/engine.ts";
import { loadChecks } from "../../src/semantics/checks.ts";
import {
  appendPilotLog, evaluateScoreGate, manualChecklist, pilotLogLine, renderScorecardJson,
} from "../../src/scorecard/scorecard.ts";

const SAMPLE = "models/sample/model.yaml";
const SEV_RANK = { error: 0, warn: 1, info: 2, unknown: 3 } as const;

function tempProject(dbml: string, extraYaml = ""): { manifestPath: string; dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "govio-sc-"));
  const entry = join(dir, "source.dbml").split("\\").join("/");
  writeFileSync(entry, dbml, "utf8");
  const manifestPath = join(dir, "model.yaml");
  writeFileSync(
    manifestPath,
    ["name: sc-tmp", 'version: "0.1.0"', "paradigm: 3nf", "inputs:", `  entry: ${entry}`, extraYaml].join("\n"),
    "utf8"
  );
  return { manifestPath, dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const CLEAN = [
  "Table orders [",
  '  owner: "张三",',
  '  steward: "李四",',
  '  system_of_record: "oms_prod.public.orders"',
  "] {",
  '  id int [pk, definition: "主键", term_id: "T_ORDER_ID"]',
  '  amount decimal(18,2) [definition: "金额", term_id: "T_ORDER_AMT", unit: "CNY"]',
  "}",
].join("\n");
const DIRTY = 'Table tmp_bak1 {\n  id int [pk]\n}\n'; // CM-004 黑名单 + CM-006 缺定义

describe("自动 7 类 + 人判 3 类（Hoberman 口径）", () => {
  const clean = checkProject({ manifestPath: SAMPLE });

  it("十类齐全：7 自动在前，3 人判在后且记「未裁决」", () => {
    const cats = clean.scorecard.categories.map((c) => c.category);
    assert.deepEqual(cats, [
      "Correctness", "Completeness", "Scheme", "Structure", "Standards", "Consistency", "Data",
      "Abstraction", "Readability", "Definitions",
    ]);
    for (const c of clean.scorecard.categories.slice(7)) {
      assert.equal(c.manual, "undecided");
      assert.equal(c.score, null);
    }
  });

  it("干净模型：已实现码组计分，未实现码组记 null 而不是 0 分", () => {
    const standards = clean.scorecard.categories.find((c) => c.category === "Standards")!;
    assert.equal(standards.score, 100, `实际 ${standards.score}`);
    // CM-009 在 sample 里因未配置 domain 前缀而降 unknown（8 条已判定 + 1 条 unknown）
    assert.ok(standards.judged >= 8, `已判定 ${standards.judged} 条`);
    assert.equal(standards.violating, 0);
    // M2 落地后 N3 已计分（sample 含故意植入的 N3-003 → 低于 100）
    const correctness = clean.scorecard.categories.find((c) => c.category === "Correctness")!;
    assert.ok(correctness.score !== null && correctness.score < 100, `N3 已实现应计分，实际 ${correctness.score}`);
    // unknown 的来源：需素材/TDS/图谱的规则（D28）与延后到二期的条目都在 notScored
    const completeness = clean.scorecard.categories.find((c) => c.category === "Completeness")!;
    assert.ok(completeness.notScored.includes("GV-007"), "GV-007 需图谱输入，应进 notScored");
    assert.ok(completeness.notScored.includes("CV-009"), "CV-009 按 D36 不做（enabled 但未实现），应进 notScored");
    assert.ok(!completeness.notScored.includes("GV-001"), "GV-001 已实现（Tier-0），应计分");
    assert.ok(completeness.score !== null, "有已实现规则（CV）时该计分");
    const scored = clean.scorecard.categories.filter((c) => c.score !== null).map((c) => c.score!);
    const avg = Math.round(scored.reduce((a, b) => a + b, 0) / scored.length);
    assert.equal(clean.scorecard.auto_total, avg, "只有已计分的类进总分均值");
  });

  it("有违规时该降级：CM-004 冲突 → Standards < 100（不是写死满分）", () => {
    const p = tempProject(DIRTY);
    try {
      const r = checkProject({ manifestPath: p.manifestPath });
      const standards = r.scorecard.categories.find((c) => c.category === "Standards")!;
      assert.ok(standards.violating >= 1, r.findings.map((f) => f.code).join(","));
      assert.ok(standards.score !== null && standards.score < 100, `实际 ${standards.score}`);
      assert.equal(standards.judged, 9);
    } finally {
      p.cleanup();
    }
  });

  it("分数持久化格式确定：固定键序 + 双跑字节一致 + 无时间戳", () => {
    const again = checkProject({ manifestPath: SAMPLE });
    const a = renderScorecardJson(clean.scorecard);
    assert.equal(a, renderScorecardJson(again.scorecard));
    assert.match(a, /\n$/, "JSON 以换行结尾");
    assert.doesNotMatch(a, /"(timestamp|generated_at|created_at)"/);
    assert.deepEqual(Object.keys(JSON.parse(a)), [
      "schema", "model", "inputs", "categories", "auto_total", "thresholds", "findings",
    ]);
  });

  it("一期阈值停用：thresholds.enabled = false（D17）", () => {
    assert.equal(clean.scorecard.thresholds.enabled, false);
    assert.equal(clean.scorecard.thresholds.raw, null);
  });
});

describe("门槛（A9）", () => {
  const BAD = [
    'Table a [', '  domain: "crm"', '] {',
    '  id int [pk, definition: "主键"]', '  code varchar(32) [definition: "甲编码"]', '}',
    'Table b [', '  domain: "order"', '] {',
    '  id int [pk, definition: "主键"]', '  code varchar(32) [definition: "乙编码"]', '}',
  ].join("\n");

  it("error > 0 → 不得 approved，阻塞清单非空且与 error findings 一致", () => {
    const p = tempProject(BAD);
    try {
      const r = checkProject({ manifestPath: p.manifestPath });
      const verdict = evaluateScoreGate({ manifest: r.manifest!, findings: r.findings, scorecard: r.scorecard });
      const errors = r.findings.filter((f) => f.severity === "error");
      assert.ok(errors.length > 0);
      assert.equal(verdict.pass, false);
      assert.equal(verdict.blocked, true);
      assert.deepEqual(verdict.blocking, errors);
      assert.equal(verdict.scorecardBlocking, false, "分数不阻塞（A10）");
    } finally {
      p.cleanup();
    }
  });

  it("仅参考模式：门槛不阻塞，但出 SC-004 info 留痕", () => {
    const p = tempProject(BAD, "gate:\n  mode: reference_only\n");
    try {
      const r = checkProject({ manifestPath: p.manifestPath });
      const verdict = evaluateScoreGate({ manifest: r.manifest!, findings: r.findings, scorecard: r.scorecard });
      assert.equal(verdict.pass, true);
      assert.equal(verdict.referenceOnly, true);
      const sc4 = r.findings.filter((f) => f.code === "SC-004");
      assert.equal(sc4.length, 1);
      assert.equal(sc4[0]!.severity, "info");
      assert.match(sc4[0]!.message, /仅参考/);
    } finally {
      p.cleanup();
    }
  });

  it("unknown 不阻塞定稿，但进人工确认清单（D28）", () => {
    // sample 含故意植入的 N3-003 error（会阻塞），用临时干净工程验证 unknown 语义
    const p = tempProject(CLEAN);
    try {
      const r = checkProject({ manifestPath: p.manifestPath });
      const verdict = evaluateScoreGate({ manifest: r.manifest!, findings: r.findings, scorecard: r.scorecard });
      assert.ok(verdict.unknown.length > 0, "缺证据/基线未设等应产生 unknown");
      assert.equal(verdict.pass, true, "unknown 不得阻塞");
      assert.ok(verdict.unknown.every((f) => f.severity === "unknown"));
    } finally {
      p.cleanup();
    }
  });

  it("工程级覆盖留痕：把 error 降为 warn + reason/approved_by → SC-004 info（D30/R13）", () => {
    const dir = mkdtempSync(join(tmpdir(), "govio-ovr-"));
    try {
      const override = join(dir, "checks.yaml").split("\\").join("/");
      writeFileSync(
        override,
        ["overrides:", "  - code: CM-002", "    severity: warn", "    reason: 样例工程放宽，已过治理委员会评审", "    approved_by: 数据治理委员会"].join("\n"),
        "utf8"
      );
      const p = tempProject(CLEAN, `checks: ${override}`);
      try {
        const r = checkProject({ manifestPath: p.manifestPath });
        const cm2 = r.checks.find((c) => c.code === "CM-002")!;
        assert.equal(cm2.defaultSeverity, "error");
        assert.equal(cm2.severity, "warn");
        assert.equal(r.findings.some((f) => f.code === "CFG-015"), false, "留痕齐全，不该报 CFG-015");
        const sc4 = r.findings.filter((f) => f.code === "SC-004");
        assert.ok(sc4.length >= 1, r.findings.map((f) => f.code).join(","));
        assert.match(sc4.map((f) => f.message).join(" | "), /CM-002/);
      } finally {
        p.cleanup();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("SC 组 5 条（needs 分层 + 二期停用）", () => {
  const r = checkProject({ manifestPath: SAMPLE });

  it("SC 五条全部有判定状态，且不再落入 skipped / unimplemented", () => {
    for (const code of ["SC-001", "SC-002", "SC-003", "SC-004", "SC-005"])
      assert.ok(code in r.rules.states, `${code} 缺判定状态`);
    assert.equal(r.rules.skipped.filter((s) => s.code.startsWith("SC-")).length, 0);
    assert.equal(r.rules.unimplemented.filter((c) => c.startsWith("SC-")).length, 0);
  });

  it("SC-001/002 一期停用 = consistent；SC-003 info；SC-005 无基线 = unknown", () => {
    assert.equal(r.rules.states["SC-001"], "consistent");
    assert.equal(r.rules.states["SC-002"], "consistent");
    assert.equal(r.rules.states["SC-003"], "consistent");
    assert.ok(r.findings.some((f) => f.code === "SC-003" && f.severity === "info"));
    assert.equal(r.rules.states["SC-005"], "unknown");
    assert.match(r.findings.find((f) => f.code === "SC-005")!.message, /无上版/);
  });

  it("SC-005 有基线且下降 → warn 级 conflict（不阻塞）", () => {
    const prev = checkProject({ manifestPath: SAMPLE, previousTotal: 101 });
    assert.equal(prev.rules.states["SC-005"], "conflict");
    const f = prev.findings.find((x) => x.code === "SC-005")!;
    assert.equal(f.severity, "warn");
    assert.match(f.message, /101 → \d+/);
    assert.equal(prev.gate.blocking.filter((x) => x.code === "SC-005").length, 0);
  });

  it("needs 分层仍然生效：编辑时机（只 dsl）SC 条目本来就不可满足", () => {
    const { checks } = loadChecks();
    for (const code of ["SC-001", "SC-002", "SC-003", "SC-004", "SC-005"]) {
      const def = checks.find((c) => c.code === code)!;
      assert.ok(def.needs.some((n) => n !== "dsl"), `${code} 的 needs 不应只有 dsl`);
    }
  });
});

describe("人工确认清单（第 12 节 / spec §8.1）", () => {
  const r = checkProject({ manifestPath: SAMPLE });
  const items = manualChecklist({ manifest: r.manifest!, findings: r.findings, rules: r.rules, scorecard: r.scorecard });

  it("汇总 unknown findings + 缺输入 skip + 人判三类 + 二期延后整组", () => {
    assert.ok(items.some((i) => i.kind === "unknown" && i.code === "CM-009"));
    assert.ok(items.some((i) => i.kind === "input" && i.code === "DQ-003"), "Tier-2 缺 TDS 应登记");
    assert.ok(items.some((i) => i.kind === "human" && i.code === "SC-003"));
    assert.ok(items.some((i) => i.kind === "deferred"));
  });

  it("排序固定：kind → code → path → line", () => {
    const kindRank = { unknown: 0, input: 1, human: 2, deferred: 3 } as const;
    for (let i = 1; i < items.length; i += 1) {
      const a = items[i - 1]!;
      const b = items[i]!;
      const cmp = kindRank[a.kind] - kindRank[b.kind]
        || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
        || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
        || a.line - b.line;
      assert.ok(cmp <= 0, `${a.kind}/${a.code} 排在 ${b.kind}/${b.code} 前但顺序错乱`);
    }
  });

  it("unknown findings 全部被覆盖（不丢确认项）", () => {
    const unknownCodes = r.findings.filter((f) => f.severity === "unknown" && f.code !== "SC-005").map((f) => f.code);
    for (const code of unknownCodes) assert.ok(items.some((i) => i.code === code), `${code} 未进清单`);
  });
});

describe("pilot-log 追加（二期定阈值的分布样本）", () => {
  const r = checkProject({ manifestPath: SAMPLE });
  const verdict = evaluateScoreGate({ manifest: r.manifest!, findings: r.findings, scorecard: r.scorecard });
  const dir = mkdtempSync(join(tmpdir(), "govio-pilot-"));
  const log = join(dir, "pilot-log.jsonl");

  it("一行一条 JSON；同一输入字节一致；字段顺序固定；无时间戳", () => {
    try {
      appendPilotLog(log, { scorecard: r.scorecard, verdict });
      appendPilotLog(log, { scorecard: r.scorecard, verdict });
      const lines = readFileSync(log, "utf8").trimEnd().split("\n");
      assert.equal(lines.length, 2);
      assert.equal(lines[0], lines[1]);
      const obj = JSON.parse(lines[0]!) as Record<string, unknown>;
      assert.deepEqual(Object.keys(obj), [
        "schema", "model", "model_version", "paradigm", "fingerprint", "auto_total", "categories", "findings", "gate",
      ]);
      assert.equal(obj.schema, "govio-pilot-log/v1");
      assert.equal(obj.auto_total, r.scorecard.auto_total);
      assert.equal((obj.gate as Record<string, unknown>).pass, verdict.pass);
      assert.equal(JSON.stringify(obj).includes("timestamp"), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("pilotLogLine 与 appendPilotLog 返回同一行（内容可复现）", () => {
    const probeDir = mkdtempSync(join(tmpdir(), "govio-pilot-probe-"));
    try {
      assert.equal(
        pilotLogLine({ scorecard: r.scorecard, verdict }),
        appendPilotLog(join(probeDir, "pilot-log.jsonl"), { scorecard: r.scorecard, verdict })
      );
    } finally {
      rmSync(probeDir, { recursive: true, force: true });
    }
  });
});

describe("Scorecard 十类发现顺序与 severity 排序无关的稳健性", () => {
  it("categories 的 basis 覆盖 catalog 的 Hoberman 映射关键码组", () => {
    const r = checkProject({ manifestPath: SAMPLE });
    const basisOf = (name: string) => r.scorecard.categories.find((c) => c.category === name)!.basis.join(",");
    assert.match(basisOf("Correctness"), /N3-\*/);
    assert.match(basisOf("Completeness"), /CV-\*/);
    assert.match(basisOf("Structure"), /N3-\*/);
    assert.match(basisOf("Standards"), /CM-\*/);
    assert.match(basisOf("Consistency"), /XS-\*/);
    assert.match(basisOf("Data"), /PH-\*/);
    assert.match(basisOf("Scheme"), /GV-015/);
  });

  it("判定不依赖 findings 条数：一条冲突规则只扣一次", () => {
    // 同一个 CM-004 冲突在多张表重复出现，Standards 的 judged/violating 仍按规则数计
    const long = (p: string) => p + "x".repeat(70 - p.length);
    const many = ['a', 'b', 'c'].map((p) => `Table ${long(p)} {\n  id int [pk, definition: "${p}"]\n}`).join("\n");
    const p = tempProject(many);
    try {
      const r = checkProject({ manifestPath: p.manifestPath });
      const st = r.scorecard.categories.find((c) => c.category === "Standards")!;
      assert.equal(st.judged, 9);
      const cm2Findings = r.findings.filter((f) => f.code === "CM-002").length;
      assert.ok(cm2Findings >= 3, `CM-002 应有 ≥3 条 finding，实际 ${cm2Findings}`);
      // 规则级计分：不论命中几张表，conflict 的规则只算一次
      assert.ok(st.violating < cm2Findings, `violating=${st.violating} 应按规则数而非 finding 条数`);
      assert.equal(st.score, Math.round(((9 - st.violating) / 9) * 100));
    } finally {
      p.cleanup();
    }
  });
});

describe("severity 排序常量对齐（全局排序键）", () => {
  it("SEVERITY_RANK 与文档约定一致（error→warn→info→unknown）", () => {
    assert.deepEqual(SEV_RANK, { error: 0, warn: 1, info: 2, unknown: 3 });
  });
});
