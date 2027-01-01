/**
 * 类型归一 pass（R1）。
 *
 * 缺陷（M0 A6-6 已钉 + M1 探针已定位根因）：`importer.import(sql)` 产出的 DBML 里类型是
 * **大写**（`VARCHAR(32)` / `NUMERIC(18,2)` / `BIGSERIAL`），而 DBML 导出器把不认识的
 * 类型名当**标识符**处理 → 再导出 postgres 时变成 `"VARCHAR(32)"`（带引号），落库即错。
 *
 * 根因就是大小写：同名类型小写导出正常（`varchar(32)` 不加引号）。
 * 因此归一 = **在模型层把 `type_name` 折成小写**，而不是对 DDL/DBML 文本做正则手术
 * （文本层改写会误伤字符串字面量与 note，且无法产出 RV-004 要的前后值记录）。
 *
 * 实测效果：归一后 `/"\w+\(\d/` 不再命中，引号缺陷完全消失。
 *
 * **枚举保护**：DBML 的 `Enum` 是自定义类型，引用处大小写敏感；若字段类型名命中模型里
 * 声明过的 Enum（不区分大小写），保留原样不改，否则会把引用改断。
 */
import { createSourcePathContext, normalizeSourcePath, sourcePathFromToken } from "./parse.ts";
import type { DbmlFilepath, ModelJson, SourcePathContext } from "./parse.ts";
import type { TypeRewrite } from "./types.ts";

/** database 对象里我们用到的字段（@dbml/core 未导出类型，故就地声明最小形状） */
interface DbField {
  name?: string;
  type?: { schemaName?: unknown; type_name?: unknown; args?: unknown };
  token?: { start?: { line?: number; column?: number }; filepath?: DbmlFilepath };
}
interface DbTable {
  name?: string;
  fields?: DbField[];
}
interface DbSchema {
  tables?: DbTable[];
}
interface DbDatabase {
  schemas?: DbSchema[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** 收集模型里声明过的 Enum 名（小写集合，用于大小写不敏感命中） */
export function collectEnumNames(json: ModelJson | undefined): Set<string> {
  const out = new Set<string>();
  for (const schema of json?.schemas ?? []) {
    for (const e of schema.enums ?? []) {
      if (typeof e?.name === "string" && e.name) out.add(e.name.toLowerCase());
    }
  }
  return out;
}

export interface NormalizeOptions {
  /** 字段无 token 时使用的兜底路径；与源 token 同一键空间 */
  fallbackPath?: string;
  /** 显式入口路径上下文；缺省从 fallbackPath 建立 */
  pathContext?: SourcePathContext;
  /** 额外视为「不可改写」的类型名（小写），如企业自定义域类型 */
  preserve?: Iterable<string>;
}

export interface NormalizeResult {
  /** 逐条改写记录（前后值 + 定位）—— RV-004 与说明书附录直接消费 */
  rewrites: TypeRewrite[];
  /** 因命中 Enum / preserve 而跳过的类型名（去重、已排序，确定性纪律） */
  preserved: string[];
}

/**
 * 原地把模型里的类型名折成小写。
 *
 * 会**修改传入的 database 对象**（@dbml/core 的模型是可变类实例，无不可变 API），
 * 所以调用顺序固定为：parse → normalizeTypes → export DDL。归一必须发生在任何导出之前。
 */
export function normalizeTypes(
  database: unknown,
  json?: ModelJson,
  opts: NormalizeOptions = {}
): NormalizeResult {
  const rewrites: TypeRewrite[] = [];
  const preserved = new Set<string>();
  const enums = collectEnumNames(json);
  const extraPreserve = new Set([...(opts.preserve ?? [])].map((s) => s.toLowerCase()));
  const fallbackPath = normalizeSourcePath(opts.fallbackPath ?? "<unknown>");
  const context = opts.pathContext ?? createSourcePathContext(fallbackPath);

  if (!isRecord(database)) return { rewrites, preserved: [] };
  const db = database as DbDatabase;

  for (const schema of db.schemas ?? []) {
    for (const table of schema?.tables ?? []) {
      const tableName = typeof table?.name === "string" ? table.name : "<unknown>";
      for (const field of table?.fields ?? []) {
        const ty = field?.type;
        if (!isRecord(ty)) continue;
        const before = ty.type_name;
        if (typeof before !== "string" || !before) continue;

        const lower = before.toLowerCase();

        // 枚举/自定义域类型：改了会断引用，保留原样
        if (enums.has(lower) || extraPreserve.has(lower)) {
          if (before !== lower) preserved.add(before);
          continue;
        }
        if (before === lower) continue; // 已规范，不产生记录

        ty.type_name = lower;
        const fieldName = typeof field?.name === "string" ? field.name : "<unknown>";
        const start = field?.token?.start;
        rewrites.push({
          path: sourcePathFromToken(field?.token?.filepath, fallbackPath, context),
          table: tableName,
          field: fieldName,
          before,
          after: lower,
          ...(typeof start?.line === "number" ? { line: start.line } : {}),
          ...(typeof start?.column === "number" ? { column: start.column } : {}),
        });
      }
    }
  }

  // 确定性：记录顺序按 path → table → field → before 排，不依赖遍历序
  rewrites.sort((a, b) =>
    a.path !== b.path ? (a.path < b.path ? -1 : 1)
      : a.table !== b.table ? (a.table < b.table ? -1 : 1)
        : a.field !== b.field ? (a.field < b.field ? -1 : 1)
          : a.before < b.before ? -1 : a.before > b.before ? 1 : 0
  );

  return { rewrites, preserved: [...preserved].sort() };
}
