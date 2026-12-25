/**
 * Scorecard（M5）：Hoberman 十类里**自动的 7 类**直接打分，**人判的 3 类**一期只记
 * 「未裁决」= SC-003 info（spec §5.2 / D17 修订 / D29）。
 *
 * 口径（catalog §0 的 Hoberman 映射，去星型化后；D37：DQ 质量规则覆盖另行统计，不进设计分）：
 *   Correctness ← N3/ST/DV/XS · Completeness ← CV/GV/GL 缺失项 · Scheme ← 分层与主题域归属
 *   Structure ← 键/范式/关系 · Standards ← CM/GL 贯标 · Consistency ← XS/GL · Data ← PH
 *
 * 打分方式：**按 check state 算规则级比例**，不按 finding 条数加权 ——
 * 一条规则报 10 处和报 1 处是同一种「不达标」，加权会让分数随模型规模漂移。
 *   judged   = 该类 enabled 且已判定（consistent / conflict）的规则数
 *   score    = round(100 * (judged − violating) / judged)；judged = 0 → **null（未计分，不是 0 分）**
 * 未实现 / 缺输入（D28 降 unknown）的规则**不计入分母**，也绝不算违规 —— 宁可 unknown 不误报。
 *
 * 确定性（A1）：纯函数，无 Date.now / Math.random；时间戳**不进任何导出物**
 * （pilot-log 靠追加顺序表达时间，内容逐字节可复现）。
 */
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import type { DslSource, Finding, Severity } from "../dsl/types.ts";
import type { EngineReport } from "../semantics/rule.ts";
import type { CheckDef } from "../semantics/checks.ts";
import type { ModelManifest } from "../project/manifest.ts";

export type AutoCategory =
  | "Correctness" | "Completeness" | "Scheme" | "Structure" | "Standards" | "Consistency" | "Data";
export type ManualCategory = "Abstraction" | "Readability" | "Definitions";
export type ScoreCategory = AutoCategory | ManualCategory;

export const AUTO_CATEGORIES: readonly AutoCategory[] = [
  "Correctness", "Completeness", "Scheme", "Structure", "Standards", "Consistency", "Data",
];
export const MANUAL_CATEGORIES: readonly ManualCategory[] = ["Abstraction", "Readability", "Definitions"];

/**
 * 每类的判定依据：码组前缀（`N3-*`）或精确码号。
 * 一个码可以落在两类里（Hoberman 的映射本来就有重叠，如 CM 同时是 Standards 与 Structure 的输入）。
 */
export const CATEGORY_BASIS: Readonly<Record<AutoCategory, readonly string[]>> = {
  Correctness: ["N3-*", "ST-*", "DV-*", "XS-*"],
  Completeness: ["CV-*", "GV-*", "GL-*"],
  Scheme: ["GV-015", "XS-008", "CM-009"],
  Structure: ["N3-*", "XS-004", "XS-005", "XS-007", "CM-008"],
  Standards: ["CM-*", "GL-006", "GL-009"],
  Consistency: ["XS-*", "GL-004", "GL-005", "GL-009"],
  Data: ["PH-*"],
};

export interface CategoryScore {
  category: ScoreCategory;
  /** 0–100；null = 该类没有已判定的规则（未计分，不是 0 分） */
  score: number | null;
  /** 参与判定的规则数（state = consistent / conflict） */
  judged: number;
  /** 其中 state = conflict 的规则数 */
  violating: number;
  /** 本类判定依据（码组模式 / 精确码号） */
  basis: string[];
  /** enabled 但未被判定（未实现或缺输入降 unknown）的码号，如实登记、不计分 */
  notScored: string[];
  /** 人判三类的状态；自动类恒为 undefined */
  manual?: "undecided";
}

