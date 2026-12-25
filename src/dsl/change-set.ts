/**
 * ChangeSet（DSL diff / G2，M3 前置件）。
 *
 * 用途：GV-013「已发布模型被改却无变更单」的判据来源（spec D13 / C5 变更承诺）。
 * 约束（A1 确定性纪律）：
 *   · **纯函数**：不读 git、不读文件、不读时钟、不写盘；输入是两份 model JSON；
 *   · 输出**确定排序**（kind → target → detail），同一对输入两次 diff 字节一致；
 *   · 只比**声明结构**（表/列/键/类型/metadata/关系），不比导出物、不比注释排版。
 *
 * 降级（D28）：任一侧缺失 → 返回 `available: false` 的 ChangeSet，由 GV-013 降 unknown，
 * 不猜「有没有改过」。
 */
import type { ModelJson, TableJson, RefJson } from "./parse.ts";

/** 变更类型（足够 GV-013 与证据包 10-执行的 ChangeSet 列表使用） */
export type ChangeKind =
  | "table.added"
  | "table.removed"
  | "field.added"
  | "field.removed"
  | "field.type_changed"
  | "field.key_changed"
  | "field.nullability_changed"
  | "metadata.changed"
  | "ref.added"
  | "ref.removed";

export interface ChangeEntry {
  kind: ChangeKind;
  /** `schema.table` 或 `schema.table.field`，ref 用端点签名 */
  target: string;
  /** 人可读的前后值（确定性文本） */
  detail: string;
}

export interface ChangeSet {
  /** false = 有一侧不存在（无基线），判据应降 unknown */
  available: boolean;
  /** 基线标签（如 `published:1.2` / 文件路径） */
  base: string;
  target: string;
  entries: ChangeEntry[];
}

interface Meta {
  value?: unknown;
  type?: string;
}

const s = (v: unknown): string => (v === undefined || v === null ? "" : String(v));

/** 表在 model JSON 里的稳定键：`schema.table`（schema 缺省 public，与 model-index 同口径） */
function tableKey(schema: string, t: TableJson): string {
  return `${schema}.${t.name}`;
}

/** metadata 归一成 `k=v` 的排序列表（只比值，不比 DBML 的 token） */
function metaPairs(m: Record<string, Meta> | undefined): string[] {
  return Object.keys(m ?? {})
    .sort()
    .map((k) => `${k}=${s((m ?? {})[k]?.value)}`);
}

function fdsOf(t: TableJson): string {
  const raw = t.metadata?.dependencies?.value;
  if (typeof raw !== "string" || raw.length === 0) return "";
  // 只做「声明文本是否变化」的比对；解码依赖由规则侧处理（避免重复实现）
  return raw.split(",").map((x) => x.trim()).filter(Boolean).sort().join(",");
}

/** 关系签名：端点（表+列+基数）排序后拼接；与 ref 的声明顺序无关 */
function refSig(ref: RefJson): string {
  const ends = (ref.endpoints ?? [])
    .map((e) => `${s(e.tableName)}(${[...(e.fieldNames ?? [])].sort().join("+")})${e.relation ?? ""}`)
    .sort();
  return ends.join("|");
}

function keySig(t: TableJson): string {
  const pk: string[] = [];
  const unique: string[] = [];
  for (const f of t.fields ?? []) {
    if (f.pk === true) pk.push(f.name);
    if (f.unique === true) unique.push(f.name);
  }
  for (const raw of t.indexes ?? []) {
    if (typeof raw !== "object" || raw === null) continue;
    const ix = raw as { pk?: unknown; unique?: unknown; columns?: unknown };
    if (!Array.isArray(ix.columns)) continue;
    const cols = ix.columns
      .map((c) => (typeof c === "object" && c !== null ? (c as { value?: unknown }).value : undefined))
      .filter((v): v is string => typeof v === "string");
    if (ix.pk === true) pk.push(...cols);
    if (ix.unique === true) unique.push(...cols);
  }
  // 复合键顺序在唯一性语义上与顺序无关，但「改 BK 顺序」应报变更 → 用 `+` 连接保序
  return `pk:${pk.sort().join("+")};unique:${unique.sort().join("+")}`;
}

function tablesByKey(model: ModelJson | undefined): Map<string, { schema: string; table: TableJson }> {
  const out = new Map<string, { schema: string; table: TableJson }>();
  for (const schema of model?.schemas ?? []) {
    const sName = typeof schema.name === "string" && schema.name.length > 0 ? schema.name : "public";
    for (const table of schema.tables ?? []) out.set(tableKey(sName, table), { schema: sName, table });
  }
  return out;
}

function refCounts(model: ModelJson | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const schema of model?.schemas ?? [])
    for (const ref of schema.refs ?? []) {
      const sig = refSig(ref);
      out.set(sig, (out.get(sig) ?? 0) + 1);
    }
  return out;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 类型的人可读形式。实测（F9）：`type_name` 自带参数（`varchar(32)`），`args` 是同一份信息 ——
 * 直接拼会得到 `varchar(10)(10)`，所以名字里已有括号就不再加 args。
 */
function typeDisplay(t: { type_name?: string; args?: string | null } | undefined): string {
  const name = s(t?.type_name);
  const args = s(t?.args);
  return args.length > 0 && !name.includes("(") ? `${name}(${args})` : name;
}

