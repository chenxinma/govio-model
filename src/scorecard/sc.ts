/**
 * SC 组 5 条检查（M5，catalog K 节 / spec §5.2）。
 *
 * **为什么是第二遍而不是注册表里的普通规则**：SC-001…005 的输入是 Scorecard 分数，
 * 而分数又由规则状态算出来 —— 放进同一遍会循环。所以它们在 checkProject 里作为
 * 「Scorecard 后置一遍」执行，结果**合并回同一份 rules.states / findings**，
 * 门槛、说明书第 11 节与 PR 评论看到的仍是一条检查链（needs 分层照样生效：
 * SC 条目的 needs 是 scorecard / human / config，编辑时防抖那一遍不跑它们）。
 *
 * 一期语义（D17 修订 / D29）：
 *   SC-001 / SC-002 停用 → 不判违规、不产出 finding（分数只出分不阻塞）
 *   SC-003 人判三类未裁决 → info（进人工确认清单）· SC-004 仅参考模式/规则覆盖放宽 → info 留痕
 *   SC-005 分数比上版下降 → 有上版分数才判；没有 → unknown（D28，不阻塞）
 */
import type { Finding, Severity } from "../dsl/types.ts";
import { SEVERITY_RANK } from "../dsl/types.ts";
import type { CheckDef } from "../semantics/checks.ts";
import type { TriState } from "../semantics/rule.ts";
import type { ModelManifest } from "../project/manifest.ts";
import type { Scorecard } from "./scorecard.ts";
import { CATEGORY_HELP } from "../semantics/explain.ts";

export interface ScReport {
  findings: Finding[];
  states: Record<string, TriState>;
  /** 码表里有但本次未判（被覆盖关闭 / 缺定义） */
  skipped: string[];
}

export interface ScInput {
  manifest: ModelManifest;
  /** 工程清单路径（SC findings 的定位锚点；缺省退回 DSL 入口） */
  manifestPath?: string;
  checks: readonly CheckDef[];
  scorecard: Scorecard;
  /** Scorecard 之前的 findings（SC 只看门槛相关的 error 数，不看自己） */
  findings: readonly Finding[];
  /** 上版 auto_total（pilot-log 最后一行）；undefined = 没有基线 → SC-005 降 unknown */
  previousTotal?: number | null;
}

