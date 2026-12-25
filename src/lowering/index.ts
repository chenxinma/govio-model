/**
 * 3NF 语义构件 → 物理表/列/约束模型（M4，路线图 §3「M4 lowering + 五方言 DDL」）。
 *
 * 为什么单独一层（D25）：duckdb 与 trino **都从物理 model 直接 emit**，不改写 postgres 文本
 * —— 文本改写无法可靠保证 A2 的非法构造黑名单（漏一个 `SERIAL`/`nextval` 就是非法 DDL）。
 * 于是「语义构件 → 物理构件」必须先有一份**方言无关**的中间产物，再由各方言 emitter 决定
 * 保留 / 降级 / 丢弃三分类。
 *
 * 纪律：
 *   · **纯函数**：不读时钟、不读环境、不改入参；同一模型 → 同一字节（A1）。
 *   · **固定键序**：所有对象字面量按下方 interface 的声明顺序构造，JSON.stringify 可比对。
 *   · **排序固定**：表按 schema.name、列按源声明序、枚举按 schema.name、外键按源 ref 序。
 *   · **F9**：`type_name` 自带参数（`varchar(32)`）—— 一律拆成 base + args，白名单/映射都吃 base。
 *
 * 消费方：`src/ddl/` 的五个 emitter（pg/mysql/oracle 走 @dbml/core 原生，仍需要本层的
 * `commentOf()` 做 F4 的 note 映射）；`src/semantics/rules/ph.ts` 的 PH-001/002 读同一份降级记录。
 */
import type { FieldJson, ModelJson, RefJson, TableJson } from "../dsl/parse.ts";
import { argsOf, baseType } from "../semantics/naming-pack.ts";

/** 进 COMMENT 的 metadata 键（F4）：DBML 导出只认原生 `note`，`definition` 必须显式映射 */
export const DEFAULT_COMMENT_KEYS: readonly string[] = ["definition"];

/** 默认值原样保留（类型转换在各方言 emitter 里做 —— boolean 的 TRUE/FALSE、表达式加括号） */
export interface PhysicalDefault {
  kind: "string" | "number" | "boolean" | "expression";
  value: string | number | boolean;
}

export interface PhysicalColumn {
  name: string;
  /** 归一后的基类型（小写、已剔参数，F9） */
  typeName: string;
  /** 类型参数：`varchar(32)` → "32"，`decimal(18,2)` → "18,2" */
  args?: string;
  /** 源里写的完整类型名（`varchar(32)`），降级与调试用 */
  declaredType: string;
  notNull: boolean;
  increment: boolean;
  /** 单列唯一（field.unique） */
  unique: boolean;
  default?: PhysicalDefault;
  /** 命中 schema 里声明的 Enum 时的取值列表（顺序即声明序） */
  enumValues?: string[];
  /** COMMENT 文本（原生 note + commentKeys 映射，F4） */
  comment?: string;
}

export interface PhysicalIndex {
  name?: string;
  columns: string[];
  unique: boolean;
}

export interface PhysicalTable {
  schema: string;
  name: string;
  columns: PhysicalColumn[];
  /** 声明的主键列（复合 PK 在 `indexes[a,b] [pk]` 上，不在 field.pk 上 —— 实测契约） */
  primaryKey: string[];
  /** 表级唯一约束（复合 unique index / 单列以外的 unique 组合） */
  uniques: string[][];
  /** 非唯一索引（含 DBML 里显式命名的索引） */
  indexes: PhysicalIndex[];
  comment?: string;
}

export interface PhysicalForeignKey {
  schema: string;
  table: string;
  columns: string[];
  refSchema: string;
  refTable: string;
  refColumns: string[];
}

export interface PhysicalEnum {
  schema: string;
  name: string;
  values: string[];
}

export interface PhysicalModel {
  tables: PhysicalTable[];
  enums: PhysicalEnum[];
  foreignKeys: PhysicalForeignKey[];
}

type Meta = Record<string, { value?: unknown; type?: string }> | undefined;

