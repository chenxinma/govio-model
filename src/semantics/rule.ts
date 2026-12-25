/**
 * 规则引擎内核（M2）。
 *
 * 三条不可让步的纪律（spec §5、清单 §0）：
 *   1. **三态**：consistent / conflict / unknown。证据不足一律 unknown，
 *      **宁可 unknown 不误报**；禁止同义词典式启发式猜测。
 *   2. **确定性**：纯函数、无时钟、无随机、无 Map 迭代序依赖。
 *      同一输入 → 同一字节输出（A1）。排序键固定 severity → code → path → line → column。
 *   3. **配置驱动（D30）**：引擎不认死码号。规则从 `checks.default.yaml` 的
 *      enabled 集合加载，按 `needs` 决定能否在当前时机跑、缺输入时降 unknown（D28）。
 *
 * 一条规则 = 一个纯函数 + 一条配置登记 + 一对夹具（bad/good），三件同 PR（路线图 §5）。
 */
import type { ModelJson, RefJson, TableJson, FieldJson } from "../dsl/parse.ts";
import type { PositionIndex } from "../dsl/positions.ts";
import type { Finding, Severity } from "../dsl/types.ts";
import { compareFindings } from "../dsl/types.ts";
import type { CheckDef, Needs } from "./checks.ts";
import type { ModelManifest } from "../project/manifest.ts";
import type { NamingPack } from "./naming-pack.ts";
import type { ReverseSnapshot } from "../reverse/pipeline.ts";

/** 三态判定结果 */
export type TriState = "consistent" | "conflict" | "unknown";

/** 规则作用域：决定引擎把什么喂给它、以及默认定位在哪一层 */
export type RuleScope = "model" | "table" | "field" | "ref";

/** 外部输入快照（Tier-1/2）；缺失时相关规则降 unknown，不抛（D28） */
export interface Materials {
  /** T1 业务流程清单 */
  processes?: { process_id: string; name: string; domain?: string }[];
  /** T2 术语表 */
  terms?: { term_id: string; name: string; definition?: string; synonyms?: string[] }[];
  /** T3 指标/KPI 清单 */
  metrics?: { metric_code: string; name: string; process_id?: string }[];
  /** T4 归属表 */
  stewards?: { domain: string; owner?: string; steward?: string; custodian?: string }[];
  /**
   * 统计素材（Tier-1，`needs: [dsl, stats]`）：行数量级 + 高频查询模式。
   * PH-003（缺索引，要查询模式）与 PH-004（大表无分区，要行数量级）用它；
   * 缺失时这两条被引擎 skip 成 unknown（D28，不猜）。
   */
  stats?: {
    tables?: { table: string; rows?: number; query_columns?: string[] }[];
  };
}

export interface TdsSnapshot {
  standards?: { standard_id: string; name?: string; definition?: string; allowed_values?: string[] }[];
  rules?: { rule_id: string; table?: string; column?: string; type?: string; threshold?: unknown }[];
  results?: { rule_id: string; pass_rate?: number }[];
  tickets?: { ticket_id: string; rule_id?: string; owner?: string; closed_at?: string }[];
  /** 拉取时间：证据可复现（R17） */
  fetched_at?: string;
}

export interface RuleInput {
  manifest: ModelManifest;
  model: ModelJson;
  positions: PositionIndex;
  namingPack: NamingPack;
  /** 当前规则的 yaml params（D30：阈值唯一真源在 checks.default.yaml） */
  params?: Record<string, unknown>;
  /** 缺省 = 不可用；规则必须显式判 undefined 并降 unknown */
  materials?: Materials;
  tds?: TdsSnapshot;
  graph?: { standards?: string[]; metrics?: string[]; terms?: string[]; tables?: string[] };
  /**
   * 逆向快照（RV 组输入）：类型归一前后值 / 提议区 / 源表登记。
   * 缺省 = 没做逆向（`needs: [reverse]` 的规则被引擎降 unknown，D28）。
   */
  reverse?: ReverseSnapshot;
}

/** 定位（可选）：缺省时用引擎按 scope 给的锚点 */
export interface RuleAt {
  path?: string;
  line?: number;
  column?: number;
}

/** 规则产出的 finding：消息 + （可选）定位 + （可选）finding 级 severity */
export interface RuleFinding extends RuleAt {
  message: string;
  severity?: Severity;
}

