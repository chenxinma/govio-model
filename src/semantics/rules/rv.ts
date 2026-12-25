/**
 * RV 组：逆向与证据（清单 J 节，一期 6 条；RV-007 实库漂移延后二期，D21/D30）。
 *
 * 这组规则的共同前提：**逆向输入存在**（`needs: [dsl, reverse]`）。缺输入时引擎直接
 * 把状态记 unknown（进人工确认清单），不猜、不误报（D28）。
 *
 * 判据逐条来自 `docs/proposal/2026-12-13-govio-model-check-catalog.md` J 节：
 *   RV-001 基数未确认（info）· RV-002 证据只有名称相似（info）· RV-003 低置信被采纳（warn）
 *   RV-004 类型被归一改写（info）· RV-005 源表未登记（warn）· RV-006 提议区未处理（info）
 *
 * 一律「不猜」：没有 `evidence` / `source` 的元素说明不是逆向产物，**直接跳过**，
 * 而不是把人工手写的模型也报一遍逆向问题。
 */
import { note, ok, paramNumber, unknown, violation, violations } from "../rule.ts";
import type { ModelCtx, RefCtx, RuleDefinition, RuleResult, TableCtx } from "../rule.ts";
import { metaOf } from "../rule.ts";
import { refAt, tableAt } from "./anchors.ts";

/** 元素是否来自逆向（逆向回填 evidence / source；手写模型通常没有） */
const isReverseDerived = (evidence: string | undefined): boolean => evidence !== undefined && evidence.trim() !== "";

/** evidence 串拆 token（spec §4：`graph:RELATES_TO` / `explore:overlap=0.83` / `name:similarity=0.91` / `human`） */
export function evidenceTokens(evidence: string): string[] {
  return evidence
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/** RV-001 基数未确认 —— 逆向 ref 的 `cardinality` 缺失或 unknown（D8：SQL 不表达基数） */
const RV001: RuleDefinition = {
  code: "RV-001",
  scope: "ref",
  run: (ctx: RefCtx) => {
    if (!isReverseDerived(ctx.rstr("evidence"))) return ok();
    const card = ctx.rstr("cardinality");
    if (card !== undefined && card !== "unknown") return ok();
    const what = ctx.ends
      .map((e) => `${e.table ?? "?"}(${e.fields.join(",")})`)
      .join(" → ");
    return note(
      `关系 ${what} 的基数未确认（cardinality: ${card ?? "缺失"}）—— 逆向无法从 SQL 得到基数（D8），` +
        `已在人工确认清单里；确认后写 cardinality: "1:1" / "1:N" / "M:N"`,
      refAt(ctx, ctx.index)
    );
  },
};

/** RV-002 证据只有名称相似 —— 名称相似度不能作为采纳关系的唯一依据（要值重叠/图谱/人确认） */
const RV002: RuleDefinition = {
  code: "RV-002",
  scope: "ref",
  run: (ctx: RefCtx) => {
    const evidence = ctx.rstr("evidence");
    if (!isReverseDerived(evidence)) return ok();
    const tokens = evidenceTokens(evidence!);
    if (tokens.length === 0) return ok();
    if (!tokens.every((t) => t.toLowerCase().startsWith("name:"))) return ok();
    const what = ctx.ends.map((e) => `${e.table ?? "?"}(${e.fields.join(",")})`).join(" → ");
    return note(
      `关系 ${what} 的证据只有名称相似（${tokens.join(", ")}）—— 不足以为关系定论：` +
        `补值重叠（explore:overlap=…）、图谱（graph:RELATES_TO）或人确认（human）后再采纳`,
      refAt(ctx, ctx.index)
    );
  },
};

/** RV-003 低置信被采纳 —— confidence < 阈值（默认 0.6，可从 checks.yaml 覆盖）却已在正式模型里 */
const RV003: RuleDefinition = {
  code: "RV-003",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const min = paramNumber(ctx, "min_confidence", 0.6);
    const out: RuleResult[] = [];
    for (const t of ctx.tables) {
      const c = numOf(metaOf(t.metadata)["confidence"]?.value);
      if (c !== undefined && c < min)
        out.push(
          violation(
            `表 "${t.name}" 的 confidence ${c} < 阈值 ${min}，却已在正式模型里 —— 低置信构件应先留提议区（R9），人确认后再采纳`,
            tableAt(ctx, t.name)
          )
        );
    }
    ctx.refs.forEach((ref, index) => {
      const c = numOf(metaOf(ref.metadata)["confidence"]?.value);
      if (c === undefined || c >= min) return;
      out.push(
        violation(
          `关系（ref #${index + 1}）的 confidence ${c} < 阈值 ${min}，却已在正式模型里 —— ` +
            `低置信构件应先留提议区（R9），人确认后再采纳`,
          refAt(ctx, index)
        )
      );
    });
    return violations(out);
  },
};