export interface LowerOptions {
  /** 映射进 COMMENT 的 metadata 键（F4）；缺省 `["definition"]` */
  commentKeys?: readonly string[];
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function metaStr(meta: Meta, key: string): string | undefined {
  const v = meta?.[key]?.value;
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s.length > 0 ? s : undefined;
}

/**
 * F4：原生 note + 企业选定 metadata 键 → 一段 COMMENT 文本。
 * 顺序固定（note 在前，键按 commentKeys 序），分隔符 ` | `；两者都没有 → undefined（不出 COMMENT）。
 * native 导出侧（pg/mysql/oracle）与本层共用这一个实现，避免「说明书里有定义、库里无注释」。
 */
export function commentOf(
  note: string | null | undefined,
  metadata: Meta,
  keys: readonly string[] = DEFAULT_COMMENT_KEYS
): string | undefined {
  const parts: string[] = [];
  const n = typeof note === "string" ? note.trim() : "";
  if (n.length > 0) parts.push(n);
  for (const k of keys) {
    const v = metaStr(metadata, k);
    if (v !== undefined && !parts.includes(v)) parts.push(v);
  }
  return parts.length > 0 ? parts.join(" | ") : undefined;
}

function defaultOf(raw: unknown): PhysicalDefault | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const d = raw as { value?: unknown; type?: unknown };
  const type = typeof d.type === "string" ? d.type : undefined;
  const v = d.value;
  if (type === "number" && typeof v === "number") return { kind: "number", value: v };
  if (type === "boolean" && (v === true || v === false)) return { kind: "boolean", value: v };
  if (type === "boolean" && typeof v === "string") return { kind: "boolean", value: v };
  if (type === "expression" && typeof v === "string") return { kind: "expression", value: v };
  if (typeof v === "string") return { kind: "string", value: v };
  if (typeof v === "number") return { kind: "number", value: v };
  if (typeof v === "boolean") return { kind: "boolean", value: v };
  return undefined;
}

/** 表级 indexes 里的列名（`{type:'column', value:'x'}`）；kind 决定取 pk / unique / 全部 */
function indexEntries(t: TableJson): { pk: boolean; unique: boolean; name?: string; columns: string[] }[] {
  const out: { pk: boolean; unique: boolean; name?: string; columns: string[] }[] = [];
  for (const raw of t.indexes ?? []) {
    if (typeof raw !== "object" || raw === null) continue;
    const ix = raw as { pk?: unknown; unique?: unknown; name?: unknown; columns?: unknown };
    const cols: string[] = [];
    if (Array.isArray(ix.columns))
      for (const col of ix.columns) {
        if (typeof col !== "object" || col === null) continue;
        const v = (col as { value?: unknown }).value;
        if (typeof v === "string" && v.length > 0) cols.push(v);
      }
    if (cols.length === 0) continue;
    const name = typeof ix.name === "string" && ix.name.length > 0 ? ix.name : undefined;
    out.push({ pk: ix.pk === true, unique: ix.unique === true, ...(name ? { name } : {}), columns: cols });
  }
  return out;
}

function buildTable(
  table: TableJson,
  schema: string,
  enums: PhysicalEnum[],
  keys: readonly string[]
): PhysicalTable {
  const columns: PhysicalColumn[] = [];
  for (const f of table.fields ?? []) {
    const declaredType = f.type?.type_name ?? "";
    const base = baseType(declaredType);
    const args = argsOf(declaredType) ?? (typeof f.type?.args === "string" && f.type.args.length > 0 ? f.type.args : undefined);
    // 枚举值只认真正的 Enum 声明（类型名命中模型里的 Enum），不靠命名猜测；同 schema 优先
    const entry = enums.find((e) => e.name.toLowerCase() === base && e.schema === schema)
      ?? enums.find((e) => e.name.toLowerCase() === base);
    const def = defaultOf(f.dbdefault);
    const comment = commentOf(f.note, f.metadata, keys);
    columns.push({
      name: f.name,
      typeName: base,
      ...(args ? { args } : {}),
      declaredType,
      notNull: f.not_null === true,
      increment: f.increment === true,
      unique: f.unique === true,
      ...(def ? { default: def } : {}),
      ...(entry ? { enumValues: [...entry.values] } : {}),
      ...(comment ? { comment } : {}),
    });
  }

  const pkIndex = indexEntries(table).find((ix) => ix.pk);
  const primaryKey = pkIndex
    ? [...pkIndex.columns]
    : (table.fields ?? []).filter((f) => f.pk === true).map((f) => f.name);

  const uniques: string[][] = [];
  const indexes: PhysicalIndex[] = [];
  for (const ix of indexEntries(table)) {
    if (ix.pk) continue;
    if (ix.unique) uniques.push([...ix.columns]);
    else indexes.push({ ...(ix.name ? { name: ix.name } : {}), columns: [...ix.columns], unique: false });
  }

  const comment = commentOf(table.note, table.metadata, keys);
  return {
    schema,
    name: table.name,
    columns,
    primaryKey,
    uniques,
    indexes,
    ...(comment ? { comment } : {}),
  };
}

