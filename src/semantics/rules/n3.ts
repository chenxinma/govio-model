/**
 * N3 组：3NF 与实体档（14 条，Tier-0，一期全启用 —— M2 主线）。
 *
 * 判据逐条来自 `docs/proposal/2026-12-13-govio-model-check-catalog.md` B 节。
 * 三态纪律（清单 §0）：
 *   · **FD 类（N3-002/003/010/013）的判据只能来自 `dependencies` 声明** —— 关系库里
 *     FD 无处自动获取（R7），所以「表有 ≥3 个非键属性却没声明 FD」时这几条**不猜**：
 *     状态记 `unknown`（不另出 finding），可见的 unknown 由 N3-014 统一报一条，避免一条缺口刷四条。
 *   · **N3-005 的「目标不存在」实测已被 @dbml/core 拦住**（`Table 'x' does not exist` 直接解析失败），
 *     所以本规则是**防御性**的：它抓的是「解析通过但按 schema+裸名无法唯一解析」的情形
 *     （同名表出现在多个 schema，FK 指向无法确定 —— 实测这种 DSL 能解析通过）。
 *   · 定位走 anchors（F7）：表/字段给真实行列，否则 PR 行内评论（A7）指不到具体那一行。
 */
import { ok, paramNumber, paramStrings, unknown, unknownSilent, violation, violations } from "../rule.ts";
import type { FieldCtx, ModelCtx, RefCtx, RuleDefinition, RuleResult, TableCtx } from "../rule.ts";
import { baseType } from "../naming-pack.ts";
import { fieldAt, modelAt, refAt, tableAt } from "./anchors.ts";
import {
  fdsOf, fieldByName, modelIndexOf,
  candidateKeyNames, nonKeyFields, pkNames, refEdges, refSides, stronglyConnected, metaStr,
} from "./model-index.ts";

/** FD 类规则的共同前提：≥N 个非键属性却没声明 dependencies → 判据不足（N3-014 报一次） */
function fdMissing(t: TableCtx["table"], min: number): boolean {
  return fdsOf(t) === undefined && nonKeyFields(t).length >= min;
}

const MIN_NON_KEY = 3;

