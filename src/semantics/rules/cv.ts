/**
 * CV 组：覆盖率与追溯（一期 6 条，M2 落 Tier-0 的 1 条：CV-004）。
 *
 * CV-001/002/007/008 需要 T1/T3/T4 素材（Tier-1，M3）；CV-003/005/006 随 Star 延后（D29）。
 * 本文件只看 DSL：
 *   · CV-004 孤儿元素 —— `requirement_refs` 有没有声明
 *   · CV-009 空主题域 —— owner 2026-12-24 裁决：允许空主题域存在，本项目不做此检查
 */
import { ok, violation, violations } from "../rule.ts";
import type { RuleDefinition, TableCtx } from "../rule.ts";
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
      `表 "${ctx.table.name}" 既没有需求来源（requirement_refs），也不属于任何业务过程，且不是码表。` +
      `请补 business_process 或 requirement_refs；通用码表请声明 kind: "code"`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

export const CV_RULES: readonly RuleDefinition[] = [CV004];
