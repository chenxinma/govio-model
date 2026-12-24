/**
 * DSL 解析入口：多文件工程 → database 对象 + model JSON + 语法 findings。
 *
 * 契约事实（M0 实测 @dbml/core 13.1.1，A6-1/A6-5 已钉）：
 *   - **F3（架构级）**：`parse(string)` 的 `token.filepath` 一律是 `/main.dbml`，
 *     只有 `setDbmlSource(path, text)` + `parseDbmlProject(path)` 才给真实路径。
 *     findings 的 `path:line:code:message`（A7）与画布双向定位（A5）都依赖真实路径，
 *     **所以本模块是唯一合法的解析入口，其它地方不得直接调 `Parser.parse`**。
 *   - **`ModelExporter.export(db,'json')` 不带 `{isNormalized:false}` 会因循环引用抛错**
 *     （M1 探针实测）。本模块固定带上该选项。
 *   - `filepath` 形状为 `{ root:'/', segments:['models','crm','source.dbml'] }`。
 */
import { readFileSync } from "node:fs";
import * as nodePath from "node:path";
import { ModelExporter, Parser } from "@dbml/core";
import type { Database } from "@dbml/core";
import { errorToFindings } from "./diags.ts";
import type { DslSource, Finding } from "./types.ts";
import { compareFindings } from "./types.ts";

/** DBML 的 token 文件路径形状 */
export interface DbmlFilepath {
  root?: string;
  segments?: string[];
}

/** 把 DBML 的 `{root,segments}` 还原成工程相对路径（去掉挂载时加的 `/` 前缀） */
export function toRelativePath(filepath: DbmlFilepath | undefined, fallback = "<unknown>"): string {
  const segs = filepath?.segments;
  if (!Array.isArray(segs) || segs.length === 0) return fallback;
  return segs.join("/");
}

/** model JSON 里我们实际消费的最小形状（不重复声明 DBML 的完整结构） */
export interface FieldJson {
  name: string;
  type?: { schemaName?: string | null; type_name?: string; args?: string | null };
  pk?: boolean;
  unique?: boolean;
  not_null?: boolean;
  note?: string | null;
  dbdefault?: unknown;
  increment?: boolean;
  metadata?: Record<string, MetadataEntry>;
  token?: TokenJson;
}

export interface MetadataEntry {
  value: string | number | boolean;
  /** 实测只有这三种（A6-7）：数组字面量与裸标识符会报 DSL-3076，根本进不来 */
  type: "string" | "number" | "bool";
  token?: TokenJson;
}

export interface TokenJson {
  start?: { offset?: number; line?: number; column?: number };
  end?: { offset?: number; line?: number; column?: number };
  filepath?: DbmlFilepath;
}

export interface TableJson {
  name: string;
  alias?: string | null;
  note?: string | null;
  metadata?: Record<string, MetadataEntry>;
  fields?: FieldJson[];
  indexes?: unknown[];
  token?: TokenJson;
}

export interface RefJson {
  note?: string | null;
  metadata?: Record<string, MetadataEntry>;
  endpoints?: { schemaName?: string | null; tableName?: string; fieldNames?: string[]; relation?: string }[];
}

export interface SchemaJson {
  name?: string | null;
  note?: string | null;
  tables?: TableJson[];
  enums?: { name: string; values?: { name: string }[] }[];
  refs?: RefJson[];
  tableGroups?: unknown[];
}

export interface ModelJson {
  schemas?: SchemaJson[];
  notes?: unknown;
  records?: unknown;
}

export interface ParsedModel {
  /** 解析是否成功（失败时 database/json 为 undefined，findings 非空） */
  ok: boolean;
  /**
   * @dbml/core 的 Database 对象（真类型，不是 unknown）。
   * **它是可变的**：归一 pass（normalize-types.ts）会原地改 `field.type.type_name`，
   * 位置索引（positions.ts）也从它抽 token —— JSON 导出里没有表/字段级 token（F7）。
   */
  database?: Database;
  json?: ModelJson;
  /** 语法级 findings（已按 severity→code→path→line→column 排序） */
  findings: Finding[];
  /** 入口文件的工程相对路径 */
  entry: string;
  /** 参与解析的全部源文件（工程相对路径，已排序 —— 确定性纪律） */
  sources: string[];
}

