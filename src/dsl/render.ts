/**
 * DBML 渲染器（Agent 工具链的写入半边）。
 *
 * 为什么需要它：LLM 手写 DSL 文本的格式不可控（缩进/引号/键序每个提案一个样），
 * 而 DSL 文本是真源（D3）——真源的格式必须确定。所以 Agent 不直接产出 DSL 文本，
 * 而是填结构化工具参数（govio-map sourceTable 的同款思路），由本模块渲染成
 * **规范 DBML 块**，再经 upsert/remove/patch 合并进目标文件，最后走同一条
 * parse → check 链验证（diags 回喂）。
 *
 * 确定性纪律（A1）：metadata 键序 = 治理键规范序 + 其余按字母序；字段序 = 调用方
 * 给定序（Agent 的字段顺序是意图，不重排）；同一输入 → 同一字节输出。
 *
 * shortcut: 块边界扫描假设 DBML 块内的 `}` 不顶格出现（DBML 语法本身不嵌套块）；
 * 字段 metadata 改写假设字段行是单行 `[...]`（多行字段括号会显式报错，不猜）。
 */
import type { FieldJson, TableJson } from "./parse.ts";
import { upsertUseImport } from "./imports.ts";

/** 字段规格（工具参数形状） */
export interface FieldSpec {
  name: string;
  /** 类型原文，如 `bigint` / `varchar(32)` / `decimal(18,2)` */
  type: string;
  pk?: boolean;
  increment?: boolean;
  notNull?: boolean;
  unique?: boolean;
  /** §4 注册表治理键（definition / term_id / …）；键序渲染时确定化 */
  metadata?: Record<string, string | number | boolean>;
}

/** 表规格（工具参数形状） */
export interface TableSpec {
  name: string;
  /** 表级治理键（layer / kind / domain / owner / …） */
  metadata?: Record<string, string | number | boolean>;
  fields: FieldSpec[];
  /** 表级 Note（块内尾行） */
  note?: string;
}

/** Ref 端点：旧调用用 field，复合关系用 fields；两者恰好提供一个。 */
export type RefEndpointSpec =
  | { table: string; field: string; fields?: never }
  | { table: string; field?: never; fields: string[] };

/** 引用规格（工具参数形状） */
export interface RefSpec {
  from: RefEndpointSpec;
  to: RefEndpointSpec;
  /** DBML 关系符，缺省 `<`（左一右多） */
  relation?: "-" | "<" | ">" | "<>";
  /** 工具链路由：Ref 所在文件；只参与提案路由，不渲染进 DBML */
  file?: string;
}

/** 表级 metadata 的规范键序（与样例工程书写习惯一致）；其余键字母序兜底 */
const META_ORDER = [
  "layer", "kind", "domain", "lifecycle_state",
  "owner", "steward", "custodian", "system_of_record",
  "source", "retention", "update_frequency", "dependencies", "paradigm",
] as const;

