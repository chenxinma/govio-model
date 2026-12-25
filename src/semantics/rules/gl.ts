/**
 * GL 组：术语与定义（一期 11 条，M3）。
 *
 * 分工（避免与 M2 的 CM-006 打架）：
 *   · GL-001/002/003 判「列」的术语挂接与定义质量（术语挂接率的分母是列）；
 *   · GL-004/005 是**模型级**的术语一致性（同一 term_id 多定义 / 不同 term_id 同定义）；
 *   · GL-006/007/009 需要外部权威（TDS 标准 / 图谱别名）→ 按 D28 用 stub adapter 注入快照，
 *     无数据时引擎按 `needs` 跳过并降 unknown，规则本身不抛错、不猜；
 *   · GL-005/011 是 `auto: false`（Agent 草案 + 人裁决）→ 输出 `unknown`，进人工确认清单，
 *     **不产出违规 severity**（同 SC-003 的处理方式）。
 *
 * 判据来源全部不写死在规则里：阈值/词表从 `checks.default.yaml` 的 params 取（D30）。
 */
import { decodeMeta } from "../../dsl/metadata.ts";
import { note, ok, unknown, violation, violations, paramStrings, paramNumber } from "../rule.ts";
import type { FieldCtx, ModelCtx, RuleDefinition, RuleResult, TableCtx } from "../rule.ts";
import { fieldAt, modelAt } from "./anchors.ts";
import { metaStr } from "./model-index.ts";

type Meta = Record<string, { value?: unknown; type?: string }> | undefined;

const str = (meta: Meta, key: string): string | undefined => metaStr(meta, key);

/** 字符串编码的列表键解码（F2：DBML 只收 string/number/bool） */
function list(meta: Meta, key: string): string[] {
  const raw = str(meta, key);
  if (raw === undefined) return [];
  const decoded = decodeMeta(key, raw).value;
  return Array.isArray(decoded) ? decoded.map((x) => String(x).trim()).filter((x) => x.length > 0) : [];
}

