/**
 * 逆向流水线（spec §6.1，A3 的代码半边）。
 *
 * 链路（**每一步都可降级、都可 stub**，D28）：
 *   observe info --datasource          ← 校验数据源已登记（凭据边界：只经 govio-cli）
 *   observe load + observe info        ← 从 information_schema 拉列/PK/FK 元数据（数据源方言由 CLI 侧吸收）
 *   拼 CREATE TABLE → importer.import  ← @dbml/core 唯一合法逆向入口（实测保留 PK/UNIQUE/NOT NULL/DEFAULT）
 *   证据回填                           ← 表级 source/evidence/confidence；ref 级 cardinality 恒 unknown（D8）
 *   类型归一 pass                      ← RV-004 消费前后值（records TypeRewrite）
 *   提议区                             ← 每个逆向构件都是 pending 提议，人确认后才进正式模型（R9）
 *
 * **DuckDB 注意（spec §6.1）**：本模块只读 `information_schema`，**不用** `duckdb_tables().sql`
 * （后者丢 VARCHAR 长度）。govio-cli 的 `duckdb_loader` 已是这条路，我们跟着走。
 *
 * 确定性纪律（A1）：表/行/证据/提议全部固定排序；id 由数据派生（不用 uuid）；无时钟、无随机。
 */
import { importer, ModelExporter } from "@dbml/core";
import { buildPositions } from "../dsl/positions.ts";
import type { PositionIndex } from "../dsl/positions.ts";
import { parseSingle } from "../dsl/parse.ts";
import type { ModelJson } from "../dsl/parse.ts";
import { normalizeTypes } from "../dsl/normalize-types.ts";
import type { Finding, TypeRewrite } from "../dsl/types.ts";
import { compareFindings } from "../dsl/types.ts";
import { asString, isRecord, lowerRow, parseCliJson } from "./cli.ts";
import type { CliRun, CliRunner } from "./cli.ts";

/** 逆向支持的方言（@dbml/core importer 实测支持 postgres/mysql/oracle/snowflake；duckdb 经 information_schema + postgres 兼容导入） */
export type ReverseDialect = "postgres" | "mysql" | "oracle" | "snowflake" | "duckdb";

export interface ReverseOptions {
  runner: CliRunner;
  /** govio-cli 数据源名（凭据只在 CLI 配置里，本进程不碰） */
  datasource: string;
  /** 源库 schema（默认 public） */
  schema?: string;
  /** 要逆向的表（空 = 全部：只按 schema 过滤） */
  tables?: readonly string[];
  dialect?: ReverseDialect;
  /** 提议产物的记录路径（findings/rewrites 用；不写盘） */
  proposalPath?: string;
  /** `observe info --rows` 的样本上限（元数据行数上限，默认 5000） */
  rowLimit?: number;
}

export interface ReverseColumn {
  name: string;
  /** 归一后的类型（大小写折成小写；参数原样保留 —— 见 F9） */
  type: string;
  /** 源库报的原始类型原文（`VARCHAR(32)`）；与 type 不同即一次归一改写（RV-004） */
  rawType: string;
  nullable: boolean;
  defaultValue: string | null;
  ordinal: number;
}

export interface ReverseTable {
  schema: string;
  name: string;
  columns: ReverseColumn[];
  primaryKey: string[];
}

export interface ReverseForeignKey {
  constraint: string;
  from: { schema: string; table: string; columns: string[] };
  to: { schema: string; table: string; columns: string[] };
}

/** 证据一条（A3「evidence 可见」的可枚举形式；也回填成模型 metadata） */
export interface ReverseEvidence {
  /** `info_schema:table` / `info_schema:fk:<名>` —— 只列**可复现**的来源 */
  kind: string;
  subject: string;
  confidence: number;
  detail?: string;
}

/** 提议区的一条（人确认前不进正式模型；RV-006 判 pending） */
export interface ReverseProposal {
  /** 由数据派生（确定性）：`reverse:<datasource>:<kind>:<subject>` */
  id: string;
  kind: "table" | "ref";
  subject: string;
  evidence: string;
  confidence: number;
  decision: "pending";
}

/** 源表登记状态（RV-005 的输入；`null` = 未查图谱 → 降 unknown，不猜） */
export interface ReverseSourceCheck {
  table: string;
  source: string;
  registered: boolean | null;
}

