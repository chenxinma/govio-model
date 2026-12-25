/**
 * CV 组：覆盖率与追溯（一期 5 条，M3 补齐 4 条）。
 *
 * 口径（v1.1，D29/O8 去星型化）：**业务过程 × 实体/表**；一致性维度、指标可算（CV-003）、
 * 维度复用（CV-005）、维度列一致（CV-006）随 Star 延后二期；CV-009（空主题域）按 D36 不做。
 *
 * 判据来源是 `coverage/` 的同一份矩阵/追溯表（不在规则里另算一遍，防止说明书与规则两套口径）：
 *   CV-001 T1 里的业务过程在模型里没有对应表        · error
 *   CV-002 T1 声明的需求（kpi_refs）没有任何模型元素引用 · warn
 *   CV-004 表既无需求来源也无业务过程归属          · warn（M2 已交付）
 *   CV-007 T1/T3/T4 缺哪份素材                     · unknown（不阻塞，D28/R11）
 *   CV-008 T3 指标点名的维度/实体在模型里不存在      · warn
 */
import { buildCoverageMatrix, buildRequirementTrace } from "../../coverage/index.ts";
import { ok, unknown, unknownSilent, violation, violations } from "../rule.ts";
import type { ModelCtx, RuleDefinition, RuleResult, TableCtx } from "../rule.ts";
import { modelAt, tableAt } from "./anchors.ts";
import { kindOf, metaStr } from "./model-index.ts";

// ---- CV-001 业务过程未建模（error）----
const CV001: RuleDefinition = {
  code: "CV-001",
  scope: "model",
  run: (ctx: ModelCtx) => {
    if (ctx.materials === undefined) return unknownSilent();
    if (!ctx.materials.present.includes("processes")) return unknownSilent(); // CV-007 统一报素材缺失
    const matrix = buildCoverageMatrix({ model: ctx.model, materials: ctx.materials, manifest: ctx.manifest });
    const missing = matrix.processes.filter((p) => p.source === "T1" && !p.modeled);
    const results: RuleResult[] = missing.map((p) =>
      violation(
        `T1 业务过程 "${p.process_id}"（${p.name}${p.domain ? ` · ${p.domain}` : ""}）在模型里没有任何对应实体/表 —— ` +
        `覆盖矩阵出现空行，业务过程覆盖率因此不达标；确属本版不做的过程应在 T1 里标注状态`,
        modelAt(ctx)
      )
    );
    return violations(results);
  },
};

// ---- CV-002 需求未落地（warn）----
const CV002: RuleDefinition = {
  code: "CV-002",
  scope: "model",
  run: (ctx: ModelCtx) => {
    if (ctx.materials === undefined) return unknownSilent();
    if (!ctx.materials.present.includes("processes")) return unknownSilent();
    const trace = buildRequirementTrace({ model: ctx.model, materials: ctx.materials });
    const uncovered = trace.rows.filter((r) => r.declaredIn === "T1" && !r.covered);
    const results: RuleResult[] = uncovered.map((r) =>
      violation(
        `T1 声明的需求/KPI "${r.requirement_id}" 没有任何模型元素用 requirement_refs 引用它 —— ` +
        `需求追溯矩阵这一段是断的，评审时无法回答"这个需求落在哪张表"`,
        modelAt(ctx)
      )
    );
    return violations(results);
  },
};

// ---- CV-004 孤儿元素（warn）----
const CV004: RuleDefinition = {
  code: "CV-004",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (metaStr(ctx.table.metadata, "requirement_refs") !== undefined) return ok();
    if (metaStr(ctx.table.metadata, "business_process") !== undefined) return ok();
    if (kindOf(ctx.table) === "code") return ok(); // 码表是通用构件，天然无单条需求来源
    return violation(
      `表 "${ctx.table.name}" 既无需求来源（requirement_refs）也不归属业务过程，且未声名为通用码表 —— ` +
      `孤儿元素无法回答"为什么要建这张表"，需求追溯率因此失真`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- CV-007 素材缺失（unknown）----
const CV007: RuleDefinition = {
  code: "CV-007",
  scope: "model",
  run: (ctx: ModelCtx) => {
    if (ctx.materials === undefined) return unknown("全部素材未导入：T1/T3/T4 缺失，覆盖率与可算率无法计算（R11）", modelAt(ctx));
    const required = [
      { name: "processes" as const, label: "T1 业务过程清单" },
      { name: "metrics" as const, label: "T3 指标/KPI 清单" },
      { name: "stewards" as const, label: "T4 owner-steward 归属表" },
    ];
    const missing = required.filter((r) => !ctx.materials!.present.includes(r.name));
    if (missing.length === 0) return ok();
    return unknown(
      `缺素材：${missing.map((m) => m.label).join("、")} —— ` +
      `业务过程覆盖率、KPI 可算率、owner 归属完整率相应降 unknown（不猜、不阻塞，R11）；` +
      `缺哪份补哪份，模板见 spec §6.2`,
      modelAt(ctx)
    );
  },
};

// ---- CV-008 指标维度/实体不存在（warn）----
const CV008: RuleDefinition = {
  code: "CV-008",
  scope: "model",
  run: (ctx: ModelCtx) => {
    if (ctx.materials === undefined) return unknownSilent();
    if (!ctx.materials.present.includes("metrics")) return unknownSilent();
    const names = new Set(ctx.tables.map((t) => t.name));
    const results: RuleResult[] = [];
    for (const m of [...ctx.materials.metrics].sort((a, b) => (a.metric_code < b.metric_code ? -1 : a.metric_code > b.metric_code ? 1 : 0))) {
      const missing = (m.dimensions ?? [])
        .map((d) => d.split(".").filter((x) => x.length > 0).pop() ?? d)
        .filter((d) => !names.has(d));
      if (missing.length === 0) continue;
      results.push(
        violation(
          `T3 指标 "${m.metric_code}"（${m.name}）点名的维度/实体 ${[...new Set(missing)].sort().join("、")} 在模型里不存在 —— ` +
          `维度口径漂移会让这个指标在两边算出不同结果`,
          modelAt(ctx)
        )
      );
    }
    return violations(results);
  },
};

export const CV_RULES: readonly RuleDefinition[] = [CV001, CV002, CV004, CV007, CV008];
