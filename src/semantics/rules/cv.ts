/**
 * CV 组：覆盖率与追溯（一期 6 条，M2 落 Tier-0 的 2 条：CV-004 / CV-009）。
 *
 * CV-001/002/007/008 需要 T1/T3/T4 素材（Tier-1，M3）；CV-003/005/006 随 Star 延后（D29）。
 * 本文件的两条**只看 DSL**：
 *   · CV-004 孤儿元素 —— `requirement_refs` 有没有声明
 *   · CV-009 空主题域 —— `TableGroup` 声明了却没有任何表
 *     （DBML 没有「主题域」原语；TableGroup 是本工程里唯一能声明一个**空**分组的地方，
 *      表级 `domain` metadata 则由「有表」定义，永远不可能为空 —— 故空域只能由 TableGroup 表达）
 */
import { note, ok, violation, violations } from "../rule.ts";
import type { ModelCtx, RuleDefinition, RuleResult, TableCtx } from "../rule.ts";
import { tableAt } from "./anchors.ts";
import { kindOf, metaStr } from "./model-index.ts";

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

// ---- CV-009 空主题域（info）----
const CV009: RuleDefinition = {
  code: "CV-009",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const results: RuleResult[] = [];
    for (const schema of ctx.model.schemas ?? []) {
      for (const raw of schema.tableGroups ?? []) {
        if (typeof raw !== "object" || raw === null) continue;
        const g = raw as { name?: unknown; tables?: unknown };
        if (typeof g.name !== "string") continue;
        const n = Array.isArray(g.tables) ? g.tables.length : 0;
        if (n > 0) continue;
        results.push(note(`主题域分组 "${g.name}" 下没有任何表 —— 空主题域要么是遗留占位，要么是覆盖缺口`));
      }
    }
    return violations(results);
  },
};

export const CV_RULES: readonly RuleDefinition[] = [CV004, CV009];
