/**
 * 跨规则的模型索引与判据助手（N3 / XS / DQ / CV 共用）。
 *
 * 为什么单独一个模块：
 *   · **schema 敏感的解析**。`Table s1.customer` 与 `Table s2.customer` 能同时存在（实测），
 *     而引擎按裸表名展平，所以「FK 悬空 / 类型不一致 / 跨层映射」必须先按 schema.name 解析，
 *     裸名只在**唯一命中**时才算数 —— 否则同名表会把类型比较比到另一张表上（静默错判）。
 *   · **确定性**。所有迭代都走排序后的数组；索引本身用 Map 做查找，不用 Map 的迭代序。
 *   · **三态**。找不到上游 / 没声明 FD / 证据不足一律返回 undefined，由规则降 unknown，
 *     不在这里猜（清单 §0 禁止启发式猜测）。
 */
import type { FieldJson, ModelJson, RefJson, TableJson } from "../../dsl/parse.ts";
import { decodeFdList } from "../../dsl/metadata.ts";
import type { FunctionalDependency } from "../../dsl/metadata.ts";
import type { RuleInput } from "../rule.ts";

type Meta = Record<string, { value?: unknown; type?: string }> | undefined;

export interface IndexedTable {
  table: TableJson;
  /** 所属 schema 名（DBML 默认 public） */
  schema: string;
}

export interface TableCandidates {
  /** 按 schema.name 优先、裸名兜底的候选（0 = 不存在，>1 = 不唯一 → 都算无法解析） */
  hits: IndexedTable[];
  /** 是否按 schema 精确命中（用于 message 区分「不存在」与「不唯一」） */
  bySchema: boolean;
}

export interface ModelIndex {
  entries: IndexedTable[];
  candidates(schema: string | undefined, name: string): TableCandidates;
  field(schema: string | undefined, table: string, field: string): FieldJson | undefined;
  /** 该表被多少张不同的表引用（XS-001 判「共享实体」用） */
  referencedBy(table: string): number;
}

const cache = new WeakMap<ModelJson, ModelIndex>();

export function indexOf(model: ModelJson): ModelIndex {
  const hit = cache.get(model);
  if (hit) return hit;
  const entries: IndexedTable[] = [];
  for (const schema of model.schemas ?? []) {
    const sName = typeof schema.name === "string" && schema.name.length > 0 ? schema.name : "public";
    for (const table of schema.tables ?? []) entries.push({ table, schema: sName });
  }
  entries.sort((a, b) => cmp(`${a.schema}.${a.table.name}`, `${b.schema}.${b.table.name}`));

  const byKey = new Map<string, IndexedTable>();
  const byName = new Map<string, IndexedTable[]>();
  for (const e of entries) {
    byKey.set(`${e.schema}.${e.table.name}`, e);
    const list = byName.get(e.table.name) ?? [];
    list.push(e);
    byName.set(e.table.name, list);
  }

  const candidates = (schema: string | undefined, name: string): TableCandidates => {
    if (schema) {
      const exact = byKey.get(`${schema}.${name}`);
      if (exact) return { hits: [exact], bySchema: true };
    }
    const bare = byName.get(name) ?? [];
    return { hits: bare, bySchema: false };
  };

  const referencedBy = (table: string): number => {
    const from = new Set<string>();
    for (const schema of model.schemas ?? [])
      for (const ref of schema.refs ?? [])
        for (const e of ref.endpoints ?? []) {
          const target = e.tableName;
          if (target !== table) continue;
          const other = (ref.endpoints ?? []).find((x) => x !== e)?.tableName;
          if (other && other !== table) from.add(other);
        }
    return from.size;
  };

  const index: ModelIndex = {
    entries,
    candidates,
    field: (schema, table, field) => {
      const c = candidates(schema, table);
      if (c.hits.length !== 1) return undefined;
      return (c.hits[0]!.table.fields ?? []).find((f) => f.name === field);
    },
    referencedBy,
  };
  cache.set(model, index);
  return index;
}