/**
 * 两份 model JSON 的结构性 diff（纯函数）。
 * `baseLabel/targetLabel` 只进输出文本，不参与判定；缺省为空串（不引入时间/版本猜测）。
 */
export function diffModels(
  base: ModelJson | undefined,
  target: ModelJson | undefined,
  labels: { base?: string; target?: string } = {}
): ChangeSet {
  const meta = { base: labels.base ?? "", target: labels.target ?? "" };
  if (!base || !target) return { available: false, ...meta, entries: [] };

  const bTables = tablesByKey(base);
  const tTables = tablesByKey(target);
  const entries: ChangeEntry[] = [];

  for (const key of [...bTables.keys()].sort()) {
    if (!tTables.has(key)) entries.push({ kind: "table.removed", target: key, detail: "表被删除" });
  }
  for (const key of [...tTables.keys()].sort()) {
    const next = tTables.get(key)!;
    const prev = bTables.get(key);
    if (!prev) {
      entries.push({ kind: "table.added", target: key, detail: "新增表" });
      continue;
    }
    const pt = prev.table;
    const nt = next.table;

    const prevFields = new Set((pt.fields ?? []).map((f) => f.name));
    const nextFields = new Set((nt.fields ?? []).map((f) => f.name));
    for (const name of [...prevFields].sort())
      if (!nextFields.has(name)) entries.push({ kind: "field.removed", target: `${key}.${name}`, detail: "列被删除" });
    for (const name of [...nextFields].sort())
      if (!prevFields.has(name)) entries.push({ kind: "field.added", target: `${key}.${name}`, detail: "新增列" });

    for (const nf of nt.fields ?? []) {
      const pf = (pt.fields ?? []).find((f) => f.name === nf.name);
      if (!pf) continue;
      const before = typeDisplay(pf.type);
      const after = typeDisplay(nf.type);
      if (before !== after)
        entries.push({ kind: "field.type_changed", target: `${key}.${nf.name}`, detail: `${before} → ${after}` });
      if ((pf.not_null === true) !== (nf.not_null === true))
        entries.push({
          kind: "field.nullability_changed",
          target: `${key}.${nf.name}`,
          detail: pf.not_null === true ? "NOT NULL → 可空" : "可空 → NOT NULL",
        });
      const prevMeta = metaPairs(pf.metadata as Record<string, Meta> | undefined);
      const nextMeta = metaPairs(nf.metadata as Record<string, Meta> | undefined);
      if (prevMeta.join("\n") !== nextMeta.join("\n"))
        entries.push({
          kind: "metadata.changed",
          target: `${key}.${nf.name}`,
          detail: `${prevMeta.length} 项 → ${nextMeta.length} 项`,
        });
    }

    if (keySig(pt) !== keySig(nt))
      entries.push({ kind: "field.key_changed", target: key, detail: `${keySig(pt)} → ${keySig(nt)}` });
    const pMeta = metaPairs(pt.metadata as Record<string, Meta> | undefined);
    const nMeta = metaPairs(nt.metadata as Record<string, Meta> | undefined);
    if (pMeta.join("\n") !== nMeta.join("\n"))
      entries.push({ kind: "metadata.changed", target: key, detail: `${pMeta.length} 项 → ${nMeta.length} 项` });
    if (fdsOf(pt) !== fdsOf(nt))
      entries.push({ kind: "metadata.changed", target: `${key}.dependencies`, detail: "FD 声明变化" });
  }

  const bRefs = refCounts(base);
  const tRefs = refCounts(target);
  for (const [sig, n] of [...bRefs.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const m = tRefs.get(sig) ?? 0;
    for (let i = m; i < n; i++) entries.push({ kind: "ref.removed", target: sig, detail: "关系被删除" });
  }
  for (const [sig, n] of [...tRefs.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const m = bRefs.get(sig) ?? 0;
    for (let i = m; i < n; i++) entries.push({ kind: "ref.added", target: sig, detail: "新增关系" });
  }

  entries.sort((a, b) => cmp(a.kind, b.kind) || cmp(a.target, b.target) || cmp(a.detail, b.detail));
  return { available: true, ...meta, entries };
}

/** 无变更（基线存在且 entries 为空） */
export function isUnchanged(cs: ChangeSet): boolean {
  return cs.available && cs.entries.length === 0;
}

/** ChangeSet 的确定性文本（证据包 10-执行 / PR 描述用） */
export function renderChangeSet(cs: ChangeSet): string {
  if (!cs.available) return `变更单：无法计算（缺基线${cs.base ? `：${cs.base}` : ""}）`;
  if (cs.entries.length === 0) return `变更单：无结构变化（${cs.base || "基线"} → ${cs.target || "当前"}）`;
  const lines = cs.entries.map((e) => `- [${e.kind}] ${e.target}：${e.detail}`);
  return [`变更单：${cs.base || "基线"} → ${cs.target || "当前"}（${cs.entries.length} 项）`, ...lines].join("\n");
}

/** 供规则使用：一份模型里是否声明了某种结构变更（GV-013 只看「有没有改」） */
export function changeSetSummary(cs: ChangeSet): { available: boolean; changed: boolean; count: number } {
  return { available: cs.available, changed: cs.available && cs.entries.length > 0, count: cs.entries.length };
}