const FALLBACK_SEVERITY: Readonly<Record<string, Severity>> = {
  "SC-001": "error",
  "SC-002": "error",
  "SC-003": "info",
  "SC-004": "info",
  "SC-005": "warn",
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 阈值配置形状（二期启用；一期 manifest.gate.scorecard_thresholds 恒为 null） */
interface Thresholds {
  total?: number;
  per_category?: Record<string, number>;
}

function thresholdsOf(scorecard: Scorecard): Thresholds {
  const raw = scorecard.thresholds.raw;
  if (!isRecord(raw)) return {};
  const out: Thresholds = {};
  if (typeof raw.total === "number") out.total = raw.total;
  const pc = isRecord(raw.per_category) ? raw.per_category : isRecord(raw.categories) ? raw.categories : undefined;
  if (pc) {
    const per: Record<string, number> = {};
    for (const [k, v] of Object.entries(pc)) if (typeof v === "number") per[k] = v;
    out.per_category = per;
  }
  return out;
}

/**
 * 跑 SC 五条。返回的 findings 已带码号/severity/定位，直接并入全链 findings；
 * states 覆盖引擎第二遍之前的 skip 状态（同码号以本函数的判定为准）。
 */
export function runScChecks(input: ScInput): ScReport {
  const findings: Finding[] = [];
  const states: Record<string, TriState> = {};
  const skipped: string[] = [];

  const defOf = (code: string): CheckDef | undefined => input.checks.find((c) => c.code === code);
  const severityOf = (code: string): Severity => defOf(code)?.severity ?? FALLBACK_SEVERITY[code] ?? "info";
  const push = (code: string, severity: Severity, message: string) =>
    findings.push({
      code,
      severity,
      // 分数与门槛是工程级结论 → 定位在工程清单（model.yaml），不是某一行 DSL
      path: scorecardPath(input),
      line: 1,
      column: 1,
      message,
      source: "rule",
    });

  const th = thresholdsOf(input.scorecard);

  // ---- SC-001 总分低于阈值（一期停用：不出分只留档）----
  if (!defOf("SC-001")?.enabled) skipped.push("SC-001");
  else if (th.total === undefined || input.scorecard.auto_total === null) {
    // 一期无阈值 / 无可算分数 → 不判违规（停用，D17）；不影响门槛
    states["SC-001"] = "consistent";
  } else if (input.scorecard.auto_total < th.total) {
    states["SC-001"] = "conflict";
    push("SC-001", severityOf("SC-001"),
      `Scorecard 总分 ${input.scorecard.auto_total} 低于配置阈值 ${th.total}（当前范式 ${input.manifest.paradigm}）`);
  } else states["SC-001"] = "consistent";

  // ---- SC-002 单类低于阈值（同上，一期停用）----
  if (!defOf("SC-002")?.enabled) skipped.push("SC-002");
  else if (!th.per_category || Object.keys(th.per_category).length === 0) states["SC-002"] = "consistent";
  else {
    const violations: string[] = [];
    for (const c of input.scorecard.categories) {
      const limit = th.per_category[c.category];
      if (limit === undefined || c.score === null) continue;
      if (c.score < limit) violations.push(`${c.category}=${c.score} < ${limit}`);
    }
    if (violations.length > 0) {
      states["SC-002"] = "conflict";
      push("SC-002", severityOf("SC-002"), `单类得分低于配置阈值：${violations.join("；")}`);
    } else states["SC-002"] = "consistent";
  }

  // ---- SC-003 人判三类未裁决（一期 info，进人工确认清单）----
  if (!defOf("SC-003")?.enabled) skipped.push("SC-003");
  else {
    const undecided = input.scorecard.categories.filter((c) => c.manual === "undecided").map((c) => c.category);
    const labels = undecided.map((c) => CATEGORY_HELP[c]?.label ?? c);
    states["SC-003"] = "consistent"; // info 留痕不是违规（本地共创口径与 rule.note 一致）
    if (undecided.length > 0)
      push("SC-003", severityOf("SC-003"),
        `以下三类需要人工裁决：${labels.join(" / ")}。请补充证据后由人确认；当前只作提示，不阻塞定稿`);
  }

  // ---- SC-004 门槛被放宽（仅参考模式 + 工程级规则覆盖，留痕）----
  if (!defOf("SC-004")?.enabled) skipped.push("SC-004");
  else {
    states["SC-004"] = "consistent"; // info 留痕
    if (input.manifest.gate.mode === "reference_only")
      push("SC-004", severityOf("SC-004"),
        "门槛已放宽：当前是「仅参考」模式（gate.mode = reference_only）—— 分数和 findings 照常计算，但不阻止定稿。" +
        "请在评审记录里写明是谁、何时、为何这样设置");
    // 只对「放宽」留痕：关规则、或 severity 变松（收紧不算放宽，D30/R13）
    const loosened = input.checks.filter((c) =>
      c.override && (!c.enabled || SEVERITY_RANK[c.severity] > SEVERITY_RANK[c.defaultSeverity])
    );
    for (const c of loosened) {
      const o = c.override!;
      push("SC-004", severityOf("SC-004"),
        `规则覆盖留痕：${c.code} ${o.changed.join("；")}（原因：${o.reason}；批准人：${o.approved_by}）。` +
        `说明书第 11 节会同时展示默认与覆盖后的口径，门槛按覆盖后的规则计算`);
    }
  }

  // ---- SC-005 分数比上版下降 ----
  if (!defOf("SC-005")?.enabled) skipped.push("SC-005");
  else if (input.previousTotal === undefined || input.previousTotal === null) {
    states["SC-005"] = "unknown";
    push("SC-005", "unknown",
      "还没有上一版 Scorecard 分数可比较（pilot-log 尚无基线），首次记录不影响定稿");
  } else if (input.scorecard.auto_total !== null && input.scorecard.auto_total < input.previousTotal) {
    states["SC-005"] = "conflict";
    push("SC-005", severityOf("SC-005"),
      `Scorecard 总分比上一版下降：${input.previousTotal} → ${input.scorecard.auto_total}。请对比本次新增的阻塞项与冲突规则`);
  } else states["SC-005"] = "consistent";

  return { findings, states, skipped };
}

/** SC findings 的定位：优先 manifest 路径，其次 DSL 入口（工程清单缺 path 时也要有可点位置） */
function scorecardPath(input: ScInput): string {
  return input.manifestPath ?? input.manifest.inputs.entry;
}