export interface ReverseResult {
  ok: boolean;
  datasource: string;
  schema: string;
  tables: ReverseTable[];
  foreignKeys: ReverseForeignKey[];
  /** 提议区文本（DBML；已回填 evidence/cardinality 并过类型归一） */
  dsl: string;
  /** 提议区文本的路径（位置索引/rewrites 的锚点；不写盘） */
  path: string;
  /** 与画布同一份 model JSON（= `check` 链路的输入，A3「画布出节点」） */
  model?: ModelJson;
  positions?: PositionIndex;
  /** 类型归一前后值（RV-004 消费） */
  rewrites: TypeRewrite[];
  evidence: ReverseEvidence[];
  proposals: ReverseProposal[];
  sources: ReverseSourceCheck[];
  findings: Finding[];
}

// ---- SQL 构造（deterministic；单引号转义，不拼用户输入以外的东西）----

const q = (v: string): string => `'${v.split("'").join("''")}'`;
const inList = (tables: readonly string[]): string =>
  tables.length === 0 ? "" : ` AND table_name IN (${tables.map(q).join(", ")})`;

/** 列元数据（information_schema；**不用** duckdb_tables().sql，见 spec §6.1） */
export function columnsSql(schema: string, tables: readonly string[]): string {
  return [
    "SELECT table_schema, table_name, column_name, data_type, character_maximum_length,",
    "numeric_precision, numeric_scale, is_nullable, column_default, ordinal_position",
    "FROM information_schema.columns",
    `WHERE table_schema = ${q(schema)}${inList(tables)}`,
    "ORDER BY table_name, ordinal_position",
  ].join(" ");
}

export function primaryKeySql(schema: string, tables: readonly string[]): string {
  return [
    "SELECT tc.constraint_name, kcu.table_schema, kcu.table_name, kcu.column_name, kcu.ordinal_position",
    "FROM information_schema.table_constraints tc",
    "JOIN information_schema.key_column_usage kcu",
    "ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema AND tc.table_name = kcu.table_name",
    `WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = ${q(schema)}${inList(tables).replace(" table_name", " tc.table_name")}`,
    "ORDER BY kcu.table_name, kcu.ordinal_position",
  ].join(" ");
}

export function foreignKeySql(schema: string, tables: readonly string[]): string {
  return [
    "SELECT tc.constraint_name AS constraint_name, kcu.table_schema AS table_schema, kcu.table_name AS table_name,",
    "kcu.column_name AS column_name, ccu.table_schema AS ref_schema, ccu.table_name AS ref_table,",
    "ccu.column_name AS ref_column, kcu.ordinal_position AS ordinal_position",
    "FROM information_schema.table_constraints tc",
    "JOIN information_schema.key_column_usage kcu",
    "ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema AND tc.table_name = kcu.table_name",
    "JOIN information_schema.constraint_column_usage ccu",
    "ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema",
    `WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = ${q(schema)}${inList(tables).replace(" table_name", " kcu.table_name")}`,
    "ORDER BY tc.constraint_name, kcu.ordinal_position",
  ].join(" ");
}

// ---- CLI 往返 ----

const DF = { columns: "gvm_rev_columns", pk: "gvm_rev_pk", fk: "gvm_rev_fk" } as const;

interface Rows {
  rows: Record<string, string | null>[];
  finding?: Finding;
}

/**
 * load + info 两段（govio-cli 的真实用法）：`observe load` 抽数据到 DataFrame，
 * `observe info --name` 给出结构与样本行。失败**不抛**：返回 finding（CFG-072）。
 */
function loadRows(runner: CliRunner, opts: ReverseOptions, df: string, sql: string): Rows {
  const path = opts.proposalPath ?? `reverse/${opts.datasource}.dbml`;
  const limit = Math.max(1, opts.rowLimit ?? 5000);
  const load = runner.run(["observe", "load", "--name", df, "--datasource", opts.datasource, "--sql", sql]);
  if (!load.ok) return { rows: [], finding: cliFinding("CFG-072", path, load, `列/约束元数据抽取失败（${df}）`) };
  const info = runner.run(["observe", "info", "--name", df, "--rows", String(limit)]);
  if (!info.ok) return { rows: [], finding: cliFinding("CFG-072", path, info, `DataFrame 结构读取失败（${df}）`) };
  const parsed = parseCliJson(info.stdout);
  if (!isRecord(parsed) || !Array.isArray(parsed["sample"])) {
    return {
      rows: [],
      finding: {
        code: "CFG-072", severity: "error", path, line: 1, column: 1, source: "rule",
        message: `govio-cli 返回的 ${df} 结构不符合实测形状（期望 {success, schema[], sample[]}）—— 不猜，降 unknown`,
      },
    };
  }
  const rows = parsed["sample"].filter(isRecord).map(lowerRow);
  return { rows };
}

