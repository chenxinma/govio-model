/**
 * PH 组：物理与方言（清单 K 节，8 条全一期，M4）。
 *
 * 判据来源分三类：
 *   · **目标方言**（PH-001/002/007）：读 `model.yaml` 的 `targets`（工程清单，Tier-0 配置文件）。
 *     未声明 → **降 unknown**，不猜目标库（D28）——「没说是 trino」不等于「是 trino」。
 *   · **统计素材**（PH-003/004，`needs: [dsl, stats]`）：缺素材时引擎直接 skip 成 unknown，
 *     规则内部再判一次只是防「素材在但缺这张表的条目」。
 *   · **纯 DSL**（PH-005/006/008）：阈值来自 `checks.default.yaml` 的 params（D30），不写死在代码里。
 *
 * PH-001 与 PH-002 **消费 `src/ddl/` 的降级记录**（不是另写一套判断）：
 * trino 的「逻辑约束清单」与 duckdb 的「increment → SEQUENCE」都由 emitter 生成，
 * 规则读同一份数据，才不会出现「说明书说降级了、DDL 说没降级」的两套事实。
 */
import { ok, paramNumber, unknown, unknownSilent, violation, violations } from "../rule.ts";
import type { FieldCtx, ModelCtx, RuleDefinition, RuleResult, TableCtx } from "../rule.ts";
import { fieldAt, modelAt, tableAt } from "./anchors.ts";
import { allIndexColumnNames, metaStr } from "./model-index.ts";
import { isLargeType, lower } from "../../lowering/index.ts";
import { trinoLogicalConstraints } from "../../ddl/trino.ts";

/** 目标方言（未声明 → undefined，调用方一律降 unknown，不猜） */
function targetsOf(ctx: { manifest: { targets?: string[] } }): string[] | undefined {
  const t = ctx.manifest.targets;
  return t !== undefined && t.length > 0 ? t : undefined;
}

/** 统计素材里某张表的条目（缺条目 = 该表无素材，降 unknown） */
function statsOf(ctx: TableCtx): { rows?: number; query_columns?: string[] } | undefined {
  return ctx.materials?.stats?.tables?.find((s) => s.table === ctx.table.name);
}

// ---- PH-001 目标方言不支持的构造（info；trino 降级为逻辑约束）----
const PH001: RuleDefinition = {
  code: "PH-001",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const targets = targetsOf(ctx);
    if (targets === undefined)
      return unknown(
        "未声明目标方言（model.yaml 的 targets），无法检查 Trino 等方言的兼容性。" +
        "请补上目标方言，例如 targets: [postgres, duckdb]",
        modelAt(ctx)
      );
    if (!targets.includes("trino")) return ok();

    const records = trinoLogicalConstraints(lower(ctx.model));
    if (records.length === 0) return ok();

    const results: RuleResult[] = [];
    // 枚举是 schema 级构件 → 一条模型级 finding；其余按表分组，避免一表刷十几条
    const enums = records.filter((r) => r.kind === "enum");
    for (const e of enums)
      results.push(violation(
        `目标方言含 Trino：枚举 ${e.columns[0]} 没有原生类型，会被降级为 VARCHAR，取值清单转入说明书的「Trino 逻辑约束」`,
        modelAt(ctx)
      ));
    const byTable = new Map<string, typeof records>();
    for (const r of records) {
      if (r.kind === "enum" || r.table === "") continue;
      const key = `${r.schema}.${r.table}`;
      const list = byTable.get(key) ?? [];
      list.push(r);
      byTable.set(key, list);
    }
    for (const key of [...byTable.keys()].sort()) {
      const list = byTable.get(key)!;
      const parts = list
        .map((r) => `${r.kind}(${r.columns.join(",")})`)
        .sort();
      const table = list[0]!.table;
      results.push(violation(
        `目标方言含 Trino：表 ${table} 的 ${parts.join("、")} 不会真正落库，会降级为逻辑约束（DDL 不强制，详见说明书「Trino 逻辑约束」）`,
        tableAt(ctx, table)
      ));
    }
    return violations(results);
  },
};