function buildForeignKeys(ref: RefJson, schema: string): PhysicalForeignKey | undefined {
  const ends = ref.endpoints ?? [];
  if (ends.length !== 2) return undefined;
  const one = ends.find((e) => e.relation === "1") ?? ends[0];
  const many = ends.find((e) => e !== one) ?? ends[1];
  if (!one || !many) return undefined;
  // M:N 不是 FK（N3-011 管）；一端多端才算
  if (one.relation === "*" && many.relation === "*") return undefined;
  const columns = many.fieldNames ?? [];
  const refColumns = one.fieldNames ?? [];
  if (!many.tableName || !one.tableName || columns.length === 0 || refColumns.length === 0) return undefined;
  return {
    schema,
    table: many.tableName,
    columns: [...columns],
    refSchema: typeof many.schemaName === "string" && many.schemaName ? many.schemaName : schema,
    refTable: one.tableName,
    refColumns: [...refColumns],
  };
}

/**
 * 语义构件 → 物理构件。3NF 的构件全集：表、列、主键、唯一、索引、外键、枚举、注释。
 *
 * @dbml/core 的 JSON 里 schema 缺省名是 `public`（实测），这里统一补齐，避免 emitter 各判一次。
 */
export function lower(model: ModelJson, opts: LowerOptions = {}): PhysicalModel {
  const keys = opts.commentKeys ?? DEFAULT_COMMENT_KEYS;

  const enums: PhysicalEnum[] = [];
  for (const schema of model.schemas ?? []) {
    const sName = typeof schema.name === "string" && schema.name.length > 0 ? schema.name : "public";
    for (const e of schema.enums ?? []) {
      if (typeof e?.name !== "string" || e.name.length === 0) continue;
      enums.push({ schema: sName, name: e.name, values: (e.values ?? []).map((v) => v.name) });
    }
  }
  enums.sort((a, b) => cmp(`${a.schema}.${a.name}`, `${b.schema}.${b.name}`));

  const tables: PhysicalTable[] = [];
  const foreignKeys: PhysicalForeignKey[] = [];
  for (const schema of model.schemas ?? []) {
    const sName = typeof schema.name === "string" && schema.name.length > 0 ? schema.name : "public";
    for (const table of schema.tables ?? []) tables.push(buildTable(table, sName, enums, keys));
    for (const ref of schema.refs ?? []) {
      const fk = buildForeignKeys(ref, sName);
      if (fk) foreignKeys.push(fk);
    }
  }
  tables.sort((a, b) => cmp(`${a.schema}.${a.name}`, `${b.schema}.${b.name}`));

  return { tables, enums, foreignKeys };
}

/** 列类型是否为「大字段」（PH-006）：text/blob/bytea/clob，或 varchar(n)/char(n) 超过阈值 */
export function isLargeType(c: { typeName: string; args?: string }, longTextChars: number): boolean {
  if (["text", "blob", "bytea", "clob", "longtext", "ntext", "json", "jsonb", "xml"].includes(c.typeName)) return true;
  if (c.typeName === "varchar" || c.typeName === "char" || c.typeName === "nvarchar") {
    const n = Number.parseInt(c.args ?? "", 10);
    return Number.isFinite(n) && n >= longTextChars;
  }
  return false;
}
