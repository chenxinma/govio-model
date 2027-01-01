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
import { resolve } from "node:path";
import { ModelExporter, Parser } from "@dbml/core";
import { resolveUse, useImportPaths } from "./imports.ts";
import type { Database } from "@dbml/core";
import { errorToFindings } from "./diags.ts";
import type { DslSource, Finding } from "./types.ts";
import { compareFindings } from "./types.ts";

/** DBML 的 token 文件路径形状 */
export interface DbmlFilepath {
  root?: string;
  segments?: string[];
}

/** 源文件路径的纯文本形态；不访问文件系统，Windows 盘符和 POSIX 根均可识别。 */
export function normalizeSourcePath(path: string): string {
  const raw = path.replace(/\\/g, "/");
  const drive = /^[A-Za-z]:/.exec(raw)?.[0] ?? "";
  const absolute = drive !== "" || raw.startsWith("/");
  const stack: string[] = [];
  for (const part of (drive ? raw.slice(drive.length) : raw).split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") stack.pop();
      else if (!absolute) stack.push("..");
    } else stack.push(part);
  }
  const joined = stack.join("/");
  if (drive) return `${drive}/${joined}`;
  if (raw.startsWith("//")) return `//${joined}`;
  return `${absolute ? "/" : ""}${joined}`;
}

export function isAbsoluteSourcePath(path: string): boolean {
  const normalized = normalizeSourcePath(path);
  return normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized);
}

export interface SourcePathContext {
  /** 调用方选定的入口键；与 sources 同为绝对路径或同为相对路径。 */
  entryPath: string;
  absolute: boolean;
}

export function createSourcePathContext(entryPath: string): SourcePathContext {
  const normalized = normalizeSourcePath(entryPath);
  return { entryPath: normalized, absolute: isAbsoluteSourcePath(normalized) };
}

/**
 * 还原 DBML token 的源路径。root `/` 既可能是相对挂载，也可能是真实 POSIX 根，
 * 不能只凭 token 猜测：必须用入口上下文判定，Windows 盘符始终保留。
 */
export function sourcePathFromToken(
  filepath: DbmlFilepath | undefined,
  fallback: string,
  context: SourcePathContext
): string {
  const segs = filepath?.segments;
  if (!Array.isArray(segs) || segs.length === 0) return fallback;
  const joined = segs.join("/");
  const root = typeof filepath?.root === "string" ? normalizeSourcePath(filepath.root) : "";
  if (/^[A-Za-z]:/.test(root)) return `${root.endsWith("/") ? root : `${root}/`}${joined}`;
  const entryDrive = /^[A-Za-z]:/.exec(context.entryPath)?.[0] ?? "";
  if (entryDrive && segs[0] === entryDrive) return normalizeSourcePath(`${entryDrive}/${segs.slice(1).join("/")}`);
  if (root.startsWith("//")) return `${root.replace(/\/+$/, "")}/${joined}`;
  if (!context.absolute) return joined;
  if (context.entryPath.startsWith("//")) return `//${joined.replace(/^\/+/, "")}`;
  return `/${joined.replace(/^\/+/, "")}`;
}

/** 兼容入口：无真实入口时保留原来的相对挂载语义；生产代码应使用 sourcePathFromToken。 */
export function toRelativePath(filepath: DbmlFilepath | undefined, fallback = "<unknown>"): string {
  return sourcePathFromToken(filepath, fallback, createSourcePathContext(fallback));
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
  /** 调用方选定的入口键（可工程相对，也可绝对），已归一为 POSIX。 */
  entry: string;
  /** 全部源文件与 entry 使用同一键空间，已排序 —— 确定性纪律。 */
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
  const entryPath = normalizeSourcePath(entry);
  const sorted = sources.map((s) => ({ ...s, path: normalizeSourcePath(s.path) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const paths = sorted.map((s) => s.path);
  const context = createSourcePathContext(entryPath);
  const mixed = sorted.find((s) => createSourcePathContext(s.path).absolute !== context.absolute);
  if (mixed) {
    return {
      ok: false,
      findings: [{
        code: "DSL-unknown",
        severity: "error",
        path: entryPath,
        line: 1,
        column: 1,
        message: `DSL 入口与源文件必须同为绝对路径或同为相对路径：入口 ${entryPath}，源文件 ${mixed.path}`,
        source: "syntax",
      }],
      entry: entryPath,
      sources: paths,
    };
  }

  const parser = new Parser();
  for (const s of sorted) parser.setDbmlSource(mountPath(s.path), s.text);

  let database: Database;
  try {
    database = parser.parseDbmlProject(mountPath(entryPath)) as Database;
  } catch (err) {
    return { ok: false, findings: errorToFindings(err, entryPath).sort(compareFindings), entry: entryPath, sources: paths };
  }

  let json: ModelJson;
  try {
    // 必须带 isNormalized:false —— 否则循环引用抛错（M1 探针实测）
    json = JSON.parse(ModelExporter.export(database, "json", { isNormalized: false })) as ModelJson;
  } catch (err) {
    return {
      ok: false,
      findings: errorToFindings(err, entryPath).sort(compareFindings),
      entry: entryPath,
      sources: paths,
    };
  }

  return { ok: true, database, json, findings: [], entry: entryPath, sources: paths };
}

/** 便捷：单文件解析（测试与 CLI 用） */
export function parseSingle(path: string, text: string): ParsedModel {
  return parseModel([{ path, text }], path);
}

/** `use * from '<path>'` 的解析与改写（纯文本 helper，双端共用） */
export { resolveUse } from "./imports.ts";

export interface CollectSourcesOptions {
  /** 相对文件键的读盘根；源文件键本身不会因此变成绝对路径。缺省为启动 cwd。 */
  baseDir?: string;
}

/**
 * 递归收集源文件（跟 `use * from` 依赖）。源文件键沿入口的绝对/相对形态，已归一并排序。
 * `overrides` 命中的文件不读磁盘；`baseDir` 只决定相对键的读盘位置，不改变源文件身份。
 * 缺文件不抛，交给 parseDbmlProject 报诊断（A6-5）。
 */
export function collectSources(
  entry: string,
  overrides?: Readonly<Record<string, string>>,
  options: CollectSourcesOptions = {}
): DslSource[] {
  const normalizedOverrides: Record<string, string> = {};
  for (const [key, text] of Object.entries(overrides ?? {})) normalizedOverrides[normalizeSourcePath(key)] = text;
  const entryKey = normalizeSourcePath(entry);
  const out = new Map<string, string>();
  const queue: string[] = [entryKey];

  while (queue.length > 0) {
    const key = queue.shift() as string;
    if (out.has(key)) continue;
    let text: string;
    const override = normalizedOverrides[key];
    if (override !== undefined) text = override;
    else {
      const readPath = options.baseDir !== undefined && !isAbsoluteSourcePath(key) ? resolve(options.baseDir, key) : key;
      try {
        text = readFileSync(readPath, "utf8");
      } catch {
        out.set(key, ""); // 让 DBML 报「找不到依赖」而不是在这里抛（D28 降级纪律）
        continue;
      }
    }
    out.set(key, text);
    for (const spec of useImportPaths(text)) {
      const dep = normalizeSourcePath(resolveUse(key, spec));
      if (!out.has(dep)) queue.push(dep);
    }
  }

  return [...out.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([path, text]) => ({ path, text }));
}

/** 便捷：从磁盘读一个工程（递归跟 `use * from`） */
export async function parseFromDisk(entry: string): Promise<ParsedModel> {
  const sources = collectSources(entry);
  return parseModel(sources, entry);
}