/** RV-004 类型被归一改写 —— 消费归一 pass 的前后值（一次改写一条 info，不合并掩盖） */
const RV004: RuleDefinition = {
  code: "RV-004",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const rewrites = ctx.reverse?.typeRewrites;
    if (rewrites === undefined) return unknown("缺少类型归一 pass 的前后值日志，无法判定是否改写过类型");
    if (rewrites.length === 0) return ok();
    return violations(
      rewrites.map((r) =>
        note(
          `字段 ${r.table}.${r.field} 的类型被归一改写：${r.before} → ${r.after}（不归一会让 DBML 把类型当标识符加引号，R1）`,
          { path: r.path, ...(r.line !== undefined ? { line: r.line } : {}), ...(r.column !== undefined ? { column: r.column } : {}) }
        )
      )
    );
  },
};

/** RV-005 源表未登记 —— 表的 source 在 TDS/图谱元数据里不存在（缺输入降 unknown，D28） */
const RV005: RuleDefinition = {
  code: "RV-005",
  scope: "table",
  run: (ctx: TableCtx) => {
    const source = ctx.str("source");
    if (!isReverseDerived(source)) return ok();
    // 优先图谱快照（stub adapter 或 M7 真数据）；其次逆向结果里的登记判定
    if (ctx.graph?.tables !== undefined)
      return ctx.graph.tables.includes(source!)
        ? ok()
        : violation(
            `表 "${ctx.table.name}" 的 source "${source}" 在 TDS/图谱元数据中不存在 —— 贴源模型引用了未登记的源表（要么补登记，要么改 source）`,
            tableAt(ctx, ctx.table.name)
          );
    const known = ctx.reverse?.sources?.find((s) => s.source === source)?.registered;
    if (typeof known === "boolean")
      return known
        ? ok()
        : violation(`表 "${ctx.table.name}" 的 source "${source}" 未在 TDS/图谱中登记`, tableAt(ctx, ctx.table.name));
    return unknown(
      `表 "${ctx.table.name}" 的 source "${source}" 是否已在 TDS/图谱登记无法判定（缺图谱/TDS 元数据）—— 降 unknown，进人工确认清单`
    );
  },
};

/** RV-006 提议区未处理 —— Agent/逆向提议的构件既未采纳也未拒绝 */
const RV006: RuleDefinition = {
  code: "RV-006",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const proposals = ctx.reverse?.proposals;
    if (proposals === undefined) return unknown("缺少逆向/Agent 提议区快照，无法判定是否有未处理提议");
    const pending = proposals.filter((p) => (p.decision ?? "pending") === "pending");
    if (pending.length === 0) return ok();
    return violations(
      pending.map((p) =>
        note(
          `提议区有未处理构件：${p.kind} ${p.subject}` +
            `${p.evidence !== undefined ? `（evidence: ${p.evidence}）` : ""}` +
            ` —— 采纳或拒绝后再定稿（未处理的提议不进正式模型）`
        )
      )
    );
  },
};

/** metadata 里的数值（confidence 可能被写成字符串 `"0.4"`；非数值 → undefined，不猜） */
function numOf(v: string | number | boolean | undefined): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/** 一期 6 条（RV-007 实库漂移延后二期，D21/D30） */
export const RV_RULES: readonly RuleDefinition[] = [RV001, RV002, RV003, RV004, RV005, RV006];
