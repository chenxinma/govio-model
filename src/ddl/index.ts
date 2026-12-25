/**
 * 统一 DDL 门面：`emitDdl(model, dialect)`（M4，spec §7 方言矩阵 / A2）。
 *
 * 两条路（D25）：
 *   · **postgres / mysql / oracle** → `@dbml/core` 原生导出，**不重写**（上游维护方言细节最省最稳）；
 *   · **duckdb / trino** → 从物理 model emit（`lower()` → 降级 emitter 骨架），不改写 postgres 文本。
 *
 * **F4 修正（M4 必须做）**：DBML 导出只认原生 `note`，自定义 metadata（如 `definition`）
 * 完全不进 DDL → 说明书里有定义、库里无注释，治理信息在物理层丢失（§11.2 F4，A6-2 已钉）。
 * 所以原生路径在导出**前**把 `commentOf(note, metadata)` 写回 `note`，导出后**复位**
 * （复位是必须的：同一 database 对象还要导 json/其它方言，不能让一次导出污染后续导出）。
 */
import { ModelExporter } from "@dbml/core";
import type { ParsedModel } from "../dsl/parse.ts";
import {
  DEFAULT_COMMENT_KEYS, commentOf, lower,
} from "../lowering/index.ts";
import type { LowerOptions, PhysicalModel } from "../lowering/index.ts";
import { NATIVE_DIALECTS } from "./dialects.ts";
import type { Dialect } from "./dialects.ts";
import { duckdbDdl } from "./duckdb.ts";
import { trinoDdl } from "./trino.ts";
import type { DegradedConstraint } from "./emit-degraded.ts";

export interface DdlResult {
  dialect: Dialect;
  /** DDL 文本（末尾单个换行；双跑字节一致 —— A1） */
  text: string;
  /** emit-from-model 的中间产物（native 方言为 undefined） */
  physical?: PhysicalModel;
  /** 被降级/改写/丢弃的构造（native 方言恒为空：交给上游导出器） */
  degraded: DegradedConstraint[];
}

export interface EmitOptions extends LowerOptions {}

// @dbml/core 未导出这些类的类型，就地声明我们要动的部分（只碰 note 与 metadata）
interface DbMetaEntry {
  value?: unknown;
  type?: string;
}
interface DbFieldLike {
  note?: string | null;
  metadata?: Record<string, DbMetaEntry>;
}
interface DbTableLike {
  note?: string | null;
  metadata?: Record<string, DbMetaEntry>;
  fields?: DbFieldLike[];
}
interface DbLike {
  schemas?: { tables?: DbTableLike[] }[];
}

/** F4：把 definition（及企业选定键）写回原生 `note`；返回复位函数 */
function applyNotes(database: unknown, keys: readonly string[]): () => void {
  const db = database as DbLike;
  const restore: { target: DbFieldLike | DbTableLike; note: string | null | undefined }[] = [];
  for (const schema of db.schemas ?? []) {
    for (const table of schema?.tables ?? []) {
      restore.push({ target: table, note: table.note });
      const mapped = commentOf(table.note, table.metadata, keys);
      if (mapped !== undefined) table.note = mapped;
      for (const field of table.fields ?? []) {
        restore.push({ target: field, note: field.note });
        const fieldComment = commentOf(field.note, field.metadata, keys);
        if (fieldComment !== undefined) field.note = fieldComment;
      }
    }
  }
  return () => {
    for (const r of restore) r.target.note = r.note ?? null;
  };
}

/** 生成指定方言的 DDL。native 方言需要 `parsed.database`；emit 方言只需 `parsed.json` */
export function emitDdl(parsed: ParsedModel, dialect: Dialect, opts: EmitOptions = {}): DdlResult {
  if ((NATIVE_DIALECTS as readonly string[]).includes(dialect)) {
    if (!parsed.database) throw new Error(`生成 ${dialect} DDL 需要 database 对象（DSL 解析必须成功）`);
    const keys = opts.commentKeys ?? DEFAULT_COMMENT_KEYS;
    const reset = applyNotes(parsed.database, keys);
    try {
      const text = ModelExporter.export(parsed.database, dialect as never) as unknown;
      return { dialect, text: typeof text === "string" ? text : String(text), degraded: [] };
    } finally {
      reset();
    }
  }

  if (!parsed.json) throw new Error(`生成 ${dialect} DDL 需要 model JSON（emit-from-model，D25）`);
  const physical = lower(parsed.json, opts);
  const out = dialect === "duckdb" ? duckdbDdl(physical) : trinoDdl(physical);
  return { dialect, text: out.text, physical, degraded: out.degraded };
}

/** 五方言一次出全（固定顺序，供说明书第 12 节与 verify 双跑用） */
export function emitAllDdl(parsed: ParsedModel, opts: EmitOptions = {}): DdlResult[] {
  return (["postgres", "mysql", "oracle", "duckdb", "trino"] as const).map((d) => emitDdl(parsed, d, opts));
}