export interface Scorecard {
  schema: "govio-scorecard/v1";
  model: {
    name: string;
    version: string;
    paradigm: string;
    lifecycle_state: string;
    /** DSL 输入指纹（sha256），确定性导出的锚点（A1） */
    fingerprint: string;
  };
  inputs: {
    entry: string;
    dsl_files: number;
    materials: string[];
    tds_source: string | null;
    checks_enabled: number;
    checks_total: number;
  };
  /** 固定顺序：7 类自动 → 3 类人判 */
  categories: CategoryScore[];
  /** 自动 7 类中已计分项的均值；全未计分 → null */
  auto_total: number | null;
  /** 一期恒为 enabled:false（D17：分数只出不阻塞）；`raw` 原样留档供二期定阈值 */
  thresholds: { enabled: boolean; raw: unknown };
  findings: Record<Severity, number>;
}

export interface ScorecardInput {
  manifest: ModelManifest;
  checks: readonly CheckDef[];
  rules: EngineReport;
  findings: readonly Finding[];
  sources: readonly DslSource[];
}

/** DSL 输入指纹：排序后按 路径\0文本\0 喂 sha256（无时钟、无随机 —— A1） */
export function fingerprintSources(sources: readonly DslSource[]): string {
  const h = createHash("sha256");
  const sorted = [...sources].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const s of sorted) h.update(`${s.path}\0${s.text}\0`, "utf8");
  return `sha256:${h.digest("hex")}`;
}

function matches(code: string, pattern: string): boolean {
  return pattern.endsWith("*") ? code.startsWith(pattern.slice(0, -1)) : code === pattern;
}

function countSeverities(findings: readonly Finding[]): Record<Severity, number> {
  const out: Record<Severity, number> = { error: 0, warn: 0, info: 0, unknown: 0 };
  for (const f of findings) out[f.severity] += 1;
  return out;
}

function scoreAuto(category: AutoCategory, checks: readonly CheckDef[], rules: EngineReport): CategoryScore {
  const basis = [...CATEGORY_BASIS[category]];
  const relevant = checks.filter((c) => c.enabled && basis.some((p) => matches(c.code, p)));
  // 同一码号不会重复（byGroup 的口径默认一条规则只属一个码组），这里仍用 Set 防自定义规则重叠
  const codes = [...new Set(relevant.map((c) => c.code))].sort();
  let judged = 0;
  let violating = 0;
  const notScored: string[] = [];
  for (const code of codes) {
    const state = rules.states[code];
    if (state === "consistent" || state === "conflict") {
      judged += 1;
      if (state === "conflict") violating += 1;
    } else {
      // undefined = 未实现；unknown = 缺输入/需人（D28）。两者都不进分母
      notScored.push(code);
    }
  }
  return {
    category,
    score: judged === 0 ? null : Math.round(((judged - violating) / judged) * 100),
    judged,
    violating,
    basis,
    notScored,
  };
}

/** 空 Scorecard：工程未加载到可用状态时也保证导出物形状确定（说明书/CI 不判 undefined） */
export function emptyScorecard(): Scorecard {
  return {
    schema: "govio-scorecard/v1",
    model: { name: "", version: "", paradigm: "", lifecycle_state: "", fingerprint: "sha256:" },
    inputs: { entry: "", dsl_files: 0, materials: [], tds_source: null, checks_enabled: 0, checks_total: 0 },
    categories: [
      ...AUTO_CATEGORIES.map((category) => ({
        category,
        score: null,
        judged: 0,
        violating: 0,
        basis: [...CATEGORY_BASIS[category]],
        notScored: [],
      })),
      ...MANUAL_CATEGORIES.map((category) => ({
        category,
        score: null,
        judged: 0,
        violating: 0,
        basis: ["人判（Agent 草案评分 + 证据，二期启用）"],
        notScored: [],
        manual: "undecided" as const,
      })),
    ],
    auto_total: null,
    thresholds: { enabled: false, raw: null },
    findings: { error: 0, warn: 0, info: 0, unknown: 0 },
  };
}