export function modelIndexOf(ctx: RuleInput): ModelIndex {
  return indexOf(ctx.model);
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---- metadata 读取（规则只读已归一的值：string / number / bool，F2）----

export function metaValue(meta: Meta, key: string): string | number | boolean | undefined {
  const v = meta?.[key]?.value;
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : undefined;
}

export function metaStr(meta: Meta, key: string): string | undefined {
  const v = metaValue(meta, key);
  if (v === undefined) return undefined;
  const s = String(v).trim();
  return s.length > 0 ? s : undefined;
}

export function metaBool(meta: Meta, key: string): boolean | undefined {
  const v = metaValue(meta, key);
  return typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : undefined;
}

/** 值形如 `a.b.c` 或模型内表名，取最后一段用于匹配模型表 */
export function lastSegment(ref: string): string {
  const parts = ref.split(".").filter((p) => p.length > 0);
  return parts[parts.length - 1] ?? ref;
}

export function layerOf(t: TableJson): string | undefined {
  return metaStr(t.metadata, "layer");
}
export function domainOf(t: TableJson): string | undefined {
  return metaStr(t.metadata, "domain");
}
export function kindOf(t: TableJson): string | undefined {
  return metaStr(t.metadata, "kind");
}
export const isMart = (t: TableJson): boolean => layerOf(t) === "mart";

export function fieldByName(t: TableJson, name: string): FieldJson | undefined {
  return (t.fields ?? []).find((f) => f.name === name);
}

/**
 * 表级 indexes 里的列名（实测契约：**复合 PK 不会挂在 field.pk 上**，而是变成
 * `indexes: [{ pk: true, columns: [{type:'column', value:'a'}, ...] }]`，同时 field.pk 全为 false）。
 * 只看 field.pk 会把复合键表判成「无声明键」，整套 N3 判据全错位。
 */
function indexColumnNames(t: TableJson, kind: "pk" | "unique"): string[] {
  const out: string[] = [];
  for (const raw of t.indexes ?? []) {
    if (typeof raw !== "object" || raw === null) continue;
    const ix = raw as { pk?: unknown; unique?: unknown; columns?: unknown };
    const hit = kind === "pk" ? ix.pk === true : ix.unique === true;
    if (!hit || !Array.isArray(ix.columns)) continue;
    for (const col of ix.columns) {
      if (typeof col !== "object" || col === null) continue;
      const v = (col as { value?: unknown }).value;
      if (typeof v === "string" && v.length > 0) out.push(v);
    }
  }
  return out;
}

/** 声明的主键列名（field.pk ∪ 复合 pk index），升序 */
export function pkNames(t: TableJson): string[] {
  const names = new Set(indexColumnNames(t, "pk"));
  for (const f of t.fields ?? []) if (f.pk === true) names.add(f.name);
  return [...names].sort();
}

/** 候选键（主键 ∪ unique 列 ∪ unique index） */
export function candidateKeyNames(t: TableJson): string[] {
  const names = new Set(pkNames(t));
  for (const f of t.fields ?? []) if (f.unique === true) names.add(f.name);
  for (const n of indexColumnNames(t, "unique")) names.add(n);
  return [...names].sort();
}

/**
 * 声明的全部键/索引列（PK ∪ unique ∪ 普通 index），升序。
 * PH-003（缺索引）与 PH-006（大字段进键/索引）判「这一列已经在键里」用。
 */
export function allIndexColumnNames(t: TableJson): string[] {
  const names = new Set(candidateKeyNames(t));
  for (const raw of t.indexes ?? []) {
    if (typeof raw !== "object" || raw === null) continue;
    const cols = (raw as { columns?: unknown }).columns;
    if (!Array.isArray(cols)) continue;
    for (const col of cols) {
      if (typeof col !== "object" || col === null) continue;
      const v = (col as { value?: unknown }).value;
      if (typeof v === "string" && v.length > 0) names.add(v);
    }
  }
  return [...names].sort();
}

export function pkFields(t: TableJson): FieldJson[] {
  const names = new Set(pkNames(t));
  return (t.fields ?? []).filter((f) => names.has(f.name));
}

export function nonKeyFields(t: TableJson): FieldJson[] {
  const names = new Set(pkNames(t));
  return (t.fields ?? []).filter((f) => !names.has(f.name));
}

/**
 * 声明的函数依赖。**未声明返回 undefined**（不是空数组）：
 * 「没声明」与「声明了但为空」在判据上是两件事 —— 前者降 unknown（N3-014），后者是模型写错。
 */
export function fdsOf(t: TableJson): FunctionalDependency[] | undefined {
  const raw = metaStr(t.metadata, "dependencies");
  return raw === undefined ? undefined : decodeFdList(raw);
}

/** 关系的两侧：一个端点、一端多端。M:N 用 manyToMany 标出（N3-011） */
export interface RefSide {
  table?: string;
  schema?: string;
  fields: string[];
}
export interface RefSides {
  one?: RefSide;
  many?: RefSide;
  manyToMany: boolean;
}

export function refSides(ref: RefJson): RefSides {
  const ends = (ref.endpoints ?? []).map((e) => ({
    ...(e.tableName !== undefined ? { table: e.tableName } : {}),
    ...(e.schemaName !== undefined && e.schemaName !== null ? { schema: e.schemaName } : {}),
    fields: e.fieldNames ?? [],
    relation: e.relation ?? "",
  }));
  const manyToMany = ends.length === 2 && ends.every((e) => e.relation === "*");
  const one = ends.find((e) => e.relation === "1") ?? ends[0];
  const many = ends.find((e) => e !== one && e.relation === "*") ?? ends[1] ?? ends[0];
  const strip = (e: (typeof ends)[number] | undefined): RefSide | undefined =>
    e
      ? {
          ...(e.table !== undefined ? { table: e.table } : {}),
          ...(e.schema !== undefined ? { schema: e.schema } : {}),
          fields: e.fields,
        }
      : undefined;
  const oneSide = strip(one);
  const manySide = strip(many);
  return { ...(oneSide ? { one: oneSide } : {}), ...(manySide ? { many: manySide } : {}), manyToMany };
}

/** FK 有向边（被引用表 → 引用表），序号即解析顺序（定位用） */
export interface RefEdge {
  index: number;
  from: string;
  to: string;
}

export function refEdges(refs: RefJson[]): RefEdge[] {
  const out: RefEdge[] = [];
  refs.forEach((ref, index) => {
    const s = refSides(ref);
    const from = s.one?.table;
    const to = s.many?.table;
    if (from && to) out.push({ index, from, to });
  });
  return out.sort((a, b) => a.index - b.index);
}

/**
 * 强连通分量（N3-007 循环依赖）。Tarjan，节点与边先排序 —— 结果与 Map 迭代序无关（A1）。
 * 自引用（from === to）不算环，由 N3-008 单独管。
 */
export function stronglyConnected(nodes: string[], edges: RefEdge[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const n of [...nodes].sort()) adj.set(n, []);
  for (const e of edges) {
    if (e.from === e.to) continue;
    const list = adj.get(e.from);
    if (list && adj.has(e.to)) list.push(e.to);
  }
  for (const list of adj.values()) list.sort();

  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const out: string[][] = [];

  const visit = (v: string): void => {
    index.set(v, counter);
    low.set(v, counter);
    counter++;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = [];
      let w: string | undefined;
      do {
        w = stack.pop();
        if (w === undefined) break;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1) out.push(comp.sort());
    }
  };
  for (const v of adj.keys()) if (!index.has(v)) visit(v);
  return out.sort((a, b) => cmp(a.join(","), b.join(",")));
}