/** 归一后的定义文本（比较用：大小写、空白、句末标点不比） */
const norm = (s: string): string => s.toLowerCase().replace(/[\s，。；、,.;:：!！?？"'“”‘’()（）]/g, "");

/** 「定义是占位」的词面（清单原文：无/待补/TBD 或与名称完全相同） */
const PLACEHOLDERS: readonly string[] = ["无", "待补", "待定", "待完善", "暂无", "tbd", "todo", "n/a", "na", "-", "—", "?"];

function placeholderReason(definition: string | undefined, name: string): string | undefined {
  if (definition === undefined) return undefined;
  const n = norm(definition);
  if (n.length === 0) return "定义为空";
  if (n === norm(name)) return `定义与名称完全相同（"${definition}"）`;
  const p = PLACEHOLDERS.find((x) => n === norm(x));
  if (p !== undefined) return `定义是占位符（"${definition}"）`;
  return undefined;
}

/** 定义相似度：字符 bigram 的 Jaccard（纯算术，不做同义词猜测；GL-005 只提示不合并） */
function bigrams(text: string): Set<string> {
  const n = norm(text);
  const out = new Set<string>();
  if (n.length === 1) out.add(n);
  for (let i = 0; i + 1 < n.length; i++) out.add(n.slice(i, i + 2));
  return out;
}

function jaccard(a: string, b: string): number {
  const sa = bigrams(a);
  const sb = bigrams(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  return inter / (sa.size + sb.size - inter);
}

// ---- GL-001 未挂术语（warn）----
const GL001: RuleDefinition = {
  code: "GL-001",
  scope: "field",
  run: (ctx: FieldCtx) => {
    if (ctx.fstr("term_id") !== undefined) return ok();
    if (ctx.fstr("standard") !== undefined || ctx.fstr("code_set") !== undefined) return ok();
    return violation(
      `列 "${ctx.table.name}.${ctx.field.name}" 未挂术语（无 term_id / standard / code_set）—— ` +
      `术语挂接率的分母就是这类列，挂不上就答不出"这个字段业务上是什么"`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GL-002 缺定义（warn）----
const GL002: RuleDefinition = {
  code: "GL-002",
  scope: "field",
  run: (ctx: FieldCtx) => {
    if (ctx.fstr("definition") !== undefined) return ok();
    return violation(
      `列 "${ctx.table.name}.${ctx.field.name}" 没有 definition（ISO 11179 定义的唯一出处）—— ` +
      `只有 note 不算定义：note 是给读者看的备注，定义是给系统比对/贯标用的`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GL-003 定义是占位（warn）----
const GL003: RuleDefinition = {
  code: "GL-003",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const reason = placeholderReason(ctx.fstr("definition"), ctx.field.name);
    if (reason === undefined) return ok();
    return violation(
      `列 "${ctx.table.name}.${ctx.field.name}" ${reason} —— 占位定义会让术语命中与贯标比对全部失真`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GL-004 同名异义（error）：同一 term_id 对应多个不同 definition ----
const GL004: RuleDefinition = {
  code: "GL-004",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const byTerm = new Map<string, { where: string; definition: string }[]>();
    for (const t of ctx.tables) {
      const tTerm = metaStr(t.metadata, "term_id");
      const tDef = metaStr(t.metadata, "definition");
      if (tTerm !== undefined && tDef !== undefined)
        byTerm.set(tTerm, [...(byTerm.get(tTerm) ?? []), { where: t.name, definition: tDef }]);
      for (const f of t.fields ?? []) {
        const fTerm = metaStr(f.metadata, "term_id");
        const fDef = metaStr(f.metadata, "definition");
        if (fTerm !== undefined && fDef !== undefined)
          byTerm.set(fTerm, [...(byTerm.get(fTerm) ?? []), { where: `${t.name}.${f.name}`, definition: fDef }]);
      }
    }
    const results: RuleResult[] = [];
    for (const term of [...byTerm.keys()].sort()) {
      const defs = byTerm.get(term)!;
      const distinct = [...new Set(defs.map((d) => norm(d.definition)))];
      if (distinct.length <= 1) continue;
      const where = defs.map((d) => d.where).sort();
      results.push(
        violation(
          `术语 ${term} 对应 ${distinct.length} 个不同定义（出现在 ${where.join("、")}）—— ` +
          `同一 term_id 的定义必须唯一，否则口径比对无从进行`,
          modelAt(ctx)
        )
      );
    }
    return violations(results);
  },
};

// ---- GL-005 异名同义（info · auto:false = Agent 草案 + 人裁决）----
const GL005: RuleDefinition = {
  code: "GL-005",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const threshold = paramNumber(ctx, "similarity_threshold", 0.8);
    const maxPairs = paramNumber(ctx, "max_candidates", 10);
    const byTerm = new Map<string, string>();
    for (const t of ctx.tables) {
      const term = metaStr(t.metadata, "term_id");
      const def = metaStr(t.metadata, "definition");
      if (term !== undefined && def !== undefined && !byTerm.has(term)) byTerm.set(term, def);
      for (const f of t.fields ?? []) {
        const ft = metaStr(f.metadata, "term_id");
        const fd = metaStr(f.metadata, "definition");
        if (ft !== undefined && fd !== undefined && !byTerm.has(ft)) byTerm.set(ft, fd);
      }
    }
    const terms = [...byTerm.keys()].sort();
    const pairs: string[] = [];
    for (let i = 0; i < terms.length; i++)
      for (let j = i + 1; j < terms.length; j++) {
        const a = terms[i]!;
        const b = terms[j]!;
        if (norm(byTerm.get(a)!) === norm(byTerm.get(b)!)) continue;
        const score = jaccard(byTerm.get(a)!, byTerm.get(b)!);
        if (score >= threshold) pairs.push(`${a} ↔ ${b}（相似度 ${score.toFixed(2)}）`);
        if (pairs.length >= maxPairs) break;
      }
    if (pairs.length === 0) return ok();
    const anchor = modelAt(ctx);
    return {
      state: "unknown",
      findings: [
        {
          message:
            `Agent 草案（auto:false，待人裁决）：以下术语对的业务定义高度重合但 term_id 不同 —— ${pairs.join("；")}。` +
            `只提示不合并（R12）：口径相同就应复用同一 term_id，口径不同应补差异说明`,
          severity: "unknown",
          ...anchor,
        },
      ],
    };
  },
};

// ---- GL-006 定义与 TDS 不一致（error，needs tds）----
const GL006: RuleDefinition = {
  code: "GL-006",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const standards = ctx.tds?.standards;
    if (!standards || standards.length === 0) return ok();
    const key = ctx.fstr("standard") ?? ctx.fstr("term_id");
    const definition = ctx.fstr("definition");
    if (key === undefined || definition === undefined) return ok();
    const hit = standards.find((s) => s.standard_id === key);
    if (!hit?.definition) return ok();
    if (norm(hit.definition) === norm(definition)) return ok();
    return violation(
      `列 "${ctx.table.name}.${ctx.field.name}" 的定义与 TDS 标准 ${key} 不一致（**以 TDS 为权威源**，模型侧记 drift）：` +
      `模型="${definition}"，TDS="${hit.definition}"`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GL-007 缺同义词（info，needs graph）----
const GL007: RuleDefinition = {
  code: "GL-007",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const aliases = ctx.graph?.aliases;
    if (!aliases || aliases.length === 0) return ok();
    const term = ctx.fstr("term_id");
    if (term === undefined) return ok();
    if (ctx.fstr("synonyms") !== undefined) return ok();
    const hit = aliases.find((a) => a.term_id === term);
    if (!hit || hit.aliases.length === 0) return ok();
    return note(
      `图谱里 ${term} 有别名 ${hit.aliases.join("、")}，但列 "${ctx.table.name}.${ctx.field.name}" 没声明 synonyms —— ` +
      `把已知别名写进 synonyms，检索与命名统一才能命中`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GL-008 码值列无允许值（warn）----
const GL008: RuleDefinition = {
  code: "GL-008",
  scope: "field",
  run: (ctx: FieldCtx) => {
    if (ctx.fstr("code_set") !== undefined) return ok();
    if (list(ctx.fmeta, "allowed_values").length > 0) return ok();
    // 「码值列」的判定只用**已声明的信号**：枚举类型，或命中可配置的命名后缀清单
    const suffixes = paramStrings(ctx, "code_column_suffixes");
    const effective = suffixes.length > 0 ? suffixes : ["_status", "_type", "_flag", "_level", "_state"];
    const base = ctx.typeName.replace(/\(.*$/, "");
    const byType = base === "enum";
    const byName = effective.some((x) => ctx.field.name.toLowerCase().endsWith(x.toLowerCase()));
    if (!byType && !byName) return ok();
    return violation(
      `码值列 "${ctx.table.name}.${ctx.field.name}" 既未挂 code_set 也未列 allowed_values —— ` +
      `允许值不声明，取值就无法校验，跨系统口径也追不到同一份码表`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GL-009 码值与标准不一致（error，needs tds）----
const GL009: RuleDefinition = {
  code: "GL-009",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const standards = ctx.tds?.standards;
    if (!standards || standards.length === 0) return ok();
    const key = ctx.fstr("standard") ?? ctx.fstr("code_set");
    if (key === undefined) return ok();
    const modelValues = list(ctx.fmeta, "allowed_values").map((v) => v.toLowerCase()).sort();
    if (modelValues.length === 0) return ok();
    const hit = standards.find((s) => s.standard_id === key);
    const tdsValues = (hit?.allowed_values ?? []).map((v) => v.toLowerCase()).sort();
    if (tdsValues.length === 0) return ok();
    if (modelValues.join("|") === tdsValues.join("|")) return ok();
    return violation(
      `列 "${ctx.table.name}.${ctx.field.name}" 的允许值与 TDS 标准 ${key} 不一致：` +
      `仅模型有 [${modelValues.filter((v) => !tdsValues.includes(v)).join(",")}]，仅 TDS 有 [${tdsValues.filter((v) => !modelValues.includes(v)).join(",")}]`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GL-010 缺单位/表示类（warn）----
const GL010: RuleDefinition = {
  code: "GL-010",
  scope: "field",
  run: (ctx: FieldCtx) => {
    if (ctx.fstr("unit") !== undefined) return ok();
    const suffixes = paramStrings(ctx, "unit_column_suffixes");
    const effective =
      suffixes.length > 0
        ? suffixes
        : ["amount", "price", "cost", "fee", "balance", "qty", "quantity", "rate", "ratio", "duration"];
    const lower = ctx.field.name.toLowerCase();
    const hit = effective.find((x) => lower.endsWith(x.toLowerCase()) || lower.includes(`_${x.toLowerCase()}`));
    if (hit === undefined) return ok();
    return violation(
      `列 "${ctx.table.name}.${ctx.field.name}" 带「${hit}」语义但未声明 unit（表示类：金额要币种、时长要单位、比例要基数）—— ` +
      `ISO 11179 的表示类缺失会让同一个数在不同系统里被当成不同单位`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GL-011 定义含歧义词（info · auto:false = Agent 草案 + 人裁决）----
const GL011: RuleDefinition = {
  code: "GL-011",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const definition = ctx.fstr("definition");
    if (definition === undefined) return ok();
    const words = paramStrings(ctx, "ambiguous_words");
    const effective =
      words.length > 0 ? words : ["大约", "一般", "原则上", "通常", "可能", "大概", "左右", "适当", "尽量", "基本"];
    const hits = effective.filter((w) => definition.includes(w));
    if (hits.length === 0) return ok();
    const anchor = fieldAt(ctx, ctx.table.name, ctx.field.name);
    return unknown(
      `Agent 草案（auto:false，待人裁决）：列 "${ctx.table.name}.${ctx.field.name}" 的定义含不可测措辞「${hits.join("、")}」` +
      `—— 定义要可验证（"大约 30 天" 无法校验），请改写或确认这是业务原文`,
      anchor
    );
  },
};

export const GL_RULES: readonly RuleDefinition[] = [
  GL001, GL002, GL003, GL004, GL005, GL006, GL007, GL008, GL009, GL010, GL011,
];

