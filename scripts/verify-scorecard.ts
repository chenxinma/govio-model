/**
 * verify:scorecard —— A9（门槛生效）与 A10（Scorecard 可复现且不作门槛）的可执行判据。
 *
 * A9：构造 error 级 finding → 不得 approved；修完后可定稿；切「仅参考」模式后可定稿且留痕（SC-004）。
 * A10：自动 7 类同输入同分、写进说明书；分数不阻塞；人判 3 类未裁决 = SC-003 info 并进人工确认清单。
 * 另验证 pilot-log.jsonl 追加：路径可指定、一行一条、字段顺序固定、**无时间戳**（A1）。
 *
 * 全部用临时目录，不污染仓库。用法：node scripts/verify-scorecard.ts
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkProject } from "../src/semantics/engine.ts";
import {
  appendPilotLog, evaluateScoreGate, manualChecklist, renderScorecardJson,
} from "../src/scorecard/scorecard.ts";

let failures = 0;
const ok = (cond: boolean, msg: string): void => {
  console.log((cond ? "  ok   " : "  FAIL ") + "| " + msg);
  if (!cond) failures += 1;
};

/** 临时工程：manifest + 单个 dbml（entry 用绝对路径，cwd 无关） */
function tempProject(dbml: string, gateYaml = ""): { manifestPath: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "govio-m5-"));
  const entry = join(dir, "source.dbml").split("\\").join("/");
  writeFileSync(entry, dbml, "utf8");
  const manifestPath = join(dir, "model.yaml");
  writeFileSync(
    manifestPath,
    ["name: m5-tmp", 'version: "0.1.0"', "paradigm: 3nf", "inputs:", `  entry: ${entry}`, gateYaml].join("\n"),
    "utf8"
  );
  return { manifestPath, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

// 两个 domain 下同名列、定义不同且都未挂 term_id → CM-005 error（门槛会被触发）
const BAD = [
  'Table a [', '  domain: "crm"', '] {',
  '  id int [pk, definition: "主键"]',
  '  code varchar(32) [definition: "甲编码"]',
  '}',
  'Table b [', '  domain: "order"', '] {',
  '  id int [pk, definition: "主键"]',
  '  code varchar(32) [definition: "乙编码"]',
  '}',
].join("\n");

// 修完：两侧各挂自己的 term_id（已消歧 → 降 info，不阻塞）
const FIXED = BAD
  .replace('code varchar(32) [definition: "甲编码"]', 'code varchar(32) [definition: "甲编码", term_id: "T_A_CODE"]')
  .replace('code varchar(32) [definition: "乙编码"]', 'code varchar(32) [definition: "乙编码", term_id: "T_B_CODE"]');

const projects = ["models/crm/model.yaml", "models/sample/model.yaml"].map((p) => p.split("\\").join("/"));

console.log("\nA10 · Scorecard 可复现、不作门槛、人判三类进人工清单");
for (const manifestPath of projects) {
  const first = checkProject({ manifestPath });
  const second = checkProject({ manifestPath });
  ok(first.ok && first.manifest !== undefined, `${manifestPath} 可校验`);
  ok(
    renderScorecardJson(first.scorecard) === renderScorecardJson(second.scorecard),
    `${manifestPath} scorecard.json 双跑字节一致（同输入同分）`
  );
  ok(first.scorecard.categories.length === 10, `${manifestPath} 十类齐全（7 自动 + 3 人判）`);
  ok(first.scorecard.categories.filter((c) => c.manual === "undecided").length === 3, `${manifestPath} 人判三类未裁决`);
  ok(
    first.findings.some((f) => f.code === "SC-003" && f.severity === "info"),
    `${manifestPath} SC-003 info 已产出（人判三类未裁决）`
  );

  const verdict = evaluateScoreGate({ manifest: first.manifest!, findings: first.findings, scorecard: first.scorecard });
  const errorCount = first.findings.filter((f) => f.severity === "error").length;
  ok(verdict.scorecardBlocking === false, `${manifestPath} Scorecard 分数不阻塞（一期不启用阈值，A10）`);
  ok(verdict.pass === (errorCount === 0), `${manifestPath} 门槛只看 error 级 ${errorCount} 条 → ${verdict.pass ? "放行" : "阻塞"}`);
  ok(typeof first.scorecard.auto_total === "number", `${manifestPath} 自动类已出分：auto_total=${first.scorecard.auto_total}`);

  const items = manualChecklist({ manifest: first.manifest!, findings: first.findings, rules: first.rules, scorecard: first.scorecard });
  ok(items.some((i) => i.kind === "human" && i.code === "SC-003"), `${manifestPath} 人工确认清单含 SC-003`);
  ok(items.some((i) => i.kind === "deferred"), `${manifestPath} 人工确认清单登记二期延后整组（D27/D29/D31）`);
  ok(first.rules.skipped.every((s) => !s.code.startsWith("SC-")), `${manifestPath} SC 组已由 Scorecard 后置一遍接管，不再落入 skipped`);
  ok(!first.rules.unimplemented.some((c) => c.startsWith("SC-")), `${manifestPath} SC 组不再列为 unimplemented`);
}

// SC-001/002 一期停用；SC-005 无基线降 unknown
const sample = checkProject({ manifestPath: "models/sample/model.yaml" });
ok(sample.rules.states["SC-001"] === "consistent", "SC-001 一期停用（无阈值 → 不判违规）");
ok(sample.rules.states["SC-002"] === "consistent", "SC-002 一期停用（无单类阈值 → 不判违规）");
ok(sample.rules.states["SC-005"] === "unknown", "SC-005 无上版分数 → unknown（D28，不阻塞）");
const withPrev = checkProject({ manifestPath: "models/sample/model.yaml", previousTotal: 101 });
ok(withPrev.rules.states["SC-005"] === "conflict", "SC-005 有上版分数且下降 → warn 级 conflict");
ok(
  withPrev.findings.some((f) => f.code === "SC-005" && f.severity === "warn"),
  "SC-005 finding 为 warn（提示不阻塞）"
);

console.log("\nA9 · error > 0 挡 approved / 修完可定稿 / 仅参考模式留痕");
const blocked = tempProject(BAD);
try {
  const r = checkProject({ manifestPath: blocked.manifestPath });
  const errors = r.findings.filter((f) => f.severity === "error");
  ok(errors.length > 0, `坏模型报出 error 级 findings（${errors.map((f) => f.code).join(",")}）`);
  const verdict = evaluateScoreGate({ manifest: r.manifest!, findings: r.findings, scorecard: r.scorecard });
  ok(verdict.pass === false, "error > 0 → 不得进入 approved（A9）");
  ok(verdict.blocking.length === errors.length && verdict.blocked, "阻塞清单 = error 级 findings");
  ok(!r.findings.some((f) => f.code === "SC-004"), "严格模式无 SC-004 留痕");
} finally {
  blocked.cleanup();
}

// M3 起 error 级有了治理侧判据（GV-001/002/005 + GV-015）：修完的场景必须同时补齐归属，
// 否则「修完仍阻塞」是模型真的不合规，而不是脚本写错。
const fixed = tempProject(FIXED, "owner: 张三\nsteward: 李四\nsystem_of_record: crm_prod");
try {
  const r = checkProject({ manifestPath: fixed.manifestPath });
  ok(r.findings.every((f) => f.severity !== "error"), "修完（两侧挂 term_id）后无 error");
  const verdict = evaluateScoreGate({ manifest: r.manifest!, findings: r.findings, scorecard: r.scorecard });
  ok(verdict.pass === true, "修完后可定稿（gate.pass = true）");
} finally {
  fixed.cleanup();
}

const referenceOnly = tempProject(BAD, "gate:\n  mode: reference_only\n  block_on: [error]\n");
try {
  const r = checkProject({ manifestPath: referenceOnly.manifestPath });
  const verdict = evaluateScoreGate({ manifest: r.manifest!, findings: r.findings, scorecard: r.scorecard });
  ok(r.findings.some((f) => f.severity === "error"), "仅参考模式下 error 仍如实报出");
  ok(verdict.pass === true && verdict.referenceOnly, "仅参考模式：门槛不阻塞，可定稿");
  const sc4 = r.findings.filter((f) => f.code === "SC-004");
  ok(sc4.length > 0 && sc4.every((f) => f.severity === "info"), "SC-004 info 留痕（谁/何时/为何写证据包）");
} finally {
  referenceOnly.cleanup();
}

console.log("\npilot-log · 追加一行 JSON（路径可指定、字段顺序固定、无时间戳）");
const logDir = mkdtempSync(join(tmpdir(), "govio-pilot-"));
try {
  const logPath = join(logDir, "pilot-log.jsonl");
  const entry = {
    scorecard: sample.scorecard,
    verdict: evaluateScoreGate({ manifest: sample.manifest!, findings: sample.findings, scorecard: sample.scorecard }),
  };
  const line1 = appendPilotLog(logPath, entry);
  appendPilotLog(logPath, entry);
  const lines = readFileSync(logPath, "utf8").trimEnd().split("\n");
  ok(lines.length === 2, "同一路径追加两次 → 两行");
  ok(lines[0] === lines[1] && lines[0] === line1, "同一输入的追加深内容逐字节一致（无时间戳/无随机）");
  const parsed = JSON.parse(lines[0]!) as Record<string, unknown>;
  ok(typeof parsed === "object" && parsed !== null, "每行是合法 JSON");
  ok(!("timestamp" in parsed) && !("generated_at" in parsed), "导出物不含真实时间戳（追加顺序即时间序）");
  ok(
    parsed.schema === "govio-pilot-log/v1"
    && parsed.model === sample.scorecard.model.name
    && parsed.fingerprint === sample.scorecard.model.fingerprint
    && parsed.auto_total === sample.scorecard.auto_total,
    "字段齐全：schema / model / fingerprint / auto_total"
  );
  const categories = parsed.categories as Record<string, unknown>;
  ok(
    Object.keys(categories).join(",") === sample.scorecard.categories.map((c) => c.category).join(","),
    "categories 顺序与 Scorecard 十类固定顺序一致"
  );
} finally {
  rmSync(logDir, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`\n✗ ${failures} 项失败`);
  process.exit(1);
}
console.log("\n✓ verify:scorecard 全部通过：A9 门槛 + A10 Scorecard + pilot-log");