// ---- PH-002 DuckDB 无 identity（info；increment → SEQUENCE + nextval）----
const PH002: RuleDefinition = {
  code: "PH-002",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const targets = targetsOf(ctx);
    if (targets === undefined) return unknownSilent(); // PH-001 已统一报「未声明目标方言」
    if (!targets.includes("duckdb")) return ok();
    if (ctx.field.increment !== true) return ok();
    return violation(
      `DuckDB 不支持自增列：${ctx.table.name}.${ctx.field.name} 的 increment 会被导出为 ` +
      `CREATE SEQUENCE + DEFAULT nextval()（序列名 ${ctx.table.name}_${ctx.field.name}_seq）`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- PH-003 缺索引（info；需查询模式素材，无则 unknown）----
const PH003: RuleDefinition = {
  code: "PH-003",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (!ctx.materials?.stats?.tables?.length) return unknownSilent(); // 引擎已按 needs 降 unknown
    const stats = statsOf(ctx);
    if (!stats) return unknownSilent();
    const queryColumns = (stats.query_columns ?? []).filter((c) => c.length > 0);
    if (queryColumns.length === 0) return ok();
    const indexed = new Set(allIndexColumnNames(ctx.table));
    const missing = queryColumns.filter((c) => !indexed.has(c)).sort();
    if (missing.length === 0) return ok();
    return violation(
      `${ctx.table.name} 的高频查询/连接列 ${missing.join(", ")} 没有索引（已声明的键/索引：` +
      `${[...indexed].sort().join(", ") || "无"}）。大表上会退化为全表扫描，请在 indexes 里补索引`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- PH-004 大表无分区/分布声明（warn；需行数量级素材，无则 unknown）----
const PH004: RuleDefinition = {
  code: "PH-004",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (!ctx.materials?.stats?.tables?.length) return unknownSilent();
    const stats = statsOf(ctx);
    if (!stats || typeof stats.rows !== "number") return unknownSilent();
    const threshold = paramNumber(ctx, "large_table_rows", 100000000);
    if (stats.rows < threshold) return ok();
    if (metaStr(ctx.table.metadata, "partition_by") !== undefined) return ok();
    return violation(
      `${ctx.table.name} 的行数约 ${stats.rows}（阈值 ${threshold}），却没有 partition_by 声明。` +
      `大表不分区/不分桶，加载与查询都会全表扫描；请补分区/分布键，如 [partition_by: "dt"]`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- PH-005 超宽表（info；列数阈值来自 params）----
const PH005: RuleDefinition = {
  code: "PH-005",
  scope: "table",
  run: (ctx: TableCtx) => {
    const threshold = paramNumber(ctx, "wide_table_columns", 200);
    const count = (ctx.table.fields ?? []).length;
    if (count <= threshold) return ok();
    return violation(
      `${ctx.table.name} 有 ${count} 列，超过阈值 ${threshold}。列太多会拖慢扫描与变更，建议把低频列拆到扩展表`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- PH-006 大字段进键或索引（warn）----
const PH006: RuleDefinition = {
  code: "PH-006",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const longChars = paramNumber(ctx, "long_text_chars", 255);
    if (!isLargeType({ typeName: ctx.typeName, ...(ctx.typeArgs ? { args: ctx.typeArgs } : {}) }, longChars)) return ok();
    const indexed = new Set(allIndexColumnNames(ctx.table));
    if (!indexed.has(ctx.field.name)) return ok();
    return violation(
      `${ctx.table.name}.${ctx.field.name} 是大字段类型（${ctx.field.type?.type_name ?? ctx.typeName}）却参与了主键/索引。` +
      `请把它从索引里移除，或改用前缀索引/哈希列`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- PH-007 缺字符集/排序规则（info；目标含 MySQL/Oracle 时）----
const PH007: RuleDefinition = {
  code: "PH-007",
  scope: "table",
  run: (ctx: TableCtx) => {
    const targets = targetsOf(ctx);
    if (targets === undefined) return unknownSilent(); // PH-001 已统一报「未声明目标方言」
    if (!targets.includes("mysql") && !targets.includes("oracle")) return ok();
    if (metaStr(ctx.table.metadata, "charset") !== undefined || metaStr(ctx.table.metadata, "collation") !== undefined)
      return ok();
    return violation(
      `目标方言含 ${targets.filter((t) => t === "mysql" || t === "oracle").join("/")}，` +
      `${ctx.table.name} 没有声明 charset/collation。跨库迁移时字符集会跟随目标库默认值，中文列可能乱序；` +
      `请补 [charset: "utf8mb4"] 等声明`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- PH-008 时间列无时区语义（warn）----
const PH008: RuleDefinition = {
  code: "PH-008",
  scope: "field",
  run: (ctx: FieldCtx) => {
    if (ctx.typeName !== "timestamp" && ctx.typeName !== "datetime") return ok();
    if (ctx.fstr("timezone") !== undefined) return ok();
    return violation(
      `${ctx.table.name}.${ctx.field.name} 是 ${ctx.typeName} 但没写 timezone。请补 [timezone: "UTC"] 等说明；` +
      `否则跨时区读写会把时间挪错`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

export const PH_RULES: readonly RuleDefinition[] = [
  PH001, PH002, PH003, PH004, PH005, PH006, PH007, PH008,
];