function cliFinding(code: string, path: string, run: CliRun, what: string): Finding {
  const detail = (run.stderr || run.stdout).trim().split("\n").slice(-3).join(" ");
  return {
    code, severity: "error", path, line: 1, column: 1, source: "rule",
    message: `${what}：govio-cli 退出码 ${String(run.code)}${detail !== "" ? ` —— ${detail}` : ""}`,
  };
}

// ---- 元数据解析 ----

/**
 * 列类型：字符长度/十进制精度按需拼参数（F9：参数是类型名的一部分，不能丢）。
 * **不做大小写归一** —— 归一发生在 `normalizedTypeOf()`，前后值要留给 RV-004。
 */
export function typeOf(row: Record<string, string | null>): string {
  const raw = asString(row["data_type"]) ?? "";
  if (raw === "") return "text";
  // DuckDB 等引擎会在 data_type 里自带参数（如 DECIMAL(18,2) / VARCHAR(32)），此时不能再拼一遍
  if (raw.includes("(")) return raw;
  const lower = raw.toLowerCase();
  const len = row["character_maximum_length"];
  const prec = row["numeric_precision"];
  const scale = row["numeric_scale"];
  if (/^(decimal|numeric)/.test(lower) && prec !== null && prec !== undefined) return `${raw}(${prec},${scale ?? "0"})`;
  if (len !== null && len !== undefined && len !== "") return `${raw}(${len})`;
  return raw;
}