/** 自动 7 类打分 + 人判 3 类（一期只记未裁决） */
export function buildScorecard(input: ScorecardInput): Scorecard {
  const auto = AUTO_CATEGORIES.map((c) => scoreAuto(c, input.checks, input.rules));
  const manual: CategoryScore[] = MANUAL_CATEGORIES.map((c) => ({
    category: c,
    score: null,
    judged: 0,
    violating: 0,
    basis: ["人判（Agent 草案评分 + 证据，二期启用）"],
    notScored: [],
    manual: "undecided",
  }));
  const scored = auto.map((c) => c.score).filter((s): s is number => s !== null);
  const auto_total = scored.length === 0
    ? null
    : Math.round(scored.reduce((a, b) => a + b, 0) / scored.length);
  const enabled = input.checks.filter((c) => c.enabled).length;
  const raw = input.manifest.gate.scorecard_thresholds;

  return {
    schema: "govio-scorecard/v1",
    model: {
      name: input.manifest.name,
      version: input.manifest.version,
      paradigm: input.manifest.paradigm,
      lifecycle_state: input.manifest.lifecycle_state,
      fingerprint: fingerprintSources(input.sources),
    },
    inputs: {
      entry: input.manifest.inputs.entry,
      dsl_files: input.sources.length,
      materials: [...input.manifest.inputs.materials],
      tds_source: input.manifest.inputs.tds_source,
      checks_enabled: enabled,
      checks_total: input.checks.length,
    },
    // 固定顺序（AUTO → MANUAL），导出物字节可复现
    categories: [...auto, ...manual],
    auto_total,
    thresholds: { enabled: raw !== null, raw },
    findings: countSeverities(input.findings),
  };
}

/** 分数持久化格式：固定键序 + 2 空格 + 尾换行（无时间戳，可直接进 git） */
export function renderScorecardJson(scorecard: Scorecard): string {
  return JSON.stringify(scorecard, null, 2) + "\n";
}

// ---- 门槛（error > 0 挡 approved；仅参考模式留痕；unknown 进人工清单）----

export interface ScoreGateVerdict {
  /** 是否允许 lifecycle_state → approved */
  pass: boolean;
  blocked: boolean;
  /** 阻塞清单（按 manifest.gate.block_on 过滤，默认 error） */
  blocking: Finding[];
  /** unknown 清单（不阻塞，进人工确认清单，D28/§0 三态通则） */
  unknown: Finding[];
  referenceOnly: boolean;
  /** Scorecard 分数是否阻塞：一期恒 false（D17 修订 / A10） */
  scorecardBlocking: boolean;
  reasons: string[];
}

export function evaluateScoreGate(input: {
  manifest: ModelManifest;
  findings: readonly Finding[];
  scorecard: Scorecard;
}): ScoreGateVerdict {
  const { manifest, findings } = input;
  const blocking = findings.filter((f) => manifest.gate.block_on.includes(f.severity));
  const unknown = findings.filter((f) => f.severity === "unknown");
  const referenceOnly = manifest.gate.mode === "reference_only";
  // 一期不启用分数阈值：无论分数多低都不阻塞（A10）；二期由 SC-001/002 判 conflict
  const scorecardBlocking = false;
  const pass = referenceOnly || (blocking.length === 0 && !scorecardBlocking);

  const reasons: string[] = [];
  if (blocking.length > 0)
    reasons.push(`阻塞：${blocking.length} 条 ${manifest.gate.block_on.join("/")} 级 findings → 不得进入 approved（A9）`);
  else
    reasons.push(`error 级 findings = 0 → 允许进入 approved（一期唯一门槛，D17）`);
  if (referenceOnly)
    reasons.push("仅参考模式：门槛不阻塞定稿，但模式与阈值变更必须写进证据包并出 SC-004 info 留痕");
  reasons.push(
    input.scorecard.auto_total === null
      ? "Scorecard 自动类暂无可判定规则（未计分），分数不作为门槛（A10）"
      : `Scorecard 分数为参考值（auto_total=${input.scorecard.auto_total}），一期不作为门槛（A10）`
  );
  return {
    pass,
    blocked: blocking.length > 0 || scorecardBlocking,
    blocking,
    unknown,
    referenceOnly,
    scorecardBlocking,
    reasons,
  };
}

