/**
 * DQ 组：质量规则与 TDS 映射（一期 11 条，M2 落 3 条**声明类**：DQ-001 / DQ-004 / DQ-011）。
 *
 * 边界（catalog I 节 + D18）：本组**只判声明**，执行在 TDS。
 * 需要与 TDS 已建规则比对的（DQ-002/003/005–010）随 M7 走 `tds-source.yaml` 标准结构，
 * 这里不实现 —— 它们在引擎里登记为 unimplemented，而不是悄悄通过。
 */
import { ok, paramStrings, violation, violations } from "../rule.ts";
import type { FieldCtx, ModelCtx, RuleDefinition, RuleResult, TableCtx } from "../rule.ts";
import { fieldAt, tableAt } from "./anchors.ts";
import { metaStr } from "./model-index.ts";

/** `dq_rules` 是字符串编码的 JSON（F2/§4）：数组或单个对象都接受；解不开返回 undefined（META-007 已报） */
function dqRules(raw: string | undefined): Record<string, unknown>[] | undefined {
  if (raw === undefined) return undefined;
  try {
    const v: unknown = JSON.parse(raw);
    const list = Array.isArray(v) ? v : [v];
    return list.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null);
  } catch {
    return undefined;
  }
}

// ---- DQ-001 列无质量规则（warn）----
const DQ001: RuleDefinition = {
  code: "DQ-001",
  scope: "field",
  run: (ctx: FieldCtx) => {
    if (ctx.fstr("dq_rules") !== undefined) return ok();
    if (ctx.str("dq_rules") !== undefined) return ok(); // 表级声明覆盖全列
    return violation(
      `${ctx.table.name}.${ctx.field.name} 无任何质量规则声明（dq_rules）—— ` +
      `一期只声明不执行（执行在 TDS），但没有声明的列永远进不了质量监控`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- DQ-004 无时效声明（warn）----
const DQ004: RuleDefinition = {
  code: "DQ-004",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (ctx.str("freshness_sla") !== undefined) return ok();
    return violation(
      `表 "${ctx.table.name}" 无时效声明（freshness_sla）—— 下游无法判断数据"到期没到期"，SLA 争议时没有判据`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- DQ-011 规则阈值不可测（warn）----
// 判据是「阈值为少量重复/大约等不可比表述」；用可配置名单（同 GL-011 的歧义词思路），不做同义词猜测
const DQ011: RuleDefinition = {
  code: "DQ-011",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const terms = paramStrings(ctx, "vague_threshold_terms");
    if (terms.length === 0) return ok();
    const results: RuleResult[] = [];
    for (const t of ctx.tables) {
      const scan = (where: string, raw: string | undefined, at: { path: string; line: number; column: number }) => {
        for (const rule of dqRules(raw) ?? []) {
          const threshold = rule.threshold;
          if (typeof threshold !== "string" && typeof threshold !== "number") continue;
          const s = String(threshold);
          const hit = terms.find((term) => s.includes(term));
          if (!hit) continue;
          results.push(violation(
            `${where} 的质量规则阈值 "${s}" 不可测（含「${hit}」）—— 阈值必须可比较（行数/比例/绝对值），` +
            `否则 TDS 侧无法判定通过与否`,
            at
          ));
        }
      };
      scan(`表 ${t.name}`, metaStr(t.metadata, "dq_rules"), tableAt(ctx, t.name));
      for (const f of t.fields ?? [])
        scan(`${t.name}.${f.name}`, metaStr(f.metadata, "dq_rules"), fieldAt(ctx, t.name, f.name));
    }
    return violations(results);
  },
};

export const DQ_RULES: readonly RuleDefinition[] = [DQ001, DQ004, DQ011];