// ---- N3-001 实体无声明键（error）----
const N3001: RuleDefinition = {
  code: "N3-001",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (candidateKeyNames(ctx.table).length > 0) return ok();
    return violation(
      `表 "${ctx.table.name}" 既无主键（pk）也无候选键声明（unique）—— 无声明键的实体无法判 1NF/3NF，也无法保证行唯一性`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- N3-002 部分依赖（error）----
// 复合键的非键属性只依赖键的一部分：`dependencies: "a>b"` 里 a 是复合键的真子集
const N3002: RuleDefinition = {
  code: "N3-002",
  scope: "table",
  run: (ctx: TableCtx) => {
    const pk = pkNames(ctx.table);
    if (pk.length < 2) return ok(); // 单列键不存在「部分依赖」
    const fds = fdsOf(ctx.table);
    if (fds === undefined)
      return fdMissing(ctx.table, paramNumber(ctx, "min_non_key_attributes", MIN_NON_KEY)) ? unknownSilent() : ok();
    const pkSet = new Set(pk);
    const at = tableAt(ctx, ctx.table.name);
    return violations(fds
      .filter((fd) => fd.determinant.length > 0 && fd.determinant.length < pk.length && fd.determinant.every((d) => pkSet.has(d)))
      .filter((fd) => fd.dependents.some((d) => !pkSet.has(d)))
      .map((fd) => violation(
        `表 "${ctx.table.name}" 的复合键 (${pk.join("+")}) 存在部分依赖：${fd.raw} —— ` +
        `(${fd.determinant.join("+")}) 只是键的一部分却决定了非键属性 [${fd.dependents.filter((d) => !pkSet.has(d)).join(", ")}]，` +
        `应拆表（2NF）`,
        at
      )));
  },
};

// ---- N3-003 传递依赖（error）----
// 非键属性决定另一非键属性
const N3003: RuleDefinition = {
  code: "N3-003",
  scope: "table",
  run: (ctx: TableCtx) => {
    const fds = fdsOf(ctx.table);
    if (fds === undefined)
      return fdMissing(ctx.table, paramNumber(ctx, "min_non_key_attributes", MIN_NON_KEY)) ? unknownSilent() : ok();
    const pkSet = new Set(pkNames(ctx.table));
    const at = tableAt(ctx, ctx.table.name);
    return violations(fds
      .filter((fd) => fd.determinant.length > 0 && fd.determinant.every((d) => !pkSet.has(d)))
      .filter((fd) => fd.dependents.some((d) => !pkSet.has(d)))
      .map((fd) => violation(
        `表 "${ctx.table.name}" 存在传递依赖：${fd.raw} —— 非键属性 (${fd.determinant.join("+")}) 决定了非键属性 ` +
        `[${fd.dependents.filter((d) => !pkSet.has(d)).join(", ")}]；应拆表，或用 derived 明确冗余口径（3NF）`,
        at
      )));
  },
};

// ---- N3-014 函数依赖未声明（unknown：不报违规，进人工确认清单）----
const N3014: RuleDefinition = {
  code: "N3-014",
  scope: "table",
  run: (ctx: TableCtx) => {
    const min = paramNumber(ctx, "min_non_key_attributes", MIN_NON_KEY);
    const nonKey = nonKeyFields(ctx.table);
    if (nonKey.length < min) return ok();
    if (fdsOf(ctx.table) !== undefined) return ok();
    return unknown(
      `表 "${ctx.table.name}" 有 ${nonKey.length} 个非键属性但未声明 dependencies —— 函数依赖无处自动获取（R7），` +
      `N3-002（部分依赖）/ N3-003（传递依赖）/ N3-010（冗余列）因此无法判定，降 unknown 进人工确认清单。` +
      `补 dependencies: "determinant>dependent" 后即可自动判定`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- N3-004 重复组/多值列（error）----
// 判据是「一列存多值」；列内容不可见，故用**规范包式可配置名单**（不是同义词猜测）：
// params.multivalue_name_patterns 命中 + 字符/JSON 类型，且未挂 code_set（挂了的是码值域，不是多值）
const N3004: RuleDefinition = {
  code: "N3-004",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const patterns = paramStrings(ctx, "multivalue_name_patterns");
    if (patterns.length === 0) return unknownSilent();
    const t = baseType(ctx.typeName);
    const stringish = ["varchar", "char", "character", "nvarchar", "text", "clob", "json", "jsonb"]
      .includes(t);
    if (!stringish) return ok();
    if (ctx.fstr("code_set") !== undefined || ctx.fstr("allowed_values") !== undefined) return ok();
    const hit = patterns.find((p) => new RegExp(p, "i").test(ctx.field.name));
    if (!hit) return ok();
    return violation(
      `${ctx.table.name}.${ctx.field.name}：列名命中多值列名单（${hit}）且类型为 ${t} —— ` +
      `单列存逗号分隔值 / JSON 数组违反 1NF（重复组），应拆子表或建关联表`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- N3-005 FK 悬空（error）----
const N3005: RuleDefinition = {
  code: "N3-005",
  scope: "ref",
  run: (ctx: RefCtx) => {
    const index = modelIndexOf(ctx);
    const sides = refSides(ctx.ref);
    const bad: string[] = [];
    for (const side of [sides.one, sides.many]) {
      if (!side?.table) continue;
      const c = index.candidates(side.schema, side.table);
      if (c.hits.length === 0) {
        bad.push(`表 ${side.schema ? `${side.schema}.` : ""}${side.table} 在模型中不存在`);
        continue;
      }
      if (c.hits.length > 1) {
        bad.push(
          `表名 "${side.table}" 在 ${c.hits.map((h) => h.schema).sort().join(" / ")} 中重复出现，FK 目标不唯一（悬空）`
        );
        continue;
      }
      const t = c.hits[0]!.table;
      for (const fname of side.fields) {
        if (!fieldByName(t, fname)) bad.push(`列 ${side.table}.${fname} 在目标表中不存在`);
      }
    }
    if (bad.length === 0) return ok();
    return violation(`FK 悬空：${bad.join("；")}`, refAt(ctx, ctx.index));
  },
};

// ---- N3-006 FK 类型不一致（error）----
const N3006: RuleDefinition = {
  code: "N3-006",
  scope: "ref",
  run: (ctx: RefCtx) => {
    const index = modelIndexOf(ctx);
    const sides = refSides(ctx.ref);
    if (!sides.one?.table || !sides.many?.table || sides.one.fields.length !== sides.many.fields.length) return ok();
    const at = refAt(ctx, ctx.index);
    const results: RuleResult[] = [];
    sides.one.fields.forEach((oneField, i) => {
      const manyField = sides.many!.fields[i];
      if (manyField === undefined) return;
      const a = index.field(sides.one!.schema, sides.one!.table!, oneField);
      const b = index.field(sides.many!.schema, sides.many!.table!, manyField);
      if (!a?.type?.type_name || !b?.type?.type_name) return; // 缺类型 → 判据不足，不猜
      const an = baseType(a.type.type_name);
      const bn = baseType(b.type.type_name);
      if (an === bn && (a.type.args ?? "") === (b.type.args ?? "")) return;
      results.push(violation(
        `FK 类型不一致：${sides.one!.table}.${oneField} 是 ${a.type.type_name}，` +
        `${sides.many!.table}.${manyField} 是 ${b.type.type_name} —— ` +
        `类型/长度不同会让连接走隐式转换、索引失效（两边必须完全一致）`,
        at
      ));
    });
    return violations(results);
  },
};

// ---- N3-007 循环依赖（warn；自引用除外）----
const N3007: RuleDefinition = {
  code: "N3-007",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const names = ctx.tables.map((t) => t.name);
    const edges = refEdges(ctx.refs);
    const sccs = stronglyConnected(names, edges);
    if (sccs.length === 0) return ok();
    const results: RuleResult[] = [];
    for (const comp of sccs) {
      const set = new Set(comp);
      // 定位到该分量里序号最小的那条 ref（确定性：refs 顺序即解析顺序）
      const anchorRef = edges.find((e) => set.has(e.from) && set.has(e.to) && e.from !== e.to);
      results.push(violation(
        `FK 成环：${comp.join(" → ")}（循环依赖）—— 建表/删表顺序无法确定，装载与迁移会互相阻塞；` +
        `应拆中间表或在应用层解耦（自引用不算环）`,
        anchorRef ? refAt(ctx, anchorRef.index) : modelAt(ctx)
      ));
    }
    return violations(results);
  },
};

// ---- N3-008 自引用无说明（warn）----
// 「已说明」= 表级/列级 hierarchy 声明，或 ref 带 note（写明层级或终止条件）
const N3008: RuleDefinition = {
  code: "N3-008",
  scope: "ref",
  run: (ctx: RefCtx) => {
    const s = refSides(ctx.ref);
    const a = s.one?.table;
    const b = s.many?.table;
    if (!a || !b || a !== b) return ok();
    const index = modelIndexOf(ctx);
    const c = index.candidates(s.one?.schema, a);
    const t = c.hits.length === 1 ? c.hits[0]!.table : undefined;
    const declared =
      (t !== undefined && metaStr(t.metadata, "hierarchy") !== undefined) ||
      (t !== undefined && (t.fields ?? []).some(
        (f) => s.many!.fields.includes(f.name) && metaStr(f.metadata, "hierarchy") !== undefined
      )) ||
      (ctx.ref.note ?? "").trim().length > 0;
    if (declared) return ok();
    return violation(
      `自引用关系 ${a}.${s.one!.fields.join("+")} ↔ ${a}.${s.many!.fields.join("+")} 未声明层级或终止条件 —— ` +
      `递归查询无法确定上钻路径、也无法确定终止（请加表级 hierarchy 声明或 Ref 的 note 写明层级/终止）`,
      refAt(ctx, ctx.index)
    );
  },
};

// ---- N3-009 孤立实体（warn）----
const N3009: RuleDefinition = {
  code: "N3-009",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (metaStr(ctx.table.metadata, "business_process") !== undefined) return ok();
    const related = ctx.model.schemas?.some((schema) =>
      (schema.refs ?? []).some((ref) => (ref.endpoints ?? []).some((e) => e.tableName === ctx.table.name))
    ) ?? false;
    if (related) return ok();
    return violation(
      `表 "${ctx.table.name}" 既无任何关系（无 ref 进/出）也不归属任何业务过程（business_process）—— ` +
      `孤立实体既无法判范式归属，也会让业务过程覆盖率失真（若确为独立维度/码表，请声明 business_process）`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- N3-010 冗余列（warn）----
// 声明的 FD 里「被决定」的非键列若没有 derived 公式，就是冗余但未记录的列
const N3010: RuleDefinition = {
  code: "N3-010",
  scope: "table",
  run: (ctx: TableCtx) => {
    const fds = fdsOf(ctx.table);
    if (fds === undefined)
      return fdMissing(ctx.table, paramNumber(ctx, "min_non_key_attributes", MIN_NON_KEY)) ? unknownSilent() : ok();
    const pkSet = new Set(pkNames(ctx.table));
    const results: RuleResult[] = [];
    for (const fd of fds) {
      // 键 → 属性是普通函数依赖（不是冗余），跳过
      if (fd.determinant.length > 0 && fd.determinant.every((d) => pkSet.has(d))) continue;
      for (const dep of fd.dependents) {
        if (pkSet.has(dep)) continue;
        const f = fieldByName(ctx.table, dep);
        if (!f) continue; // 同名不存在的列由 N3-013 之外的 META/DSL 层管
        if (metaStr(f.metadata, "derived") !== undefined) continue;
        results.push(violation(
          `${ctx.table.name}.${dep} 可由 (${fd.determinant.join("+")}) 推导（dependencies: ${fd.raw}）` +
          `但未声明 derived 公式 —— 冗余列同步会漂移；要么去掉该列，要么用 derived 记录口径`,
          fieldAt(ctx, ctx.table.name, dep)
        ));
      }
    }
    return violations(results);
  },
};

// ---- N3-011 M:N 未落关联表（error）----
const N3011: RuleDefinition = {
  code: "N3-011",
  scope: "ref",
  run: (ctx: RefCtx) => {
    const s = refSides(ctx.ref);
    if (!s.manyToMany) return ok();
    return violation(
      `M:N 关系直接用了 \`<>\`：${s.one?.table}.${s.one?.fields.join("+")} ↔ ${s.many?.table}.${s.many?.fields.join("+")} —— ` +
      `多对多必须落成关联表（两个 FK + 复合唯一/PK），裸 M:N 在关系库里表达不出来`,
      refAt(ctx, ctx.index)
    );
  },
};

// ---- N3-012 关联表缺复合唯一（warn）----
// shortcut: 关联表按「除主键外全是 FK 列」识别（真实明细表有其他业务属性，故不误报）；
// 若审计列（created_at 等）导致漏判，再加 params.junction_audit_columns 豁免
const N3012: RuleDefinition = {
  code: "N3-012",
  scope: "table",
  run: (ctx: TableCtx) => {
    const t = ctx.table;
    const fkNames = new Set<string>();
    for (const schema of ctx.model.schemas ?? [])
      for (const ref of schema.refs ?? []) {
        const s = refSides(ref);
        if (s.many?.table === t.name) for (const f of s.many.fields) fkNames.add(f);
      }
    if (fkNames.size < 2) return ok();
    const pkSet = new Set(pkNames(t));
    const nonFkNonPk = (t.fields ?? []).filter(
      (f) => !fkNames.has(f.name) && !pkSet.has(f.name) && f.pk !== true
    );
    if (nonFkNonPk.length > 0) return ok(); // 有业务属性 → 不是关联表
    const covered = [...fkNames].every((n) => pkSet.has(n) || fieldByName(t, n)?.unique === true);
    if (covered) return ok();
    return violation(
      `关联表 "${t.name}" 的两个 FK (${[...fkNames].sort().join("+")}) 组合无 PK/unique —— ` +
      `同一对父实体可被重复插入，关联会重复；请把两个 FK 设为复合 PK 或加组合唯一约束`,
      tableAt(ctx, t.name)
    );
  },
};

// ---- N3-013 声明的键与 FD 冲突（error）----
// 声明的键被别的属性函数决定 → 它不可能是该关系的候选键
const N3013: RuleDefinition = {
  code: "N3-013",
  scope: "table",
  run: (ctx: TableCtx) => {
    const fds = fdsOf(ctx.table);
    if (fds === undefined) return unknownSilent();
    const pkSet = new Set(pkNames(ctx.table));
    if (pkSet.size === 0) return ok(); // 无声明键 → N3-001 管
    const at = tableAt(ctx, ctx.table.name);
    return violations(fds
      .filter((fd) => fd.determinant.length > 0 && fd.determinant.every((d) => !pkSet.has(d)))
      .filter((fd) => fd.dependents.some((d) => pkSet.has(d)))
      .map((fd) => violation(
        `表 "${ctx.table.name}" 声明的主键 (${[...pkSet].sort().join("+")}) 被其他属性决定：${fd.raw} —— ` +
        `键不可能是候选键（它自己由 (${fd.determinant.join("+")}) 决定），声明的键与 FD 冲突`,
        at
      )));
  },
};

export const N3_RULES: readonly RuleDefinition[] = [
  N3001, N3002, N3003, N3014, N3004, N3005, N3006, N3007,
  N3008, N3009, N3010, N3011, N3012, N3013,
];