/** 单条规则的判定结果 */
export interface RuleResult {
  state: TriState;
  /** conflict / unknown 时产出的 findings；consistent 时为空 */
  findings: RuleFinding[];
  /**
   * 覆盖配置里的 severity。一条规则的 findings 天然同 severity ——
   * 需要不同 severity 就该拆成两条规则，否则门槛的双口径呈报会对不上。
   */
  severity?: Severity;
}

/** 已归一的 metadata（值只可能是 string/number/bool，见 F2） */
export type MetaMap = Record<string, { value: string | number | boolean; type: string }>;

interface MetaAccessors {
  meta: MetaMap;
  get(key: string): string | number | boolean | undefined;
  str(key: string): string | undefined;
  bool(key: string): boolean | undefined;
}

/** 表级规则上下文 */
export interface TableCtx extends RuleInput, MetaAccessors {
  table: TableJson;
}

/** 字段级规则上下文（表级信息同时可得） */
export interface FieldCtx extends TableCtx {
  field: FieldJson;
  fmeta: MetaMap;
  fget(key: string): string | number | boolean | undefined;
  fstr(key: string): string | undefined;
  fbool(key: string): boolean | undefined;
  /** 字段类型名（已折小写 —— 类型归一 pass 之后） */
  typeName: string;
  /** 类型参数：varchar(32) → "32"，decimal(18,2) → "18,2" */
  typeArgs: string | undefined;
}

/** 关系级规则上下文 */
export interface RefCtx extends RuleInput {
  ref: RefJson;
  index: number;
  ends: { table?: string; fields: string[]; relation?: string }[];
  rmeta: MetaMap;
  rget(key: string): string | number | boolean | undefined;
  rstr(key: string): string | undefined;
}

/** 模型级规则上下文 */
export interface ModelCtx extends RuleInput {
  tables: TableJson[];
  refs: RefJson[];
  table(name: string): TableJson | undefined;
}

