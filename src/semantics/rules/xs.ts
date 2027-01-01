/**
 * XS 组：跨层与映射（一期 8 条，M2 落 7 条；XS-003 需 TDS/图谱，随 M7）。
 *
 * v1.1 判据**去星型化**（D29/O8）：一期没有 Star 档，所以
 *   · 「一致性维度」→「**共享实体**」（kind=dimension，或被 ≥2 张表引用的实体）
 *   · 「mart / source 层」仍按 `layer` metadata 判；**模型只有单层时本组平凡通过**
 * XS-002 / XS-010 延后二期（随 DV / 多工程），不在注册表里。
 *
 * 跨层映射的判据来源是 `source` metadata（表级 `dsrc.schema.table`，列级可给 `...col`）。
 * 解析不到唯一上游时一律降 unknown（不猜）—— D28 的三态纪律在"层间映射"这类信息上尤其重要，
 * 因为模型可以合法地只声明映射目标而不把上游表放进同一个工程。
 */
import { ok, unknownSilent, violation, violations } from "../rule.ts";
import type { FieldCtx, ModelCtx, RefCtx, RuleDefinition, RuleResult, TableCtx } from "../rule.ts";
import { baseType } from "../naming-pack.ts";
import { fieldAt, refAt, tableAt } from "./anchors.ts";
import {
  domainOf, fieldByName, hasMapping, isMart, kindOf, modelIndexOf, metaStr,
  refSides, upstreamField,
} from "./model-index.ts";

/** 「共享实体」的判定（去星型化后的口径，O8）：维度构件，或被多张表引用的实体 */
function isSharedEntity(ctx: TableCtx, index = modelIndexOf(ctx)): boolean {
  return kindOf(ctx.table) === "dimension" || index.referencedBy(ctx.table.name) >= 2;
}

