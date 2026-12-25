/**
 * 降级 emitter 骨架（D25）：duckdb 与 trino **共用**这一份，只换方言 profile。
 *
 * 三分类（spec §7「约束保留 / 降级 / 丢弃」）：
 *   · **保留**：直接落成目标方言的 DDL；
 *   · **改写**（rewritten）：语义等价换写法 —— duckdb 无 identity → `CREATE SEQUENCE` + `DEFAULT nextval()`；
 *   · **逻辑约束**（logical_only）：DDL 不落地，但构造**不丢**，进「逻辑约束清单」交给说明书/PH-001；
 *   · **丢弃**（dropped）：连逻辑约束都不成立（如目标方言根本没有的构造）。
 *
 * 为什么不做文本改写（D25）：改写 postgres 文本无法可靠保证 A2 的黑名单
 * （漏一个 `SERIAL`/`nextval`/`WITH (` 就是非法 DDL），且三方言的差异藏在每条语句的细节里。
 * 从物理 model 生成才能让「哪些构造被降级」变成**数据**（degraded 记录），而不是正则猜测。
 *
 * 确定性（A1）：无时钟、无随机；语句顺序固定（枚举 → 序列 → 表 → 索引 → 注释），
 * 表按 FK 拓扑序（同层按 schema.name），索引/注释按表序与列序。
 */
import type { PhysicalColumn, PhysicalForeignKey, PhysicalModel, PhysicalTable } from "../lowering/index.ts";
import type { Dialect } from "./dialects.ts";

/** 被降级 / 改写 / 丢弃的构造（PH-001 与 trino 逻辑约束清单的数据源） */
export interface DegradedConstraint {
  /** 构造种类 */
  kind: "primary_key" | "foreign_key" | "unique" | "index" | "enum" | "identity";
  action: "rewritten" | "logical_only" | "dropped";
  schema: string;
  table: string;
  columns: string[];
  /** 人读说明（进说明书与 finding message；不得含时间戳） */
  detail: string;
}

export interface DegradedDdl {
  dialect: Dialect;
  text: string;
  /** 降级记录，已按 table → kind → columns 排序 */
  degraded: DegradedConstraint[];
}

/**
 * 方言 profile：把「方言差异」写成数据 + 两个小映射，骨架只管装配。
 * 新增方言 = 加一个 profile（不改骨架），这也是 D25 要共用骨架的原因。
 */