/** 规则定义：注册表的唯一形状 */
export interface RuleDefinition {
  /** 必须与 checks.default.yaml 里的码号一致（verify:catalog 守） */
  code: string;
  scope: RuleScope;
  /**
   * 纯函数。**不得**读时钟、随机、环境变量、全局可变状态。
   * 抛错视为实现缺陷（引擎捕获并转成 error finding，不让一条规则炸掉整轮校验）。
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 各 scope 的 ctx 形状不同，注册表统一存
  run: (ctx: any) => RuleResult;
}

/** 规则注册表：code → 定义 */
export type RuleRegistry = ReadonlyMap<string, RuleDefinition>;

// ---- 构造结果的助手（让规则体保持短小）----

/** 通过：无 finding */
export const ok = (): RuleResult => ({ state: "consistent", findings: [] });

/** 违规：产出 finding。`at` 省略时用引擎按 scope 给的锚点 */
export function violation(message: string, at?: RuleAt, severity?: Severity): RuleResult {
  return {
    state: "conflict",
    findings: [{ message, ...at, ...(severity ? { severity } : {}) }],
  };
}

/** 证据不足：降 unknown，进人工确认清单，不阻塞（清单 §0 三态通则） */
export function unknown(message: string, at?: RuleAt): RuleResult {
  return { state: "unknown", findings: [{ message, ...at, severity: "unknown" }] };
}

/**
 * 证据不足但不另出 finding：状态记 unknown，可见的 unknown 由专门的规则报（如 N3-014 统一报 FD 未声明）。
 * 用于「同一缺口已被另一条规则报过」的从规则，避免一条缺口刷出三条 unknown。
 */
export function unknownSilent(): RuleResult {
  return { state: "unknown", findings: [] };
}

// ---- yaml params 读取（阈值不在代码里写死，D30）----

export function paramNumber(ctx: RuleInput, key: string, dflt: number): number {
  const v = ctx.params?.[key];
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : dflt;
}

export function paramStrings(ctx: RuleInput, key: string): string[] {
  const v = ctx.params?.[key];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** 多条结果合并（模型级规则常在多对象上命中）：conflict > unknown > consistent */
export function violations(items: RuleResult[]): RuleResult {
  const findings = items.flatMap((r) => r.findings);
  if (findings.length === 0) return ok();
  // 修正：不能「非 conflict 就归 unknown」—— 全是 info 级提示时应仍为 consistent，
  // 否则一条 info 会把整条规则的状态拖成 unknown，污染 Scorecard 与人工确认清单
  const state: TriState = items.some((r) => r.state === "conflict")
    ? "conflict"
    : items.some((r) => r.state === "unknown")
      ? "unknown"
      : "consistent";
  return { state, findings };
}

/**
 * 仅提示（info）：不算违规、不进阻塞清单，但留痕供人看。
 * 用于「客观上存在差异但模型已正确消歧」这类情形（如 CM-005 两侧各自挂了 term_id）。
 */
export function note(message: string, at?: RuleAt): RuleResult {
  return { state: "consistent", findings: [{ message, ...at, severity: "info" }] };
}

// ---- 引擎 ----

export interface EngineOptions {
  /** 只跑 needs 被满足的规则；缺省 = 只跑 `needs: [dsl]`（编辑时防抖，D28） */
  available?: readonly Needs[];
  /** 规则抛错时是否继续（默认 true：一条规则炸不该毁掉整轮） */
  continueOnError?: boolean;
}

export interface EngineReport {
  findings: Finding[];
  /** 逐条规则的判定状态，供 Scorecard 与说明书第 6 节用 */
  states: Record<string, TriState>;
  /** 因缺输入而跳过的规则（降 unknown，不是漏跑） */
  skipped: { code: string; missing: Needs[] }[];
  /** 已启用但尚未实现的规则（M2 推进看板） */
  unimplemented: string[];
  /** 规则抛错的记录（实现缺陷，必须暴露） */
  errors: { code: string; message: string }[];
}

const DEFAULT_AVAILABLE: readonly Needs[] = ["dsl"];
interface Anchor { path: string; line: number; column: number }

/** 规则所需的 needs 中，当前上下文满足不了的部分 */
export function canRun(def: CheckDef, available: readonly Needs[]): Needs[] {
  return def.needs.filter((n) => !available.includes(n));
}

// F7：JSON 导出无表/字段级 token，定位一律走 PositionIndex 旁路
function tableAnchor(input: RuleInput, name: string): Anchor {
  const p = input.positions.table(name) ?? input.positions.schema() ?? input.positions.fallback(input.manifest.inputs.entry);
  return { path: p.path, line: p.line, column: p.column };
}
function fieldAnchor(input: RuleInput, table: string, field: string): Anchor {
  const p = input.positions.field(table, field) ?? input.positions.table(table) ?? input.positions.fallback(input.manifest.inputs.entry);
  return { path: p.path, line: p.line, column: p.column };
}
function refAnchor(input: RuleInput, index: number): Anchor {
  const p = input.positions.ref(index) ?? input.positions.schema() ?? input.positions.fallback(input.manifest.inputs.entry);
  return { path: p.path, line: p.line, column: p.column };
}
function modelAnchor(input: RuleInput): Anchor {
  const p = input.positions.schema() ?? input.positions.fallback(input.manifest.inputs.entry);
  return { path: p.path, line: p.line, column: p.column };
}

/** DBML 的 metadata 原始形状 → 归一 MetaMap（丢掉值类型不合 F2 的条目） */
export function metaOf(raw: Record<string, { value?: unknown; type?: string }> | undefined): MetaMap {
  const out: MetaMap = {};
  for (const [k, v] of Object.entries(raw ?? {})) {
    const value = v?.value;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      out[k] = { value, type: typeof v?.type === "string" ? v.type : typeof value };
  }
  return out;
}

function accessors(meta: MetaMap) {
  const get = (key: string) => meta[key]?.value;
  return {
    meta,
    get,
    str: (key: string) => {
      const v = get(key);
      return typeof v === "string" ? v : v === undefined ? undefined : String(v);
    },
    bool: (key: string) => {
      const v = get(key);
      return typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : undefined;
    },
  };
}

/** 状态合并：conflict 最严，其次 unknown，最后 consistent */
function mergeState(prev: TriState | undefined, next: TriState): TriState {
  if (prev === "conflict" || next === "conflict") return "conflict";
  if (prev === "unknown" || next === "unknown") return "unknown";
  return "consistent";
}

/**
 * 跑一轮校验。
 *
 * 引擎职责：选规则（enabled + needs 可满足）→ 按 scope 分发 → 收集 findings →
 * 补 code/severity/source → **全局确定排序**。规则本身只管判一件事。
 */
export function runRules(
  registry: RuleRegistry,
  checks: CheckDef[],
  input: RuleInput,
  opts: EngineOptions = {}
): EngineReport {
  const available = opts.available ?? DEFAULT_AVAILABLE;
  const continueOnError = opts.continueOnError ?? true;

  const findings: Finding[] = [];
  const states: Record<string, TriState> = {};
  const skipped: { code: string; missing: Needs[] }[] = [];
  const unimplemented: string[] = [];
  const errors: { code: string; message: string }[] = [];

  const enabled = checks.filter((c) => c.enabled);
  const schemas = input.model.schemas ?? [];
  const tables = schemas.flatMap((s) => s.tables ?? []);
  const refs = schemas.flatMap((s) => s.refs ?? []);

  const push = (res: RuleResult, anchor: Anchor, def: CheckDef) => {
    states[def.code] = mergeState(states[def.code], res.state);
    for (const f of res.findings) {
      findings.push({
        code: def.code,
        severity: f.severity ?? res.severity ?? def.severity,
        path: f.path ?? anchor.path,
        line: f.line ?? anchor.line,
        column: f.column ?? anchor.column,
        message: f.message,
        source: "rule",
      });
    }
  };

  for (const def of enabled) {
    const missing = canRun(def, available);
    if (missing.length > 0) {
      skipped.push({ code: def.code, missing });
      states[def.code] = "unknown";
      continue;
    }
    const rule = registry.get(def.code);
    if (!rule) {
      unimplemented.push(def.code);
      continue;
    }

    try {
      switch (rule.scope) {
        case "model": {
          const ctx: ModelCtx = {
            ...input,
            params: def.params,
            tables,
            refs,
            table: (name: string) => tables.find((t) => t.name === name),
          };
          push(rule.run(ctx), modelAnchor(input), def);
          break;
        }
        case "table": {
          let sawAny = false;
          for (const table of tables) {
            sawAny = true;
            const ctx: TableCtx = { ...input, params: def.params, table, ...accessors(metaOf(table.metadata)) };
            push(rule.run(ctx), tableAnchor(input, table.name), def);
          }
          if (!sawAny) states[def.code] = mergeState(states[def.code], "consistent");
          break;
        }
        case "field": {
          for (const table of tables) {
            const tAcc = accessors(metaOf(table.metadata));
            for (const field of table.fields ?? []) {
              const fAcc = accessors(metaOf(field.metadata));
              const ctx: FieldCtx = {
                ...input,
                params: def.params,
                table,
                field,
                ...tAcc,
                fmeta: fAcc.meta,
                fget: fAcc.get,
                fstr: fAcc.str,
                fbool: fAcc.bool,
                typeName: (field.type?.type_name ?? "").toLowerCase(),
                typeArgs: field.type?.args ?? undefined,
              };
              push(rule.run(ctx), fieldAnchor(input, table.name, field.name), def);
            }
          }
          states[def.code] = mergeState(states[def.code], "consistent");
          break;
        }
        case "ref": {
          refs.forEach((ref, index) => {
            const rAcc = accessors(metaOf(ref.metadata));
            const ctx: RefCtx = {
              ...input,
              params: def.params,
              ref,
              index,
              ends: (ref.endpoints ?? []).map((e) => ({
                ...(e.tableName !== undefined ? { table: e.tableName } : {}),
                fields: e.fieldNames ?? [],
                ...(e.relation !== undefined ? { relation: e.relation } : {}),
              })),
              rmeta: rAcc.meta,
              rget: rAcc.get,
              rstr: rAcc.str,
            };
            push(rule.run(ctx), refAnchor(input, index), def);
          });
          states[def.code] = mergeState(states[def.code], "consistent");
          break;
        }
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      errors.push({ code: def.code, message });
      findings.push({
        code: def.code,
        severity: "error",
        path: input.manifest.inputs.entry,
        line: 1,
        column: 1,
        message: `规则 ${def.code} 执行异常（实现缺陷，不是模型问题）：${message}`,
        source: "rule",
      });
      if (!continueOnError) throw e;
    }
  }

  findings.sort(compareFindings);
  unimplemented.sort();
  skipped.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { findings, states, skipped, unimplemented, errors };
}

/** 门槛判定（D17 修订）：一期唯一门槛 = error 级 findings = 0 */
export interface GateVerdict {
  /** 是否可进入 approved */
  pass: boolean;
  /** 阻塞清单（说明书第 11 节 + PR 评论） */
  blocking: Finding[];
  /** 仅参考模式（gate.mode = reference_only）下 pass 恒为 true，但必须留痕（SC-004） */
  referenceOnly: boolean;
}

export function evaluateGate(findings: Finding[], manifest: ModelManifest): GateVerdict {
  const referenceOnly = manifest.gate.mode === "reference_only";
  const blocking = findings.filter((f) => manifest.gate.block_on.includes(f.severity));
  return { pass: referenceOnly || blocking.length === 0, blocking, referenceOnly };
}