function metaEntries(meta: Record<string, string | number | boolean> | undefined): [string, string | number | boolean][] {
  const entries = Object.entries(meta ?? {});
  const rank = (k: string): number => {
    const i = META_ORDER.indexOf(k as (typeof META_ORDER)[number]);
    return i < 0 ? META_ORDER.length : i;
  };
  return entries.sort((a, b) => rank(a[0]) - rank(b[0]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** metadata 值 → DBML 字面量：字符串双引号转义，数字/布尔裸写 */
export function renderMetaValue(v: string | number | boolean): string {
  if (typeof v === "string") return `"${v.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
  return String(v);
}

function renderNote(text: string): string {
  return `Note: '${text.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

/** 渲染一个规范表块（不含首尾空行）；headerName 用于保留已有表的 schema 限定名。 */
export function renderTableBlock(spec: TableSpec, headerName = spec.name): string {
  const meta = metaEntries(spec.metadata);
  const lines: string[] = [];
  if (meta.length === 0) lines.push(`Table ${headerName} {`);
  else {
    lines.push(`Table ${headerName} [`);
    // 末行不带逗号：@dbml/core 对尾逗号报「Expect a non-empty attribute name」（实测 DSL-1010）
    meta.forEach(([k, v], i) => lines.push(`  ${k}: ${renderMetaValue(v)}${i < meta.length - 1 ? "," : ""}`));
    lines.push("] {");
  }
  for (const f of spec.fields) {
    const parts: string[] = [];
    if (f.pk) parts.push("pk");
    if (f.increment) parts.push("increment");
    if (f.notNull) parts.push("not null");
    if (f.unique) parts.push("unique");
    for (const [k, v] of metaEntries(f.metadata)) parts.push(`${k}: ${renderMetaValue(v)}`);
    lines.push(parts.length > 0 ? `  ${f.name} ${f.type} [${parts.join(", ")}]` : `  ${f.name} ${f.type}`);
  }
  if (spec.note) {
    lines.push("");
    lines.push(`  ${renderNote(spec.note)}`);
  }
  lines.push("}");
  return lines.join("\n");
}

/** 渲染一行 Ref（缺省关系符 `<`）；复合端点使用 table.(a, b)。 */
export function renderRefLine(spec: RefSpec): string {
  const rel = spec.relation ?? "<";
  return `Ref: ${renderRefEndpoint(spec.from)} ${rel} ${renderRefEndpoint(spec.to)}`;
}

function renderRefEndpoint(endpoint: RefEndpointSpec): string {
  const table = endpoint.table;
  const field = endpoint.field as string | undefined;
  const listed = endpoint.fields as string[] | undefined;
  if (field !== undefined && listed !== undefined)
    throw new Error(`Ref 端点 ${table} 不能同时指定 field 与 fields`);
  const fields = listed ?? (field !== undefined ? [field] : []);
  if (fields.length === 0 || fields.some((f) => f.trim() === ""))
    throw new Error(`Ref 端点 ${table} 至少需要一个非空字段`);
  const target = fields.length === 1 ? `.${fields[0]}` : `.(${fields.join(", ")})`;
  return `${table}${target}`;
}

// ---- 块定位（行扫描；0-based 行号，含端点）----

interface QualifiedIdentifier {
  raw: string;
  parts: string[];
  end: number;
}

function parseQualifiedIdentifier(text: string, start: number): QualifiedIdentifier | null {
  let i = start;
  while (/\s/.test(text[i] ?? "")) i++;
  const rawStart = i;
  const parts: string[] = [];
  while (i < text.length) {
    let value = "";
    if (text[i] === '"') {
      i++;
      let closed = false;
      while (i < text.length) {
        const ch = text[i]!;
        if (ch === "\\" && i + 1 < text.length) {
          value += text[i + 1];
          i += 2;
        } else if (ch === '"') {
          i++;
          closed = true;
          break;
        } else {
          value += ch;
          i++;
        }
      }
      if (!closed) return null;
    } else {
      const begin = i;
      while (i < text.length && /[A-Za-z0-9_$]/.test(text[i]!)) i++;
      if (i === begin) return null;
      value = text.slice(begin, i);
    }
    parts.push(value);
    let dot = i;
    while (/\s/.test(text[dot] ?? "")) dot++;
    if (text[dot] !== ".") return { raw: text.slice(rawStart, i), parts, end: i };
    i = dot + 1;
    while (/\s/.test(text[i] ?? "")) i++;
  }
  return null;
}

function sameTableIdentifier(actual: QualifiedIdentifier, requested: string): boolean {
  const want = parseQualifiedIdentifier(requested, 0);
  if (!want) return false;
  if (want.parts.length === 1) return actual.parts[actual.parts.length - 1] === want.parts[0];
  return actual.parts.length === want.parts.length && actual.parts.every((p, i) => p === want.parts[i]);
}

export interface TableBlockRange {
  start: number;
  end: number;
  /** 原声明中的表名（保留引号与 schema 限定） */
  header: string;
  /** 去引号后的限定名分段 */
  parts: string[];
}

/** 找文本中全部匹配表块；裸表名可匹配 schema 限定声明，完整限定名则逐段比较。 */
export function findTableBlocks(text: string, name: string): TableBlockRange[] {
  const lines = text.split("\n");
  const out: TableBlockRange[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const head = /^Table\s+/.exec(line);
    if (!head) continue;
    const identifier = parseQualifiedIdentifier(line, head[0].length);
    if (!identifier || !sameTableIdentifier(identifier, name)) continue;
    let after = identifier.end;
    while (/\s/.test(line[after] ?? "")) after++;
    const rest = line.slice(after);
    if (rest !== "" && !rest.startsWith("[") && !rest.startsWith("{")) continue;
    for (let j = i + 1; j < lines.length; j++) {
      if (/^}\s*$/.test(lines[j] ?? "")) {
        out.push({ start: i, end: j, header: identifier.raw, parts: identifier.parts });
        i = j;
        break;
      }
    }
  }
  return out;
}

/** 找 `Table <name>` 块：起始行 = 顶格 `Table name` 头，结束行 = 其后首个顶格 `}` */
export function findTableBlock(text: string, name: string): { start: number; end: number } | null {
  const found = findTableBlocks(text, name)[0];
  return found ? { start: found.start, end: found.end } : null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface UpsertResult {
  text: string;
  /** true = 原文件没有该表（追加）；false = 替换已有块 */
  created: boolean;
}

/** upsert 表块：有则整块替换（规范渲染），无则追加到文件尾 */
export function upsertTableBlock(text: string, spec: TableSpec): UpsertResult {
  const found = findTableBlocks(text, spec.name)[0];
  const block = renderTableBlock(spec, found?.header ?? spec.name);
  if (found) {
    const lines = text.split("\n");
    lines.splice(found.start, found.end - found.start + 1, ...block.split("\n"));
    return { text: lines.join("\n"), created: false };
  }
  const sep = text.length === 0 || text.endsWith("\n\n") || text.endsWith("\n") ? "" : "\n";
  return { text: `${text}${sep}\n${block}\n`, created: true };
}

export interface RemoveResult {
  text: string;
  removed: boolean;
  /** 顺带删除的提及该表的 Ref 行数（删表后残留 ref 会让 parse 报错） */
  refsRemoved: number;
}

/** 删表块 + 删提及该表的 Ref 行 */
export function removeTableBlock(text: string, name: string): RemoveResult {
  let out = text;
  const found = findTableBlock(out, name);
  if (found) {
    const lines = out.split("\n");
    lines.splice(found.start, found.end - found.start + 1);
    out = lines.join("\n");
  }
  const word = new RegExp(`\\b${escapeRe(name)}\\b`);
  const before = out.split("\n");
  const kept = before.filter((l) => !/^Ref:/.test(l) || !word.test(l));
  const refsRemoved = before.length - kept.length;
  return { text: kept.join("\n"), removed: found !== null, refsRemoved };
}

export interface PatchResult {
  text: string;
  ok: boolean;
  /** ok=false 时给 Agent 的可行动原因（不静默失败） */
  error?: string;
}

/**
 * 表级 metadata 键写回：重写表头的 `[...]` 段（单行或多行括号都归一为规范多行形态）。
 * 无括号则补建。不碰字段与 Note。
 */
export function patchTableMetadata(text: string, table: string, key: string, value: string | number | boolean): PatchResult {
  const found = findTableBlocks(text, table)[0];
  if (!found) return { text, ok: false, error: `表中不存在 Table ${table}` };
  const lines = text.split("\n");
  // 表头 = start 行起直到含 `] {` 或 `{` 的行
  let headerEnd = found.start;
  while (headerEnd <= found.end && !/[{]\s*$/.test(lines[headerEnd] ?? "")) headerEnd++;
  if (headerEnd > found.end) return { text, ok: false, error: `Table ${table} 头部形状无法识别` };
  // 收集现有 metadata（头部行里 `key: value` 形态；结构键如 pk 不在表头出现）
  const meta: Record<string, string | number | boolean> = {};
  for (let i = found.start; i < headerEnd; i++) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.+?),?\s*$/.exec(lines[i] ?? "");
    if (!m || i === found.start) continue;
    const raw = (m[2] ?? "").trim();
    if (raw.startsWith("\"") && raw.endsWith("\"")) meta[m[1] ?? ""] = raw.slice(1, -1).replace(/\\"/g, "\"").replace(/\\\\/g, "\\");
    else if (raw === "true" || raw === "false") meta[m[1] ?? ""] = raw === "true";
    else if (/^-?\d+(\.\d+)?$/.test(raw)) meta[m[1] ?? ""] = Number(raw);
    else meta[m[1] ?? ""] = raw; // 非标量：原样保留（渲染时再转义）
  }
  meta[key] = value;
  // 重写头部：第一行 `Table name [` + 规范 metadata + `] {`
  const entries = metaEntries(meta);
  const newHeader: string[] = [`Table ${found.header} [`];
  entries.forEach(([k, v], i) => newHeader.push(`  ${k}: ${renderMetaValue(v)}${i < entries.length - 1 ? "," : ""}`));
  newHeader.push("] {");
  lines.splice(found.start, headerEnd - found.start + 1, ...newHeader);
  return { text: lines.join("\n"), ok: true };
}

/**
 * 字段级 metadata 键写回：定位块内字段行，重写其单行 `[...]`。
 * shortcut: 字段括号必须是单行（多行字段括号显式报错，让 Agent 改走 upsert_table）。
 */
export function patchFieldMetadata(
  text: string, table: string, field: string, key: string, value: string | number | boolean
): PatchResult {
  const fieldStart = findTableBlock(text, table);
  if (!fieldStart) return { text, ok: false, error: `表中不存在 Table ${table}` };
  const found = fieldStart;
  const lines = text.split("\n");
  for (let i = found.start + 1; i < found.end; i++) {
    const line = lines[i] ?? "";
    const indent = /^\s*/.exec(line)?.[0] ?? "";
    const identifier = parseQualifiedIdentifier(line, indent.length);
    if (!identifier || identifier.parts.length !== 1 || identifier.parts[0] !== field) continue;
    const rest = line.slice(identifier.end);
    const m = /^(\s+)([^[]*?)\s*(?:\[(.*)\])?\s*$/.exec(rest);
    if (!m) return { text, ok: false, error: `字段 ${table}.${field} 行形状无法识别` };
    if (line.includes("[") && !line.trimEnd().endsWith("]"))
      return { text, ok: false, error: `字段 ${table}.${field} 的括号是多行形态，请改用 govio_upsert_table 整表重写` };
    const [, , ftype = "", bracket] = m;
    const fname = identifier.raw;
    const parts: string[] = bracket ? splitBracket(bracket ?? "") : [];
    const structural: string[] = [];
    const meta: Record<string, string | number | boolean> = {};
    for (const p of parts) {
      const kv = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.+)$/.exec(p.trim());
      if (kv && !["pk", "increment"].includes(kv[1] ?? "") && !(kv[1] === "not null")) {
        const raw = (kv[2] ?? "").trim();
        meta[kv[1] ?? ""] = parseMetaLiteral(raw);
      } else structural.push(p.trim());
    }
    // `not null` 含空格，上面的 kv 正则匹配不到它，会落进 structural —— 正确
    meta[key] = value;
    const all = [...structural];
    for (const [k, v] of metaEntries(meta)) all.push(`${k}: ${renderMetaValue(v)}`);
    lines[i] = all.length > 0 ? `${indent}${fname} ${ftype.trim()} [${all.join(", ")}]` : `${indent}${fname} ${ftype.trim()}`;
    return { text: lines.join("\n"), ok: true };
  }
  return { text, ok: false, error: `Table ${table} 中不存在字段 ${field}` };
}

function splitBracket(bracket: string): string[] {
  // 顶层逗号切分（metadata 值里的逗号在引号内，不切）
  const out: string[] = [];
  let cur = "";
  let inStr = false;
  for (const ch of bracket) {
    if (ch === '"' && !inStr) { inStr = true; cur += ch; continue; }
    if (ch === '"' && inStr) { inStr = false; cur += ch; continue; }
    if (ch === "," && !inStr) { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

function parseMetaLiteral(raw: string): string | number | boolean {
  if (raw.startsWith("\"") && raw.endsWith("\"")) return raw.slice(1, -1).replace(/\\"/g, "\"").replace(/\\\\/g, "\\");
  if (raw === "true" || raw === "false") return raw === "true";
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

/** upsert Ref 行：忽略空格与复合列逗号差异；已存在同形则不重复追加。 */
export function upsertRefLine(text: string, spec: RefSpec): UpsertResult {
  const line = renderRefLine(spec);
  const norm = (s: string): string => s.trim().replace(/\s+/g, " ").replace(/\s*,\s*/g, ",").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")");
  const existing = text.split("\n").some((l) => /^Ref:/.test(l) && norm(l) === norm(line));
  if (existing) return { text, created: false };
  const sep = text.length === 0 || text.endsWith("\n") ? "" : "\n";
  return { text: `${text}${sep}${line}\n`, created: true };
}

/** 渲染后的块 → parse 校验用：从 model JSON 里取表（测试 round-trip 断言用） */
export function tableFromJson(json: { schemas?: { tables?: TableJson[] }[] }, name: string): TableJson | undefined {
  return (json.schemas ?? []).flatMap((s) => s.tables ?? []).find((t) => t.name === name);
}

/**
 * DSL 对象变更（Agent 工具提案的「语义载荷」）：客户端 Apply 时在**当前 buffer** 上重放，
 * 而不是用提案时的整文件快照覆盖——否则多个提案基于同一旧版本时，后 Apply 的会冲掉
 * 先 Apply 的其他表的修改。服务端工具渲染校验与客户端 Apply 共用这一份实现。
 */
export type DslOp =
  | { kind: "upsert_table"; table: TableSpec; refs?: RefSpec[]; uses?: string[] }
  | { kind: "upsert_refs"; refs: RefSpec[]; uses?: string[] }
  | { kind: "upsert_use"; spec: string }
  | {
      kind: "set_metadata";
      target: "table" | "field";
      table: string;
      field?: string;
      key: string;
      value: string | number | boolean;
    }
  | { kind: "remove_table"; table: string };

export type ApplyOpResult =
  | { ok: true; text: string; refsRemoved?: number }
  | { ok: false; error: string };

export function applyDslOp(text: string, op: DslOp): ApplyOpResult {
  try {
    switch (op.kind) {
      case "upsert_table": {
        let out = text;
        for (const spec of op.uses ?? []) out = upsertUseImport(out, spec).text;
        out = upsertTableBlock(out, op.table).text;
        for (const ref of op.refs ?? []) out = upsertRefLine(out, ref).text;
        return { ok: true, text: out };
      }
      case "upsert_refs": {
        let out = text;
        for (const spec of op.uses ?? []) out = upsertUseImport(out, spec).text;
        for (const ref of op.refs) out = upsertRefLine(out, ref).text;
        return { ok: true, text: out };
      }
      case "upsert_use": {
        const r = upsertUseImport(text, op.spec);
        return { ok: true, text: r.text };
      }
      case "set_metadata": {
        const r = op.target === "table"
          ? patchTableMetadata(text, op.table, op.key, op.value)
          : patchFieldMetadata(text, op.table, op.field ?? "", op.key, op.value);
        return r.ok ? { ok: true, text: r.text } : { ok: false, error: r.error ?? "metadata 修改失败" };
      }
      case "remove_table": {
        const r = removeTableBlock(text, op.table);
        if (!r.removed) return { ok: false, error: `Table ${op.table} 不存在，无法删除` };
        return { ok: true, text: r.text, refsRemoved: r.refsRemoved };
      }
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export type { FieldJson };