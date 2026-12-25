/**
 * trino emitter（emit-from-model 降级骨架，D25/D32）。
 *
 * Trino 484 的约束现实（spec §7 trino 行）：**无 PK / FK / UNIQUE / CHECK / INDEX / ENUM / SEQUENCE**。
 * 所以模型里的这些构件**不丢**，改为**「逻辑约束」清单**（`trinoLogicalConstraints()`），
 * 供说明书第 12 节与 PH-001 消费；DDL 侧只留列（类型 / NOT NULL / DEFAULT / COMMENT）与表 COMMENT。
 *
 * **一期不出 `WITH (...)`（D32）**：连接器属性、分区/分桶表达留二期。
 * 目标连接器（iceberg / hive / memory）owner 尚未裁决 → `DEFAULT_TRINO_CONNECTOR` 取保守值，
 * 且**不影响一期的 DDL 文本**（只在逻辑约束清单里标注）。
 *
 * 生成器不用 `node-sql-parser`（R6：实测它的 trino 生成器会原样输出 PK/REFERENCES/ENUM/INDEX/nextval）。
 */
import type { PhysicalColumn, PhysicalModel } from "../lowering/index.ts";
import { emitFromModel } from "./emit-degraded.ts";
import type { DegradedConstraint, DegradedDdl, EmitProfile } from "./emit-degraded.ts";
import { DEFAULT_TRINO_CONNECTOR } from "./dialects.ts";

/** DBML 基类型 → Trino 类型。没有的类型（enum / 自定义域）由 profile 的 enumColumnType 兜底 */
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
  "double precision": "DOUBLE",
  double: "DOUBLE",
  boolean: "BOOLEAN",
  bool: "BOOLEAN",
  date: "DATE",
  timestamp: "TIMESTAMP",
  datetime: "TIMESTAMP",
  timestamptz: "TIMESTAMP WITH TIME ZONE",
  time: "TIME",
  uuid: "UUID",
  json: "JSON",
  blob: "VARBINARY",
  bytea: "VARBINARY",
};

function trinoType(c: PhysicalColumn): string {
  const base = TYPES[c.typeName];
  const withArgs = c.args !== undefined && (c.typeName === "varchar" || c.typeName === "char"
    || c.typeName === "nvarchar" || c.typeName === "decimal" || c.typeName === "numeric");
  if (base === undefined) return "VARCHAR"; // 未知/自定义域（含 Enum）→ 降 VARCHAR（逻辑约束清单里记）
  return withArgs ? `${base}(${c.args})` : base;
}

export const TRINO_PROFILE: EmitProfile = {
  dialect: "trino",
  columnType: trinoType,
  qualify: (schema, name) => `"${schema}"."${name}"`,
  preamble: () => [],
  keeps: { primaryKey: false, foreignKey: false, unique: false, index: false, enumType: false },
  comments: "inline",
  identity: "drop",
  enumColumnType: "VARCHAR",
};

/** 从物理 model 生成 Trino DDL（无 PK/FK/UNIQUE/INDEX/ENUM/nextval/WITH）+ 逻辑约束记录 */
export function trinoDdl(physical: PhysicalModel): DegradedDdl {
  return emitFromModel(physical, TRINO_PROFILE);
}

/** trino 的逻辑约束清单（PK/FK/UNIQUE/ENUM/identity 不丢，只是落地为文档约束） */
export function trinoLogicalConstraints(physical: PhysicalModel): DegradedConstraint[] {
  return trinoDdl(physical).degraded;
}

/** 逻辑约束清单的确定性文本形态（说明书第 12 节 / golden 产物；不含时间戳） */
export function renderTrinoLogicalConstraints(
  records: readonly DegradedConstraint[],
  connector: string = DEFAULT_TRINO_CONNECTOR
): string {
  const lines = [
    `# Trino 逻辑约束（不强制落地；目标连接器：${connector}，未裁决仅标注）`,
    "# 一级主体：PK / FK / UNIQUE / ENUM / identity。一期不出 WITH (...)，连接器属性与分区表达留二期（D32）。",
  ];
  const sorted = [...records].sort((a, b) =>
    `${a.schema}.${a.table}` < `${b.schema}.${b.table}` ? -1
      : `${a.schema}.${a.table}` > `${b.schema}.${b.table}` ? 1
        : a.kind < b.kind ? -1 : a.kind > b.kind ? 1
          : a.columns.join(",") < b.columns.join(",") ? -1 : a.columns.join(",") > b.columns.join(",") ? 1
            : a.detail < b.detail ? -1 : a.detail > b.detail ? 1 : 0
  );
  for (const r of sorted) lines.push(`- [${r.kind}] ${r.schema}.${r.table}(${r.columns.join(",")}) — ${r.detail}`);
  return lines.join("\n") + "\n";
}