// ---- 跨层映射（XS 组）：`source` metadata → 模型里的上游表/列 ----

export interface Upstream {
  table?: IndexedTable;
  field?: FieldJson;
}

function sourceTableName(raw: string): string {
  return lastSegment(raw);
}

/** 表的 `source`（`dsrc.schema.table`）解析到模型内同名上游表；不唯一/不存在 → undefined */
export function upstreamTable(index: ModelIndex, t: TableJson): IndexedTable | undefined {
  const raw = metaStr(t.metadata, "source");
  if (raw === undefined) return undefined;
  const hits = index.candidates(undefined, sourceTableName(raw)).hits;
  const sources = hits.filter((h) => layerOf(h.table) === "source");
  const use = sources.length > 0 ? sources : hits;
  return use.length === 1 ? use[0] : undefined;
}

/**
 * 下游列的上游列：列级 `source` 优先（`dsrc.schema.table.col` 或 `col`），
 * 否则退回「同名列」。解析不到唯一上游 → field 为 undefined。
 */
export function upstreamField(index: ModelIndex, mart: TableJson, field: FieldJson): Upstream {
  const raw = metaStr(field.metadata, "source");
  let colName: string | undefined;
  let tableOverride: string | undefined;
  if (raw !== undefined) {
    const parts = raw.split(".").filter((p) => p.length > 0);
    colName = parts[parts.length - 1];
    if (parts.length >= 3) tableOverride = parts[parts.length - 2];
  }
  const up = tableOverride
    ? (index.candidates(undefined, tableOverride).hits.length === 1 ? index.candidates(undefined, tableOverride).hits[0] : undefined)
    : upstreamTable(index, mart);
  if (!up) return {};
  const name = colName ?? field.name;
  const f = fieldByName(up.table, name);
  return f ? { table: up, field: f } : { table: up };
}

/** 下游表的列是否至少有一处映射证据（表级 source 或列级 source） */
export function hasMapping(t: TableJson): boolean {
  if (metaStr(t.metadata, "source") !== undefined) return true;
  return (t.fields ?? []).some((f) => metaStr(f.metadata, "source") !== undefined);
}