export interface EmitProfile {
  dialect: Dialect;
  /** 列类型（base + args → 方言类型） */
  columnType(column: PhysicalColumn): string;
  /** 表名/序列名的限定形式（duckdb 的 public 不限定；trino 一律 schema.table） */
  qualify(schema: string, name: string): string;
  /** 语句前缀（如 `CREATE SCHEMA IF NOT EXISTS`），返回空数组表示不需要 */
  preamble(tables: PhysicalTable[]): string[];
  keeps: {
    primaryKey: boolean;
    foreignKey: boolean;
    unique: boolean;
    index: boolean;
    /** 是否支持 `CREATE TYPE … AS ENUM` */
    enumType: boolean;
  };
  /** 注释落法：separate = 表后 `COMMENT ON`；inline = 列/表定义内 `COMMENT '…'` */
  comments: "separate" | "inline";
  /** identity 处理：sequence = 改写成 CREATE SEQUENCE + DEFAULT nextval()；drop = 不落地 */
  identity: "sequence" | "drop";
  /** 不支持 enum 类型时枚举列的替代类型（trino → VARCHAR） */
  enumColumnType: string;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const tableKey = (t: { schema: string; name: string }): string => `${t.schema}.${t.name}`;
/** FK 记录用（表名在 `table`/`refTable` 上，不叫 name） */
const fkKey = (fk: PhysicalForeignKey): string => `${fk.schema}.${fk.table}`;
const fkTargetKey = (fk: PhysicalForeignKey): string => `${fk.refSchema}.${fk.refTable}`;

/** SQL 字符串字面量（单引号转义按 SQL 标准双写，五方言通用） */
export function sqlString(v: string): string {
  return `'${v.split("'").join("''")}'`;
}

function defLiteral(c: PhysicalColumn): string | undefined {
  const d = c.default;
  if (!d) return undefined;
  if (d.kind === "string") return sqlString(String(d.value));
  if (d.kind === "boolean") return d.value === true || d.value === "true" ? "TRUE" : "FALSE";
  if (d.kind === "expression") return `(${String(d.value)})`;
  return String(d.value);
}

/** 表按 FK 依赖排（被引用表先建）；环里的表按名字排，环上的 FK 无法在 CREATE TABLE 内落地 */
function orderTables(
  tables: PhysicalTable[],
  fks: PhysicalForeignKey[]
): { order: PhysicalTable[]; unresolved: PhysicalForeignKey[] } {
  const existing = new Set(tables.map(tableKey));
  const usable = fks.filter((fk) => existing.has(fkKey(fk)) && existing.has(fkTargetKey(fk)));
  const deps = new Map<string, Set<string>>();
  for (const t of tables) deps.set(tableKey(t), new Set<string>());
  for (const fk of usable) {
    const self = fkKey(fk);
    const target = fkTargetKey(fk);
    if (self !== target) deps.get(self)!.add(target);
  }

  const order: PhysicalTable[] = [];
  const done = new Set<string>();
  const remaining = new Map(tables.map((t) => [tableKey(t), t]));
  for (;;) {
    const ready = [...remaining.keys()]
      .filter((k) => !done.has(k) && [...(deps.get(k) ?? [])].every((d) => done.has(d)))
      .sort(cmp);
    if (ready.length === 0) break;
    for (const k of ready) {
      order.push(remaining.get(k)!);
      done.add(k);
    }
  }

  // 环（N3-007 会产出这种模型）：剩下的按名字排，环上的 FK 记为「无法落地」
  const leftover = [...remaining.keys()].filter((k) => !done.has(k)).sort(cmp);
  for (const k of leftover) order.push(remaining.get(k)!);
  const cycleKeys = new Set(leftover);
  const unresolved = fks.filter((fk) => cycleKeys.has(fkKey(fk)) || cycleKeys.has(fkTargetKey(fk)));
  return { order, unresolved };
}

function constraintLine(profile: EmitProfile, t: PhysicalTable, fk: PhysicalForeignKey, deg: DegradedConstraint[]): string | undefined {
  const cols = fk.columns.map((c) => `"${c}"`).join(", ");
  const refCols = fk.refColumns.map((c) => `"${c}"`).join(", ");
  const target = profile.qualify(fk.refSchema, fk.refTable);
  if (profile.keeps.foreignKey) return `FOREIGN KEY (${cols}) REFERENCES ${target} (${refCols})`;
  deg.push({
    kind: "foreign_key", action: "logical_only", schema: t.schema, table: t.name,
    columns: [...fk.columns],
    detail: `外键 ${t.name}(${fk.columns.join(",")}) → ${fk.refTable}(${fk.refColumns.join(",")}) 不落地，转逻辑约束`,
  });
  return undefined;
}

/**
 * FK 两侧列类型不兼容的理由（DuckDB 在建表时即校验 FK 类型，不兼容就整条 DDL 报错）。
 * 兼容 = 列存在且 base 类型 + 参数一致；不兼容时外键降为逻辑约束（N3-006 已经报了这个模型缺陷）。
 */
function incompatibleReason(physical: PhysicalModel, fk: PhysicalForeignKey): string | undefined {
  if (fk.columns.length !== fk.refColumns.length)
    return `列数不等（${fk.columns.length} vs ${fk.refColumns.length}）`;
  const self = physical.tables.find((t) => t.schema === fk.schema && t.name === fk.table);
  const target = physical.tables.find((t) => t.schema === fk.refSchema && t.name === fk.refTable);
  if (!self || !target) return "外键目标表不在模型内";
  // 被引用列必须是目标表的主键或唯一约束（DuckDB 建表时即校验；否则整份 DDL 报 Binder Error）
  const refCols = [...fk.refColumns].sort();
  const covers = (cols: readonly string[]): boolean =>
    cols.length === refCols.length && [...cols].sort().every((c, i) => c === refCols[i]);
  const uniqueTarget =
    (target.primaryKey.length > 0 && covers(target.primaryKey)) ||
    target.columns.some((c) => c.unique && covers([c.name])) ||
    target.uniques.some((u) => covers(u));
  if (!uniqueTarget)
    return `被引用列不是主键或唯一约束（${fk.refTable}(${fk.refColumns.join(",")})）`;
  for (const [i, c] of fk.columns.entries()) {
    const ref = fk.refColumns[i];
    const a = self.columns.find((x) => x.name === c);
    const b = target.columns.find((x) => x.name === ref);
    if (!a || !b || ref === undefined) return `列不存在（${fk.table}.${c} / ${fk.refTable}.${ref}）`;
    if (a.enumValues || b.enumValues) return `枚举列不能做外键（${a.name} / ${b.name}）`;
    if (a.typeName !== b.typeName || (a.args ?? "") !== (b.args ?? ""))
      return `类型不兼容（${a.declaredType || a.typeName} vs ${b.declaredType || b.typeName}）`;
  }
  return undefined;
}

/**
 * 从物理 model 生成 DDL。
 *
 * `physical` 必须是 `lower()` 的产物（方言无关）；本函数只做方言装配与降级记账，不碰语义解析。
 */
export function emitFromModel(physical: PhysicalModel, profile: EmitProfile): DegradedDdl {
  const out: string[] = [];
  const degraded: DegradedConstraint[] = [];
  const p = profile.dialect;

  out.push(`-- govio-model · ${p} DDL（生成物，勿手改；真源 = DBML + metadata）`);

  for (const line of profile.preamble(physical.tables)) out.push(line);

  // 1) 枚举类型
  const enumTypes = new Map<string, string>(); // `${schema}.${name}` → 方言里的类型名
  for (const e of physical.enums) {
    const typeName = e.name;
    if (profile.keeps.enumType) {
      enumTypes.set(`${e.schema}.${e.name}`, profile.qualify(e.schema, e.name));
      out.push(`CREATE TYPE ${profile.qualify(e.schema, e.name)} AS ENUM (${e.values.map(sqlString).join(", ")});`);
    } else {
      enumTypes.set(`${e.schema}.${e.name}`, profile.enumColumnType);
      degraded.push({
        kind: "enum", action: "logical_only", schema: e.schema, table: "",
        columns: [e.name],
        detail: `枚举 ${e.name} 降 ${profile.enumColumnType}，取值清单（${e.values.join(",")}）转逻辑约束`,
      });
    }
  }

  // 2) duckdb 的 identity 改写：每列一个序列（序列名 = 表_列_seq）
  const sequences = new Map<string, string>(); // `${tableKey}.${column}` → nextval 表达式
  for (const t of physical.tables) {
    for (const c of t.columns) {
      if (!c.increment) continue;
      if (profile.identity === "sequence") {
        const seq = `${t.name}_${c.name}_seq`;
        out.push(`CREATE SEQUENCE ${profile.qualify(t.schema, seq)} START 1;`);
        sequences.set(`${tableKey(t)}.${c.name}`, profile.qualify(t.schema, seq));
        degraded.push({
          kind: "identity", action: "rewritten", schema: t.schema, table: t.name, columns: [c.name],
          detail: `${t.name}.${c.name} 的 increment 改写为 CREATE SEQUENCE + DEFAULT nextval()（目标方言无 identity）`,
        });
      } else {
        degraded.push({
          kind: "identity", action: "dropped", schema: t.schema, table: t.name, columns: [c.name],
          detail: `${t.name}.${c.name} 的 increment 不落地（目标方言无 identity/sequence），装载侧生成`,
        });
      }
    }
  }

  // 3) 表（FK 拓扑序）；环上的 FK 与类型不兼容的 FK 都不能落地（DuckDB 建表时即校验）
  const orderedPlan = profile.keeps.foreignKey
    ? orderTables(physical.tables, physical.foreignKeys)
    : { order: [...physical.tables].sort((a, b) => cmp(tableKey(a), tableKey(b))), unresolved: [] as PhysicalForeignKey[] };
  const ordered = orderedPlan.order;
  const skipFks = new Set(orderedPlan.unresolved.map(fkKey));

  for (const t of ordered) {
    const lines: string[] = [];
    const tableFks = physical.foreignKeys.filter((fk) => fk.schema === t.schema && fk.table === t.name);
    for (const c of t.columns) {
      const parts = [`"${c.name}"`];
      const enumKey = `${t.schema}.${c.typeName}`;
      parts.push(c.enumValues ? (enumTypes.get(enumKey) ?? profile.enumColumnType) : profile.columnType(c));
      const seq = sequences.get(`${tableKey(t)}.${c.name}`);
      const def = seq !== undefined ? nextvalExpr(seq) : defLiteral(c);
      if (def !== undefined) parts.push(`DEFAULT ${def}`);
      if (c.notNull) parts.push("NOT NULL");
      if (profile.comments === "inline" && c.comment) parts.push(`COMMENT ${sqlString(c.comment)}`);
      lines.push(parts.join(" "));
    }

    const constraints: string[] = [];
    if (t.primaryKey.length > 0) {
      const cols = t.primaryKey.map((c) => `"${c}"`).join(", ");
      if (profile.keeps.primaryKey) constraints.push(`PRIMARY KEY (${cols})`);
      else
        degraded.push({
          kind: "primary_key", action: "logical_only", schema: t.schema, table: t.name, columns: [...t.primaryKey],
          detail: `${t.name} 的主键（${t.primaryKey.join(",")}）不落地，转逻辑约束`,
        });
    }
    if (profile.keeps.unique) {
      for (const c of t.columns) if (c.unique) constraints.push(`UNIQUE ("${c.name}")`);
      for (const u of t.uniques) constraints.push(`UNIQUE (${u.map((c) => `"${c}"`).join(", ")})`);
    } else {
      for (const c of t.columns)
        if (c.unique)
          degraded.push({
            kind: "unique", action: "logical_only", schema: t.schema, table: t.name, columns: [c.name],
            detail: `${t.name}.${c.name} 的唯一约束不落地，转逻辑约束`,
          });
      for (const u of t.uniques)
        degraded.push({
          kind: "unique", action: "logical_only", schema: t.schema, table: t.name, columns: [...u],
          detail: `${t.name}(${u.join(",")}) 的唯一约束不落地，转逻辑约束`,
        });
    }
    for (const fk of tableFks) {
      if (skipFks.has(fkKey(fk))) continue;
      const mismatch = incompatibleReason(physical, fk);
      if (mismatch !== undefined) {
        degraded.push({
          kind: "foreign_key", action: "logical_only", schema: t.schema, table: t.name, columns: [...fk.columns],
          detail: `外键 ${t.name}(${fk.columns.join(",")}) → ${fk.refTable}(${fk.refColumns.join(",")}) 不落地，转逻辑约束：${mismatch}`,
        });
        continue;
      }
      const line = constraintLine(profile, t, fk, degraded);
      if (line) constraints.push(line);
    }
    // 表级约束叠在列定义之后（line 之间由 join 统一加分隔符）
    for (const c of constraints) lines.push(c);

    const body = lines.join(",\n  ");
    const suffix = profile.comments === "inline" && t.comment ? `\nCOMMENT ${sqlString(t.comment)}` : "";
    out.push(`CREATE TABLE ${profile.qualify(t.schema, t.name)} (\n  ${body}\n)${suffix};`);

    if (!profile.keeps.index) {
      for (const ix of t.indexes)
        degraded.push({
          kind: "index", action: "dropped", schema: t.schema, table: t.name, columns: [...ix.columns],
          detail: `${t.name}(${ix.columns.join(",")}) 的索引不落地（目标方言无 CREATE INDEX）`,
        });
    }
  }

  // 4) 索引（保留方言）
  if (profile.keeps.index) {
    for (const t of ordered) {
      for (const ix of t.indexes) {
        const name = ix.name ?? `ix_${t.name}_${ix.columns.join("_")}`;
        out.push(`CREATE INDEX ${profile.qualify(t.schema, name)} ON ${profile.qualify(t.schema, t.name)} (${ix.columns.map((c) => `"${c}"`).join(", ")});`);
      }
    }
  }

  // 5) 注释（separate 方言：COMMENT ON）
  if (profile.comments === "separate") {
    for (const t of ordered) {
      if (t.comment) out.push(`COMMENT ON TABLE ${profile.qualify(t.schema, t.name)} IS ${sqlString(t.comment)};`);
      for (const c of t.columns) {
        if (c.comment) out.push(`COMMENT ON COLUMN ${profile.qualify(t.schema, t.name)}."${c.name}" IS ${sqlString(c.comment)};`);
      }
    }
  }

  // 6) 环上的 FK：只能留说明（DuckDB 不支持建表后 ADD CONSTRAINT）
  if (profile.keeps.foreignKey) {
    const seen = new Set<string>();
    for (const fk of orderedPlan.unresolved) {
      const key = `${fkKey(fk)}→${fk.refSchema}.${fk.refTable}(${fk.columns.join(",")})`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(`-- 未落地外键：${fk.table}(${fk.columns.join(",")}) → ${fk.refTable}(${fk.refColumns.join(",")}) 位于循环引用（N3-007），建立顺序无解`);
      degraded.push({
        kind: "foreign_key", action: "dropped", schema: fk.schema, table: fk.table, columns: [...fk.columns],
        detail: `外键 ${fk.table}(${fk.columns.join(",")}) → ${fk.refTable}(${fk.refColumns.join(",")}) 位于循环引用，无法落地`,
      });
    }
  }

  degraded.sort((a, b) =>
    cmp(`${a.schema}.${a.table}`, `${b.schema}.${b.table}`)
    || cmp(a.kind, b.kind)
    || cmp(a.columns.join(","), b.columns.join(","))
    || cmp(a.detail, b.detail)
  );

  return { dialect: p, text: out.join("\n\n") + "\n", degraded };
}

/** `nextval('schema.seq')` 的字符串形式（序列已按方言限定，这里只做去掉双引号） */
export function nextvalExpr(qualified: string): string {
  return `nextval(${sqlString(qualified.split('"').join(""))})`;
}
