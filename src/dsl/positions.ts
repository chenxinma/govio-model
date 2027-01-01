/**
 * 位置索引（F7）。
 *
 * 契约事实（M1 实测 @dbml/core 13.1.1）：
 *   - **JSON 导出**（`ModelExporter.export(db,'json')`）里 `table.token` / `field.token` **全是 null**，
 *     只有 metadata 条目自带 token；
 *   - **database 对象**上 `schema.token` / `table.token` / `field.token` / `ref.token` 齐全，
 *     形状 `{start:{offset,line,column}, end:{...}, filepath:{root,segments}}`。
 *
 * 为什么这件事要紧：一期最值钱的一批检查是**缺失型**的（GL-002 缺定义、GV-001 缺 owner、
 * DQ-001 列无质量规则、GV-010 缺保留期……）。缺失就意味着**没有 metadata 条目**，
 * 也就没有 token 可借 —— 若只依赖 JSON 导出，这些 finding 全都定位不到行列，
 * A5（诊断钉到节点）与 A7（`path:line:code:message` PR 行内评论）直接失效。
 *
 * 因此模型表示分两份，来自同一次 parse：
 *   · **model JSON**（`parse.ts` 的 ModelJson）—— 可序列化、确定性、可缓存，作为规则引擎的输入
 *   · **PositionIndex**（本模块）—— 从 database 对象抽出的定位旁路，只读、不可序列化
 */
import { createSourcePathContext, normalizeSourcePath, sourcePathFromToken } from "./parse.ts";
import type { DbmlFilepath, SourcePathContext } from "./parse.ts";

export interface Position {
  path: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
}