// ---- 人工确认清单（全部 unknown 汇总，spec §8.1 第 12 节）----

export type ManualItemKind = "unknown" | "input" | "human" | "deferred";

export interface ManualItem {
  kind: ManualItemKind;
  code: string;
  path: string;
  line: number;
  message: string;
}

const KIND_RANK: Readonly<Record<ManualItemKind, number>> = {
  unknown: 0, input: 1, human: 2, deferred: 3,
};

/**
 * 人工确认清单 = unknown findings + 缺输入被 skip 的规则 + 人判三类 + 二期延后整组。
 * 排序固定（kind → code → path → line），导出物字节可复现。
 */
export function manualChecklist(input: {
  manifest: ModelManifest;
  findings: readonly Finding[];
  rules: EngineReport;
  scorecard: Scorecard;
}): ManualItem[] {
  const items: ManualItem[] = [];
  for (const f of input.findings) {
    if (f.severity !== "unknown") continue;
    items.push({ kind: "unknown", code: f.code, path: f.path, line: f.line, message: f.message });
  }
  for (const s of input.rules.skipped)
    items.push({
      kind: "input",
      code: s.code,
      path: input.manifest.inputs.entry,
      line: 1,
      message: `缺输入 ${s.missing.join(" / ")} → 降 unknown（D28：不抛、不重试、不阻断）`,
    });
  if (input.scorecard.categories.some((c) => c.manual === "undecided"))
    items.push({
      kind: "human",
      code: "SC-003",
      path: input.manifest.inputs.entry,
      line: 1,
      message: "人判三类（Abstraction / Readability / Definitions）未裁决（Agent 草案 + 人裁决；二期升 error）",
    });
  items.push({
    kind: "deferred",
    code: "ST/DV/CV/XS/RV",
    path: input.manifest.inputs.entry,
    line: 1,
    message: "延后二期（D27/D29/D31）：ST 25 条、DV 17 条、CV-003/005/006、XS-002/010、RV-007；一期不产出这些 findings",
  });
  return items.sort((a, b) =>
    KIND_RANK[a.kind] - KIND_RANK[b.kind]
    || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
    || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    || a.line - b.line
  );
}

// ---- pilot-log（二期定阈值的分布样本，路线图 §7「零成本的高价值加法」）----

export const PILOT_LOG_SCHEMA = "govio-pilot-log/v1";

export interface PilotLogEntry {
  scorecard: Scorecard;
  verdict: ScoreGateVerdict;
}

/**
 * 一行 JSON，字段与顺序固定（确定性与可 diff）。
 * **不含时间戳**：追加顺序即时间序；导出物内容逐字节可复现（A1）。
 */
export function pilotLogLine(entry: PilotLogEntry): string {
  const { scorecard, verdict } = entry;
  return JSON.stringify({
    schema: PILOT_LOG_SCHEMA,
    model: scorecard.model.name,
    model_version: scorecard.model.version,
    paradigm: scorecard.model.paradigm,
    fingerprint: scorecard.model.fingerprint,
    auto_total: scorecard.auto_total,
    // 固定 7 类顺序，未计分记 null（不是 0 分）
    categories: Object.fromEntries(scorecard.categories.map((c) => [c.category, c.score])),
    findings: scorecard.findings,
    gate: {
      mode: verdict.referenceOnly ? "reference_only" : "strict",
      pass: verdict.pass,
      blocked: verdict.blocked,
      reference_only: verdict.referenceOnly,
    },
  });
}

/** 追加一行到 pilot-log.jsonl（路径可指定；测试一律用临时路径，不污染仓库） */
export function appendPilotLog(file: string, entry: PilotLogEntry): string {
  const line = pilotLogLine(entry);
  appendFileSync(file, line + "\n", "utf8");
  return line;
}