/** 挂载用的虚拟绝对路径：工程相对路径 → `/` + 相对路径 */
const mountPath = (rel: string): string => "/" + rel.replace(/^\/+/, "").split("\\").join("/");

/**
 * 解析一个 DSL 工程（可多文件，靠 `use * from './x.dbml'` 串联）。
 *
 * 失败**不抛**：返回 `{ok:false, findings}`，让调用方（编辑器、CI、Agent 回喂循环）
 * 都能拿到可定位的诊断。这是 D28 降级纪律在解析层的体现。
 */
export function parseModel(sources: DslSource[], entry: string): ParsedModel {
  const sorted = [...sources].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const paths = sorted.map((s) => s.path);
  const entryPath = mountPath(entry);

  const parser = new Parser();
  for (const s of sorted) parser.setDbmlSource(mountPath(s.path), s.text);

  let database: Database;
  try {
    database = parser.parseDbmlProject(entryPath) as Database;
  } catch (err) {
    return { ok: false, findings: errorToFindings(err, entry).sort(compareFindings), entry, sources: paths };
  }

  let json: ModelJson;
  try {
    // 必须带 isNormalized:false —— 否则循环引用抛错（M1 探针实测）
    json = JSON.parse(ModelExporter.export(database, "json", { isNormalized: false })) as ModelJson;
  } catch (err) {
    return {
      ok: false,
      findings: errorToFindings(err, entry).sort(compareFindings),
      entry,
      sources: paths,
    };
  }

  return { ok: true, database, json, findings: [], entry, sources: paths };
}

/** 便捷：单文件解析（测试与 CLI 用） */
export function parseSingle(path: string, text: string): ParsedModel {
  return parseModel([{ path, text }], path);
}

/** `use * from '<path>'` 的抓取（实测 A6-5：相对路径可用，绕对路径不可用） */
const USE_RE = /^\s*use\s+\*\s+from\s+['"]([^'"]+)['"]/gm;

/** 把 `use` 里的引用解析为工程相对路径：支持 `./x.dbml` / `./x` / `x.dbml` / `./sub/x.dbml` */
export function resolveUse(fromFile: string, spec: string): string {
  const dir = nodePath.posix.dirname(fromFile);
  const joined = nodePath.posix.normalize(nodePath.posix.join(dir, spec));
  return joined.endsWith(".dbml") ? joined : `${joined}.dbml`;
}

/**
 * 从磁盘递归收集一个 DSL 工程的全部源文件（跟 `use * from` 依赖）。
 * 返回的 path 均为**工程相对路径**（反斜杠已归一），并按路径排序 —— 确定性纪律。
 * 缺文件不报错，交给 parseDbmlProject 出 diags（A6-5 已证：缺依赖会报而非静默忽略）。
 *
 * `overrides`：编辑器 draft 覆盖表（工程相对路径 → 未保存文本）。
 * 命中覆盖的文件**不读磁盘**——画布实时预览的是 buffer，不是主档（draft 模型）。
 */
export function collectSources(entry: string, overrides?: Readonly<Record<string, string>>): DslSource[] {
  const norm = (p: string): string => p.split("\\").join("/");
  const entryRel = norm(entry);
  const out = new Map<string, string>();
  const queue: string[] = [entryRel];

  while (queue.length > 0) {
    const rel = queue.shift() as string;
    if (out.has(rel)) continue;
    const override = overrides ? overrides[norm(rel)] : undefined;
    let text: string;
    if (override !== undefined) {
      text = override;
    } else {
      try {
        text = readFileSync(rel, "utf8");
      } catch {
        out.set(rel, ""); // 让 DBML 报「找不到依赖」而不是在这里抛（D28 降级纪律）
        continue;
      }
    }
    out.set(rel, text);
    for (const m of text.matchAll(USE_RE)) {
      const spec = m[1];
      if (!spec) continue; // noUncheckedIndexedAccess：捕获组可能为 undefined
      const dep = resolveUse(rel, spec);
      if (!out.has(dep)) queue.push(dep);
    }
  }

  return [...out.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([p, t]) => ({ path: p, text: t }));
}

/** 便捷：从磁盘读一个工程（递归跟 `use * from`） */
export async function parseFromDisk(entry: string): Promise<ParsedModel> {
  const sources = collectSources(entry);
  const entryRel = entry.split("\\").join("/");
  return parseModel(sources, entryRel);
}
