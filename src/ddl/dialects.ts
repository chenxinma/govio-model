/**
 * 五方言的枚举与「保留 / 降级 / 丢弃」三分类（spec §7 方言矩阵，D25/D32）。
 *
 * 为什么单独一个文件：方言清单被三处共用 —— `ddl/` 的 emitter、`model.yaml` 的 `targets`
 * 校验（PH-001/002/007 靠它判目标方言）、以及 verify:ddl 的多方言双跑。三处各写一份清单
 * 就会漂移（A2 的黑名单断言失守）。
 */
export type Dialect = "postgres" | "mysql" | "oracle" | "duckdb" | "trino";

/** 固定顺序（导出/文档/CI 遍历都用它，确定性纪律） */
export const DIALECTS: readonly Dialect[] = ["postgres", "mysql", "oracle", "duckdb", "trino"];

/** DBML 原生导出覆盖的方言（D25：只有这三个走 @dbml/core） */
export const NATIVE_DIALECTS: readonly Dialect[] = ["postgres", "mysql", "oracle"];

export function isDialect(v: unknown): v is Dialect {
  return typeof v === "string" && (DIALECTS as readonly string[]).includes(v);
}

/**
 * trino 一期的目标连接器（**owner 尚未裁决**，D32 / spec §12.1）。
 *
 * 一期不产出 `WITH (...)`（连接器属性、分区/分桶表达留二期），所以这个值**不改变 DDL 文本**，
 * 只作为「逻辑约束清单」里的目标连接器标注与二期预留。待 owner 从 iceberg / hive / memory 中定值后
 * 改这里一行即可（不改 emitter 结构）。
 */
export const DEFAULT_TRINO_CONNECTOR = "memory" as const;