/** 兼容导入的列类型：拆出内联 ENUM(...) 的 CREATE TYPE；将 STRUCT(...)/MAP(...) 等复杂类型降为 json */
function normalizeColumnTypesForImport(
  tables: readonly ReverseTable[],
  rawRewrites: TypeRewrite[],
  path: string
): { enumStmts: string[]; tables: ReverseTable[] } {
  const enumStmts: string[] = [];
  const seenEnums = new Set<string>();
  const out = tables.map((t) => ({
    ...t,
    columns: t.columns.map((c) => {
      const trimmed = c.type.trim();
      const enumMatch = /^enum\s*\((.+)\)$/i.exec(trimmed);
      if (enumMatch) {
        const enumName = `enum_${t.name}_${c.name}`.replace(/[^a-zA-Z0-9_]+/g, "_").toLowerCase();
        if (!seenEnums.has(enumName)) {
          seenEnums.add(enumName);
          enumStmts.push(`CREATE TYPE ${ident(enumName)} AS ENUM (${enumMatch[1]!.trim()});`);
        }
        rawRewrites.push({ path, table: t.name, field: c.name, before: c.rawType, after: enumName });
        return { ...c, type: enumName };
      }
      if (/^(struct|map|union)\s*\(/i.test(trimmed)) {
        rawRewrites.push({ path, table: t.name, field: c.name, before: c.rawType, after: "json" });
        return { ...c, type: "json" };
      }
      return c;
    }),
  }));
  return { enumStmts, tables: out };
}

/** 格式化 @dbml/core 抛出的 CompilerError（带 diags）或普通 Error，避免打印成 [object Object] */
function formatImportError(e: unknown): string {
  if (e && typeof e === "object") {
    const obj = e as { message?: unknown; diags?: { text?: unknown; message?: unknown; location?: { start?: { line?: number; column?: number } } }[] };
    if (Array.isArray(obj.diags) && obj.diags.length > 0) {
      return obj.diags
        .slice(0, 3)
        .map((d) => {
          const msg = String(d.text ?? d.message ?? "");
          const line = d.location?.start?.line;
          return line !== undefined ? `L${line}: ${msg}` : msg;
        })
        .filter(Boolean)
        .join("；");
    }
    if (typeof obj.message === "string" && obj.message !== "") return obj.message;
  }
  return String(e);
}

/** 类型归一（R1）：模型层要求小写类型名，否则 DBML 导出会把 `VARCHAR(32)` 当标识符加引号 */
function normalizedTypeOf(t: string): string {
  return t.toLowerCase();
}

function isNullable(row: Record<string, string | null>): boolean {
  const v = (row["is_nullable"] ?? "").toUpperCase();
  return v !== "N" && v !== "NO" && v !== "FALSE";
}

function parseColumns(rows: Record<string, string | null>[]): ReverseTable[] {
  const byTable = new Map<string, ReverseColumn[]>();
  for (const row of rows) {
    const table = asString(row["table_name"]);
    const column = asString(row["column_name"]);
    if (!table || !column) continue;
    const key = `${asString(row["table_schema"]) ?? ""}.${table}`;
    const list = byTable.get(key) ?? [];
    const rawType = typeOf(row);
    list.push({
      name: column,
      type: normalizedTypeOf(rawType),
      rawType,
      nullable: isNullable(row),
      defaultValue: row["column_default"] ?? null,
      ordinal: Number(asString(row["ordinal_position"]) ?? "0") || 0,
    });
    byTable.set(key, list);
  }
  return [...byTable.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([key, columns]) => {
      const idx = key.indexOf(".");
      return {
        schema: key.slice(0, idx),
        name: key.slice(idx + 1),
        columns: [...columns].sort((a, b) => a.ordinal - b.ordinal || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
        primaryKey: [] as string[],
      };
    });
}

function parsePrimaryKeys(rows: Record<string, string | null>[], tables: ReverseTable[]): void {
  const byTable = new Map<string, { column: string; ordinal: number }[]>();
  for (const row of rows) {
    const table = asString(row["table_name"]);
    const column = asString(row["column_name"]);
    if (!table || !column) continue;
    const key = `${asString(row["table_schema"]) ?? ""}.${table}`;
    const list = byTable.get(key) ?? [];
    list.push({ column, ordinal: Number(asString(row["ordinal_position"]) ?? "0") || 0 });
    byTable.set(key, list);
  }
  for (const t of tables) {
    const hit = byTable.get(`${t.schema}.${t.name}`);
    if (!hit) continue;
    t.primaryKey = hit.sort((a, b) => a.ordinal - b.ordinal).map((h) => h.column);
  }
}

/**
 * FK 归组：同一 constraint 多行 = 复合外键，按 ordinal_position 配对。
 * 局限：`constraint_column_usage` 不保证与 `key_column_usage` 同序，复合 FK 可能配错列
 * —— shortcut: 复合外键按序号配对，遇到真实复合 FK 库需换 `pg_constraint` / MySQL `KEY_COLUMN_USAGE.REFERENCED_COLUMN_NAME` 实现。
 */
export function parseForeignKeys(rows: Record<string, string | null>[]): ReverseForeignKey[] {
  const byName = new Map<string, { row: Record<string, string | null>; ordinal: number }[]>();
  for (const row of rows) {
    const name = asString(row["constraint_name"]);
    if (!name) continue;
    const list = byName.get(name) ?? [];
    list.push({ row, ordinal: Number(asString(row["ordinal_position"]) ?? "0") || 0 });
    byName.set(name, list);
  }
  return [...byName.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([name, list]) => {
      const sorted = list.sort((a, b) => a.ordinal - b.ordinal);
      const first = sorted[0]!.row;
      return {
        constraint: name,
        from: {
          schema: asString(first["table_schema"]) ?? "",
          table: asString(first["table_name"]) ?? "",
          columns: sorted.map((s) => asString(s.row["column_name"]) ?? ""),
        },
        to: {
          schema: asString(first["ref_schema"]) ?? "",
          table: asString(first["ref_table"]) ?? "",
          columns: sorted.map((s) => asString(s.row["ref_column"]) ?? ""),
        },
      };
    })
    .filter((fk) => fk.from.table !== "" && fk.to.table !== "");
}

// ---- CREATE TABLE 拼装 + DBML 回填 ----

const ident = (v: string): string => `"${v.split('"').join('""')}"`;

/**
 * 元数据 → CREATE TABLE 文本。
 * 类型用**归一后**的小写名（避免导入器把大写类型再导出成带引号的标识符，R1）；
 * FK 用**无名**表级 `FOREIGN KEY` —— 只有它会被 @dbml/core 变成独立 `Ref:` 行。
 */
export function createTableSql(tables: readonly ReverseTable[], fks: readonly ReverseForeignKey[] = []): string {
  return tables
    .map((t) => {
      const pk = t.primaryKey;
      const inlinePk = pk.length === 1 ? pk[0] : undefined;
      const cols = t.columns.map((c) => {
        const parts = [`  ${ident(c.name)} ${c.type}`];
        if (!c.nullable) parts.push("NOT NULL");
        if (c.defaultValue !== null && c.defaultValue !== "" && !/nextval|auto_increment/i.test(c.defaultValue))
          parts.push(`DEFAULT ${c.defaultValue}`);
        if (inlinePk !== undefined && c.name === inlinePk) parts.push("PRIMARY KEY");
        return parts.join(" ");
      });
      if (pk.length > 1) cols.push(`  PRIMARY KEY (${pk.map(ident).join(", ")})`);
      for (const fk of fks) {
        if (fk.from.schema !== t.schema || fk.from.table !== t.name) continue;
        cols.push(
          // 无名外键：impoter 才会输出 `Ref:` 独立行（带 CONSTRAINT 名会变成 `Ref "name":` 前缀，ref 级 metadata 就注入不进去）
          `  FOREIGN KEY (${fk.from.columns.map(ident).join(", ")}) REFERENCES ${ident(fk.to.schema)}.${ident(fk.to.table)} (${fk.to.columns.map(ident).join(", ")})`
        );
      }
      return `CREATE TABLE ${ident(t.schema)}.${ident(t.name)} (\n${cols.join(",\n")}\n);`;
    })
    .join("\n\n");
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 表级证据回填：`Table "s"."t" [ … ] {`（已有 setting 列表也能插进去） */
export function injectTableEvidence(dbml: string, table: ReverseTable, settings: string): string {
  const re = new RegExp(`^Table\\s+(?:"[^"]+"\\.)?"${esc(table.name)}"(\\s*\\[[^\\]]*\\])?\\s*\\{`, "m");
  return dbml.replace(re, (whole, bracket: string | undefined) => {
    if (bracket === undefined) return whole.replace(/\s*\{$/, ` [${settings}] {`);
    return whole.replace(/\s*\[[^\]]*\]/, (b) => `${b.slice(0, -1)}, ${settings}]`);
  });
}

/**
 * ref 级证据回填：按导入顺序给每条 `Ref:` 行追加 `[cardinality: "unknown", evidence, confidence]`。
 * `?<?` 是导入器给的基数标记（SQL 不表达基数，D8）—— 这里把它显式记成 `unknown`。
 */
export function injectRefEvidence(dbml: string, fks: readonly ReverseForeignKey[]): string {
  let i = 0;
  return dbml.replace(/^Ref:(.+)$/gm, (whole, body: string) => {
    const fk = fks[i];
    i += 1;
    if (!fk) return whole;
    const settings = [
      `cardinality: "unknown"`,
      `evidence: "info_schema:fk:${fk.constraint}"`,
      `confidence: 1`,
    ].join(", ");
    return `Ref:${body.trimEnd()} [${settings}]`;
  });
}

// ---- 主入口 ----

function emptyResult(opts: ReverseOptions, findings: Finding[]): ReverseResult {
  return {
    ok: false,
    datasource: opts.datasource,
    schema: opts.schema ?? "public",
    tables: [],
    foreignKeys: [],
    dsl: "",
    path: opts.proposalPath ?? `reverse/${opts.datasource}.dbml`,
    rewrites: [],
    evidence: [],
    proposals: [],
    sources: [],
    findings: findings.sort(compareFindings),
  };
}

/**
 * 跑一次逆向：**产出提议区文本与证据，永不写盘、永不直接改正式模型**（R9 / D26）。
 * 任何一步失败都返回 findings + `ok:false`，不抛（D28）。
 */
export function reverseSource(opts: ReverseOptions): ReverseResult {
  const schema = opts.schema?.trim() || (opts.dialect === "duckdb" ? "main" : "public");
  const tables = [...(opts.tables ?? [])].sort();
  const path = opts.proposalPath ?? `reverse/${opts.datasource}.dbml`;
  const findings: Finding[] = [];

  // 1) 数据源已登记？（A3 的第一步：observe info --datasource）
  const info = opts.runner.run(["observe", "info", "--datasource"]);
  if (!info.ok) return emptyResult(opts, [cliFinding("CFG-070", path, info, "govio-cli 数据源探查失败")]);
  const list = parseCliJson(info.stdout);
  if (!Array.isArray(list)) {
    return emptyResult(opts, [{
      code: "CFG-070", severity: "error", path, line: 1, column: 1, source: "rule",
      message: "govio-cli `observe info --datasource` 返回的不是数据源名数组 —— 不猜，降 unknown",
    }]);
  }
  if (!list.includes(opts.datasource)) {
    return emptyResult(opts, [{
      code: "CFG-071", severity: "error", path, line: 1, column: 1, source: "rule",
      message: `数据源 "${opts.datasource}" 未在 govio-cli 中登记（已登记：${list.map(String).sort().join(", ")}）`,
    }]);
  }

  // 2) 元数据三问（列 / 主键 / 外键）
  const colRows = loadRows(opts.runner, opts, DF.columns, columnsSql(schema, tables));
  if (colRows.finding) findings.push(colRows.finding);
  if (colRows.rows.length === 0 && !colRows.finding) {
    // 顺手探查可用 schema（只读、容错不抛），避免 DuckDB 等库默认 main / 自定义 schema 时报错无指引
    const schemaProbe = loadRows(opts.runner, opts, "gvm_rev_schemas", "SELECT schema_name FROM information_schema.schemata ORDER BY schema_name");
    const availableSchemas = [...new Set(
      schemaProbe.rows
        .map((r) => asString(r["schema_name"]))
        .filter((s): s is string => s !== undefined && s !== "" && s !== "information_schema" && s !== "pg_catalog")
    )].sort();
    const hint = availableSchemas.length > 0 ? `（可用 schema：${availableSchemas.join(", ")}）` : "";
    findings.push({
      code: "CFG-073", severity: "warn", path, line: 1, column: 1, source: "rule",
      message: `information_schema.columns 在 ${opts.datasource}.${schema} 下没返回任何列（tables=${tables.length === 0 ? "全部" : tables.join(",")}）—— 逆向不产出任何表，不猜结构${hint}`,
    });
  }
  const pkRows = loadRows(opts.runner, opts, DF.pk, primaryKeySql(schema, tables));
  if (pkRows.finding) findings.push(pkRows.finding);
  const fkRows = loadRows(opts.runner, opts, DF.fk, foreignKeySql(schema, tables));
  if (fkRows.finding) findings.push(fkRows.finding);

  const parsedTables = parseColumns(colRows.rows);
  parsePrimaryKeys(pkRows.rows, parsedTables);
  const foreignKeys = parseForeignKeys(fkRows.rows);
  if (parsedTables.length === 0) return emptyResult({ ...opts, schema }, findings);

  // 3) 拼 CREATE TABLE → import（@dbml/core 唯一合法逆向入口；duckdb 借道 postgres 语法，实测传 "duckdb" 返回空串）
  const rawRewritesPre: TypeRewrite[] = [];
  const { enumStmts, tables: importTables } = normalizeColumnTypesForImport(parsedTables, rawRewritesPre, path);
  const sql = [...enumStmts, createTableSql(importTables, foreignKeys)].filter(Boolean).join("\n\n");
  const importDialect = opts.dialect === "duckdb" ? "postgres" : (opts.dialect ?? "postgres");
  let imported: string;
  try {
    imported = importer.import(sql, importDialect);
  } catch (e) {
    findings.push({
      code: "CFG-074", severity: "error", path, line: 1, column: 1, source: "rule",
      message: `拼出的 CREATE TABLE 无法被 @dbml/core 导入：${formatImportError(e)}`,
    });
    return emptyResult({ ...opts, schema }, findings);
  }

  // 4) 证据回填（表级 source/evidence/confidence；ref 级 cardinality 恒 unknown）
  let text = imported;
  for (const t of parsedTables) {
    text = injectTableEvidence(
      text,
      t,
      [
        `source: "${opts.datasource}.${t.schema}.${t.name}"`,
        `evidence: "info_schema:table"`,
        `confidence: 1`,
      ].join(", ")
    );
  }
  text = injectRefEvidence(text, foreignKeys);

  // 5) 类型归一 pass（R1）：源库报的大写类型折成小写（否则 DBML 导出把类型当标识符加引号），
  //    前后值逐条记录供 RV-004 消费；model 层归一再跑一次作为兼容兵底。
  const first = parseSingle(path, text);
  findings.push(...first.findings);
  if (!first.ok || !first.database || !first.json) {
    return emptyResult({ ...opts, schema }, findings);
  }
  const { rewrites: modelRewrites } = normalizeTypes(first.database, first.json);
  const rawRewrites: TypeRewrite[] = [
    ...rawRewritesPre,
    ...parsedTables.flatMap((t) =>
      t.columns
        .filter((c) => c.rawType !== c.type)
        .map((c) => ({ path, table: t.name, field: c.name, before: c.rawType, after: c.type }))
    ),
    ...modelRewrites,
  ];

  // 6) 导出提议区文本（生成的产物，`export(db,'dbml')` 可作规范化器：原文是机器生成，无注释可丢）
  const dsl = ModelExporter.export(first.database, "dbml");
  const final = parseSingle(path, dsl);
  findings.push(...final.findings);
  if (!final.ok || !final.database || !final.json) {
    return emptyResult({ ...opts, schema }, findings);
  }
  const positions = buildPositions(final.database, path);

  // rewrites 的定位改成**最终文本**的行列（原始行号来自注入前文本，对不上最终的 Metadata Table 布局）
  const seen = new Set<string>();
  const rewrites: TypeRewrite[] = rawRewrites
    .filter((r) => {
      const key = `${r.table}.${r.field}|${r.before}|${r.after}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((r) => {
      const p = positions.field(r.table, r.field);
      return {
        path,
        table: r.table,
        field: r.field,
        before: r.before,
        after: r.after,
        ...(p ? { line: p.line, column: p.column } : {}),
      };
    });

  // 7) 证据台账 + 提议区 + 源表登记（未查图谱 → registered: null，RV-005 降 unknown）
  const evidence: ReverseEvidence[] = [
    ...parsedTables.map((t) => ({
      kind: "info_schema:table",
      subject: `${opts.datasource}.${t.schema}.${t.name}`,
      confidence: 1,
      detail: `${t.columns.length} 列${t.primaryKey.length > 0 ? `，PK (${t.primaryKey.join(", ")})` : "，无声明主键"}`,
    })),
    ...foreignKeys.map((fk) => ({
      kind: `info_schema:fk:${fk.constraint}`,
      subject: `${fk.from.table}(${fk.from.columns.join(",")}) → ${fk.to.table}(${fk.to.columns.join(",")})`,
      confidence: 1,
      detail: "基数由 SQL 无法表达 → unknown（D8），人工确认后升级",
    })),
  ].sort((a, b) => (a.kind + a.subject < b.kind + b.subject ? -1 : 1));

  const proposals: ReverseProposal[] = [
    ...parsedTables.map((t) => ({
      id: `reverse:${opts.datasource}:table:${t.schema}.${t.name}`,
      kind: "table" as const,
      subject: `${t.schema}.${t.name}`,
      evidence: "info_schema:table",
      confidence: 1,
      decision: "pending" as const,
    })),
    ...foreignKeys.map((fk) => ({
      id: `reverse:${opts.datasource}:ref:${fk.constraint}`,
      kind: "ref" as const,
      subject: `${fk.from.table}.${fk.from.columns.join(",")} → ${fk.to.table}.${fk.to.columns.join(",")}`,
      evidence: `info_schema:fk:${fk.constraint}`,
      confidence: 1,
      decision: "pending" as const,
    })),
  ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const sources: ReverseSourceCheck[] = parsedTables.map((t) => ({
    table: t.name,
    source: `${opts.datasource}.${t.schema}.${t.name}`,
    registered: null,
  }));

  return {
    ok: true,
    datasource: opts.datasource,
    schema,
    tables: parsedTables,
    foreignKeys,
    dsl,
    path,
    model: final.json,
    positions,
    rewrites,
    evidence,
    proposals,
    sources,
    findings: findings.sort(compareFindings),
  };
}

/** 提议区 → 规则引擎的逆向快照（RV-004/005/006 的输入形状；`checkProject` 与夹具共用） */
export interface ReverseSnapshot {
  typeRewrites?: TypeRewrite[];
  proposals?: { id: string; kind: string; subject: string; evidence?: string; confidence?: number; decision?: string }[];
  sources?: ReverseSourceCheck[];
}

export function snapshotOf(result: ReverseResult): ReverseSnapshot {
  return { typeRewrites: result.rewrites, proposals: result.proposals, sources: result.sources };
}