// ---- XS-001 共享实体追不到源（error）----
const XS001: RuleDefinition = {
  code: "XS-001",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (!isMart(ctx.table) || !isSharedEntity(ctx)) return ok();
    if (hasMapping(ctx.table)) return ok();
    return violation(
      `集市层共享实体 "${ctx.table.name}" 没有映射到上游源表（缺表级/列级 source）。` +
      `请补 source，例如 source: "crm_prod.public.customer"；否则无法追溯口径与来源`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- XS-004 层间缺映射（warn）----
// 与 XS-001 分工：XS-001 管共享实体（error），XS-004 管其余集市表（warn），同一条缺口不重复报
const XS004: RuleDefinition = {
  code: "XS-004",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (!isMart(ctx.table) || isSharedEntity(ctx)) return ok();
    if (hasMapping(ctx.table)) return ok();
    return violation(
      `集市层表 "${ctx.table.name}" 没有映射到上游（缺表级/列级 source）。` +
      `请补 source，否则无法做血缘与影响分析`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- XS-005 层间类型不一致（error）----
const XS005: RuleDefinition = {
  code: "XS-005",
  scope: "field",
  run: (ctx: FieldCtx) => {
    if (!isMart(ctx.table)) return ok();
    const up = upstreamField(modelIndexOf(ctx), ctx.table, ctx.field);
    if (!up.table) return unknownSilent(); // 上游表不在本工程 → 判据不足
    if (!up.field?.type?.type_name || !ctx.field.type?.type_name) return ok();
    const a = up.field.type.type_name;
    const b = ctx.field.type.type_name;
    if (baseType(a) === baseType(b) && (up.field.type.args ?? "") === (ctx.field.type.args ?? "")) return ok();
    // 截断/改写说明：derived 公式、masking 脱敏、known_issue 已知问题
    if (ctx.fstr("derived") !== undefined || ctx.fstr("masking") !== undefined || ctx.fstr("known_issue") !== undefined)
      return ok();
    return violation(
      `上下游列类型不一致：上游 ${up.table.table.name}.${up.field.name} 是 ${a}，` +
      `${ctx.table.name}.${ctx.field.name} 是 ${b}，且没有改写说明。请把类型对齐；` +
      `若是截断/脱敏/公式计算，请在列上补 derived、masking 或 known_issue`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- XS-006 可空性收紧无说明（warn）----
const XS006: RuleDefinition = {
  code: "XS-006",
  scope: "field",
  run: (ctx: FieldCtx) => {
    if (!isMart(ctx.table)) return ok();
    const up = upstreamField(modelIndexOf(ctx), ctx.table, ctx.field);
    if (!up.table) return unknownSilent();
    if (!up.field) return ok(); // 无上游列 → XS-007 管
    if (up.field.not_null === true) return ok(); // 上游本来就 NOT NULL，没收紧
    if (ctx.field.not_null !== true) return ok();
    if (ctx.field.dbdefault !== undefined && ctx.field.dbdefault !== null) return ok();
    if (ctx.fstr("derived") !== undefined || ctx.fstr("masking") !== undefined) return ok();
    return violation(
      `上游 ${up.table.table.name}.${up.field.name} 可空，${ctx.table.name}.${ctx.field.name} 却设为 NOT NULL，且没有默认值或清洗规则。` +
      `请加 default，或用 derived / masking 说明如何处理 NULL`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- XS-007 下游出现无来源列（error）----
const XS007: RuleDefinition = {
  code: "XS-007",
  scope: "field",
  run: (ctx: FieldCtx) => {
    if (!isMart(ctx.table)) return ok();
    const up = upstreamField(modelIndexOf(ctx), ctx.table, ctx.field);
    if (!up.table) return unknownSilent();
    if (ctx.field.pk === true) return ok(); // 下游代理键合法新增（surrogate key）
    if (up.field) return ok();
    if (ctx.fstr("derived") !== undefined) return ok();
    return violation(
      `${ctx.table.name}.${ctx.field.name} 在上游 ${up.table.table.name} 找不到对应列，也没有写 derived 公式。` +
      `请补 derived 说明来源；若是新增计算列请写清公式`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- XS-008 domain 归属冲突（warn）----
// 跨 domain 被引用为共享实体，但两侧对同一列的定义不一致（含义漂移）
const XS008: RuleDefinition = {
  code: "XS-008",
  scope: "ref",
  run: (ctx: RefCtx) => {
    const index = modelIndexOf(ctx);
    const s = refSides(ctx.ref);
    if (!s.one?.table || !s.many?.table) return ok();
    const one = index.candidates(s.one.schema, s.one.table);
    const many = index.candidates(s.many.schema, s.many.table);
    if (one.hits.length !== 1 || many.hits.length !== 1) return ok();
    const up = one.hits[0]!.table;
    const down = many.hits[0]!.table;
    const dUp = domainOf(up);
    const dDown = domainOf(down);
    if (!dUp || !dDown || dUp === dDown) return ok();
    const at = refAt(ctx, ctx.index);
    const results: RuleResult[] = [];
    s.one.fields.forEach((oneField, i) => {
      const manyField = s.many!.fields[i];
      if (manyField === undefined) return;
      // 只比同名同义列（`id ↔ customer_id` 这种异名引用是两个不同概念，不算定义冲突）
      if (oneField !== manyField) return;
      const a = fieldByName(up, oneField);
      const b = fieldByName(down, manyField);
      const da = metaStr(a?.metadata, "definition");
      const db = metaStr(b?.metadata, "definition");
      if (da === undefined || db === undefined || da === db) return;
      results.push(violation(
        `跨主题域引用同一字段但定义不一致：${dUp}.${up.name}.${oneField} = "${da}"，` +
        `${dDown}.${down.name}.${manyField} = "${db}"。请统一 definition（或挂同一个 term_id）；若确是两个概念请改名`,
        at
      ));
    });
    return violations(results);
  },
};

// ---- XS-009 码值集冲突（error）----
const XS009: RuleDefinition = {
  code: "XS-009",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const groups = new Map<string, { where: string; table: string; field: string; values: string }[]>();
    for (const t of ctx.tables) {
      for (const f of t.fields ?? []) {
        const codeSet = metaStr(f.metadata, "code_set");
        const allowed = metaStr(f.metadata, "allowed_values");
        if (codeSet === undefined || allowed === undefined) continue;
        const norm = allowed.split(",").map((x) => x.trim()).filter(Boolean).sort().join(",");
        const list = groups.get(codeSet) ?? [];
        list.push({ where: `${t.name}.${f.name}`, table: t.name, field: f.name, values: norm });
        groups.set(codeSet, list);
      }
    }
    const results: RuleResult[] = [];
    for (const [codeSet, list] of [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (list.length < 2) continue;
      const distinct = [...new Set(list.map((x) => x.values))].sort();
      if (distinct.length < 2) continue;
      const first = [...list].sort((a, b) => (a.where < b.where ? -1 : 1))[0]!;
      results.push(violation(
        `码值集 "${codeSet}" 出现 ${distinct.length} 种不同的允许值：` +
        distinct.map((v) => `[${v}]`).join(" vs ") +
        `（${list.map((x) => x.where).sort().join(" / ")}）。同一个码值域只能有一份定义，` +
        `请统一 allowed_values（或改用不同的 code_set 名称）`,
        fieldAt(ctx, first.table, first.field)
      ));
    }
    return violations(results);
  },
};

export const XS_RULES: readonly RuleDefinition[] = [
  XS001, XS004, XS005, XS006, XS007, XS008, XS009,
];
