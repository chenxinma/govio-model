/**
 * duckdb emitter（emit-from-model，D25）。
 *
 * 实测依据（spec §7 duckdb 行）：PK（单列/复合）、FK、UNIQUE、NOT NULL、DEFAULT、
 * `CREATE TYPE … AS ENUM`、`CREATE SEQUENCE` + `DEFAULT nextval()`、`CREATE INDEX`、
 * `COMMENT ON`、VARCHAR(n)/DECIMAL/TIMESTAMP/BOOLEAN/UUID 全部可用；
 * **没有** `SERIAL` / `AUTO_INCREMENT` / `GENERATED … AS IDENTITY` → `increment` 一律改写为序列。
 *
 * 自检（A2/D34）：生成物在内存 DuckDB 里执行零报错（`scripts/verify-ddl.ts`）。
 */
import type { PhysicalColumn, PhysicalModel } from "../lowering/index.ts";
import { emitFromModel } from "./emit-degraded.ts";
import type { DegradedDdl, EmitProfile } from "./emit-degraded.ts";

/** DBML 基类型（已剔参数，F9）→ DuckDB 类型。未列的按原样大写透传（降级要可见，不静默丢） */
const TYPES: Record<string, string> = {
  bigint: "BIGINT",
  int: "INTEGER",
  integer: "INTEGER",
  smallint: "SMALLINT",
  tinyint: "TINYINT",
  varchar: "VARCHAR",
  char: "VARCHAR",
  character: "VARCHAR",
  nvarchar: "VARCHAR",
  text: "VARCHAR",
  decimal: "DECIMAL",
  numeric: "DECIMAL",
  float: "REAL",
  real: "REAL",
  double: "DOUBLE",
  boolean: "BOOLEAN",
  bool: "BOOLEAN",
  date: "DATE",
  timestamp: "TIMESTAMP",
  timestamptz: "TIMESTAMPTZ",
  datetime: "TIMESTAMP",
  time: "TIME",
  uuid: "UUID",
  json: "JSON",
  jsonb: "JSON",
  blob: "BLOB",
  bytea: "BLOB",
};

function duckdbType(c: PhysicalColumn): string {
  const base = TYPES[c.typeName];
  const withArgs = c.args !== undefined && (c.typeName === "varchar" || c.typeName === "char" || c.typeName === "nvarchar"
    || c.typeName === "decimal" || c.typeName === "numeric");
  if (base === undefined) return c.typeName.toUpperCase() + (c.args !== undefined ? `(${c.args})` : "");
  return withArgs ? `${base}(${c.args})` : base;
}

export const DUCKDB_PROFILE: EmitProfile = {
  dialect: "duckdb",
  columnType: duckdbType,
  // DBML 的默认 schema 是 public；DuckDB 的默认 schema 是 main → public 一律不限定（否则要预建 public）
  qualify: (schema, name) => (schema === "public" ? `"${name}"` : `"${schema}"."${name}"`),
  preamble: (tables) => {
    const schemas = [...new Set(tables.map((t) => t.schema))].filter((s) => s !== "public").sort();
    return schemas.map((s) => `CREATE SCHEMA IF NOT EXISTS "${s}";`);
  },
  keeps: { primaryKey: true, foreignKey: true, unique: true, index: true, enumType: true },
  comments: "separate",
  identity: "sequence",
  enumColumnType: "VARCHAR",
};

/** 从物理 model 生成 DuckDB DDL + 降级记录（increment 改写为序列留在 degraded 里） */
export function duckdbDdl(physical: PhysicalModel): DegradedDdl {
  return emitFromModel(physical, DUCKDB_PROFILE);
}