interface RawToken {
  start?: { offset?: number; line?: number; column?: number };
  end?: { offset?: number; line?: number; column?: number };
  filepath?: DbmlFilepath;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function toPosition(token: unknown, fallbackPath: string, context: SourcePathContext): Position | undefined {
  if (!isRecord(token)) return undefined;
  const start = isRecord(token.start) ? token.start : undefined;
  if (!start || typeof start.line !== "number") return undefined;
  const end = isRecord(token.end) ? token.end : undefined;
  return {
    path: sourcePathFromToken(token.filepath as DbmlFilepath | undefined, fallbackPath, context),
    line: start.line,
    column: typeof start.column === "number" ? start.column : 1,
    ...(end && typeof end.line === "number" ? { endLine: end.line } : {}),
    ...(end && typeof end.column === "number" ? { endColumn: end.column } : {}),
  };
}

/** 表内字段的位置索引：字段名 → Position */
export type FieldPositions = ReadonlyMap<string, Position>;

export interface PositionIndex {
  /** 表名 → 位置（表名在单 schema 工程内唯一；跨 schema 用 `schema.table`） */
  table(name: string): Position | undefined;
  /** 表名 → 该表全部字段的位置 */
  fields(table: string): FieldPositions | undefined;
  /** 便捷：直接取某字段位置 */
  field(table: string, field: string): Position | undefined;
  /** ref 的位置（按解析顺序的序号；DBML 的 ref 无名，只能用序号 + endpoints 认） */
  ref(index: number): Position | undefined;
  /** schema 级位置（工程级 finding 的兜底定位） */
  schema(index?: number): Position | undefined;
  /** 全部表名（已排序，确定性纪律） */
  tableNames(): string[];
  /** ref 总数 */
  refCount(): number;
  /** 找不到精确位置时的兜底（文件级 finding 用） */
  fallback(path: string): Position;
}

/**
 * 从 database 对象抽位置索引。
 *
 * **只读**：不改 database，也不持有它的引用之外的东西（抽出的是纯数据），
 * 因此索引可以自由缓存、传递，不受 database 可变性影响。
 */
export function buildPositions(
  database: unknown,
  entryPath = "<unknown>",
  context: SourcePathContext = createSourcePathContext(entryPath)
): PositionIndex {
  const fallbackPath = normalizeSourcePath(entryPath);
  const tables = new Map<string, Position>();
  const fieldsByTable = new Map<string, Map<string, Position>>();
  const refs: Position[] = [];
  const schemas: Position[] = [];

  if (isRecord(database) && Array.isArray(database.schemas)) {
    database.schemas.forEach((rawSchema: unknown, si: number) => {
      if (!isRecord(rawSchema)) return;
      const sPos = toPosition(rawSchema.token, fallbackPath, context);
      if (sPos) schemas.push(sPos);

      const schemaName = typeof rawSchema.name === "string" && rawSchema.name ? rawSchema.name : undefined;

      if (Array.isArray(rawSchema.tables)) {
        for (const rawTable of rawSchema.tables) {
          if (!isRecord(rawTable)) continue;
          const name = typeof rawTable.name === "string" ? rawTable.name : undefined;
          if (!name) continue;
          const tPos = toPosition(rawTable.token, sPos?.path ?? fallbackPath, context) ?? sPos;
          if (tPos) {
            tables.set(name, tPos);
            if (schemaName && schemaName !== "public") tables.set(`${schemaName}.${name}`, tPos);
          }

          const fMap = new Map<string, Position>();
          if (Array.isArray(rawTable.fields)) {
            for (const rawField of rawTable.fields) {
              if (!isRecord(rawField)) continue;
              const fname = typeof rawField.name === "string" ? rawField.name : undefined;
              if (!fname) continue;
              const fPos = toPosition(rawField.token, tPos?.path ?? fallbackPath, context) ?? tPos;
              if (fPos) fMap.set(fname, fPos);
            }
          }
          fieldsByTable.set(name, fMap);
          if (schemaName && schemaName !== "public") fieldsByTable.set(`${schemaName}.${name}`, fMap);
        }
      }

      if (Array.isArray(rawSchema.refs)) {
        for (const rawRef of rawSchema.refs) {
          const rPos = isRecord(rawRef) ? toPosition(rawRef.token, sPos?.path ?? fallbackPath, context) ?? sPos : undefined;
          if (rPos) refs.push(rPos);
        }
      }
      void si;
    });
  }

  const sortedNames = [...tables.keys()].filter((n) => !n.includes(".")).sort();

  return {
    table: (name) => tables.get(name),
    fields: (table) => fieldsByTable.get(table),
    field: (table, field) => fieldsByTable.get(table)?.get(field),
    ref: (i) => refs[i],
    schema: (i = 0) => schemas[i],
    tableNames: () => sortedNames,
    refCount: () => refs.length,
    fallback: (path) => ({ path, line: 1, column: 1 }),
  };
}

/**
 * 画布要的可序列化定位子集（与 `shared/ws-protocol.ts` 的 `WSAnchors` 同形）。
 *
 * 放在 src 里是刻意的：**画布、`check` 桥、`verify:a5` 脚本必须用同一个转换**，
 * 否则「脚本断言通过、画布上跳错行」这类事故无法被发现。字段结构相同即可，不引入 shared 依赖。
 */
export interface AnchorPos {
  path: string;
  line: number;
  column: number;
  endLine?: number;
}

export interface AnchorSet {
  tables: Record<string, AnchorPos>;
  fields: Record<string, AnchorPos>;
  refs: AnchorPos[];
  /** 表名 → 块行范围（诊断钉节点 / DSL 行 → 节点反向定位） */
  ranges: Record<string, { path: string; startLine: number; endLine: number }>;
}

export function toAnchorSet(positions: PositionIndex): AnchorSet {
  const anchors: AnchorSet = { tables: {}, fields: {}, refs: [], ranges: {} };
  for (const name of positions.tableNames()) {
    const p = positions.table(name);
    if (!p) continue;
    anchors.tables[name] = {
      path: p.path,
      line: p.line,
      column: p.column,
      ...(p.endLine !== undefined ? { endLine: p.endLine } : {}),
    };
    anchors.ranges[name] = { path: p.path, startLine: p.line, endLine: p.endLine ?? p.line };
    for (const [fname, fp] of positions.fields(name) ?? []) {
      anchors.fields[`${name}.${fname}`] = { path: fp.path, line: fp.line, column: fp.column };
    }
  }
  for (let i = 0; i < positions.refCount(); i++) {
    const rp = positions.ref(i);
    if (rp) anchors.refs.push({ path: rp.path, line: rp.line, column: rp.column });
  }
  return anchors;
}
