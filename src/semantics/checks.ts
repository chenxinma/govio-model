/**
 * 规则集加载器（D30：规则配置化 / D24：码号以清单为唯一权威）。
 *
 * 两层配置：
 *   1. 产品默认 `src/semantics/checks.default.yaml` —— 由 scripts/gen-checks.mjs 从检查清单生成，
 *      登记全部 141 条（含 phase 2 的延后条目），随版本发布。
 *   2. 工程覆盖 `<模型工程>/checks.yaml` —— 企业可覆盖 severity/enabled/params，或追加自定义规则。
 *
 * 覆盖纪律（D30 + R13）：**放宽必须留痕**。把 error 降为 warn、或关掉一条规则，
 * 必须写 `reason` + `approved_by`，否则报 error 级 finding 拒绝加载 —— 门槛不能被悄悄放宽。
 * 说明书第 11 节要**双口径呈报**（默认 severity / 覆盖后 severity），故 CheckDef 保留 defaultSeverity。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import type { Finding, Severity } from "../dsl/types.ts";
import { SEVERITY_RANK } from "../dsl/types.ts";

/** 一条规则需要的外部输入；决定它属哪一 Tier、在哪个时机跑（D28） */
export type Needs =
  | "dsl" | "materials" | "tds" | "graph" | "reverse"
  | "stats" | "scorecard" | "human" | "config" | "datasource";

export const DEFAULT_CHECKS_PATH = "src/semantics/checks.default.yaml";
const DEFAULT_CHECKS_FILE = fileURLToPath(new URL("./checks.default.yaml", import.meta.url));

export interface CheckDef {
  code: string;
  group: string;
  title: string;
  criterion: string;
  /** 生效的 severity（可能被工程覆盖） */
  severity: Severity;
  /** 产品默认 severity —— 说明书第 11 节双口径呈报用（D30/R13） */
  defaultSeverity: Severity;
  /** true = 可机器判定；false = 需 Agent 草案 + 人裁决 */
  auto: boolean;
  phase: 1 | 2;
  enabled: boolean;
  defaultEnabled: boolean;
  needs: Needs[];
  hoberman: string[];
  params: Record<string, unknown>;
  fixture: string;
  /** 企业自定义规则（不在产品默认码表里） */
  custom?: boolean;
  /** 覆盖留痕 */
  override?: { reason: string; approved_by: string; changed: string[] };
}

export interface LoadedChecks {
  checks: CheckDef[];
  /** 加载期 findings（码号未知、覆盖缺留痕、yaml 形状非法等） */
  findings: Finding[];
  /** 产品默认码表的路径 */
  source: string;
}

const VALID_SEVERITY: readonly Severity[] = ["error", "warn", "info", "unknown"];
const VALID_NEEDS: readonly Needs[] = [
  "dsl", "materials", "tds", "graph", "reverse", "stats", "scorecard", "human", "config", "datasource",
];

function isRecord(v: unknown): v is Record<string, unknown> {
  // 注意：必须排除数组 —— YAML 顶层写成列表时，typeof [] === 'object'，
  // 不排除就会跳过形状校验（CFG-010 永远不报）
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v: unknown, dflt = ""): string {
  return typeof v === "string" ? v : dflt;
}
function listOf<T extends string>(v: unknown, valid: readonly T[]): T[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is T => typeof x === "string" && (valid as readonly string[]).includes(x));
}

function finding(code: string, severity: Severity, path: string, line: number, message: string): Finding {
  return { code, severity, path, line, column: 1, message, source: "rule" };
}

/** 把 yaml 里的一条 check 转成 CheckDef；形状非法则返回 null 并产出 finding */
function toCheckDef(raw: unknown, path: string, idx: number, out: Finding[]): CheckDef | null {
  if (!isRecord(raw)) {
    out.push(finding("CFG-001", "error", path, idx + 1, `第 ${idx + 1} 条规则不是对象`));
    return null;
  }
  const code = str(raw.code);
  // 组前缀 2–4 位：产品码表是 2 位（CM/N3/ST…），企业自定义规则允许更长（ENT/ENTX）
  if (!/^[A-Z][A-Z0-9]{1,3}-\d{3}$/.test(code)) {
    out.push(finding("CFG-002", "error", path, idx + 1, `码号非法或缺失：${JSON.stringify(raw.code)}（应为 2–4 位组前缀-三位序号，如 N3-005 / ENT-001）`));
    return null;
  }
  const severity = str(raw.severity) as Severity;
  if (!VALID_SEVERITY.includes(severity)) {
    out.push(finding("CFG-003", "error", path, idx + 1, `${code} 的 severity 非法：${JSON.stringify(raw.severity)}（应为 error/warn/info/unknown）`));
    return null;
  }
  const phaseRaw = raw.phase === 2 ? 2 : 1;
  const needs = listOf<Needs>(raw.needs, VALID_NEEDS);
  if (needs.length === 0) {
    out.push(finding("CFG-004", "warn", path, idx + 1, `${code} 的 needs 为空或含未知值，按 [dsl] 处理`));
    needs.push("dsl");
  }
  const enabledRaw = raw.enabled;
  const enabled = enabledRaw === undefined ? phaseRaw === 1 : enabledRaw === true;
  if (enabled && phaseRaw === 2) {
    out.push(finding("CFG-005", "warn", path, idx + 1, `${code} 标记 phase 2 但 enabled: true —— 以 enabled 为准`));
  }

  return {
    code,
    group: str(raw.group, code.split("-")[0]),
    title: str(raw.title),
    criterion: str(raw.criterion),
    severity,
    defaultSeverity: severity,
    // 严格布尔：生成器对「需 Agent 草案 + 人裁决」的条目写 auto: false，
    // 「需人参与」这个信息由 needs 里的 human 承载，不另立第三种取值
    auto: raw.auto === true || raw.auto === "true",
    phase: phaseRaw as 1 | 2,
    enabled,
    defaultEnabled: enabled,
    needs,
    hoberman: Array.isArray(raw.hoberman) ? raw.hoberman.filter((x): x is string => typeof x === "string") : [],
    params: isRecord(raw.params) ? { ...raw.params } : {},
    fixture: str(raw.fixture, `tests/fixtures/${code.split("-")[0]}/${code}`),
    ...(raw.custom === true ? { custom: true } : {}),
  };
}

type DefaultChecks = { checks: CheckDef[]; findings: Finding[] };
const defaultChecksCache = new Map<string, DefaultChecks>();

/** 测试用：清掉默认码表缓存 */
export function resetDefaultChecksCache(): void {
  defaultChecksCache.clear();
}

/** 读产品默认码表（模块级 memo：码表在一个进程生命周期里不变） */
export function loadDefaultChecks(file?: string): DefaultChecks {
  const source = file ?? DEFAULT_CHECKS_PATH;
  const diskPath = file ?? DEFAULT_CHECKS_FILE;
  const hit = defaultChecksCache.get(diskPath);
  if (hit) return hit;
  const loaded = doLoadDefaultChecks(source, diskPath);
  defaultChecksCache.set(diskPath, loaded);
  return loaded;
}

function doLoadDefaultChecks(source: string, diskPath: string): DefaultChecks {
  const findings: Finding[] = [];
  let doc: unknown;
  try {
    doc = parseYaml(readFileSync(diskPath, "utf8"));
  } catch (e) {
    findings.push(finding("CFG-000", "error", source, 1, `码表读取/解析失败：${e instanceof Error ? e.message : String(e)}`));
    return { checks: [], findings };
  }
  const list = isRecord(doc) && Array.isArray(doc.checks) ? doc.checks : null;
  if (!list) {
    findings.push(finding("CFG-000", "error", source, 1, "码表缺少 checks 列表"));
    return { checks: [], findings };
  }
  const checks: CheckDef[] = [];
  const seen = new Set<string>();
  list.forEach((raw, i) => {
    const def = toCheckDef(raw, source, i, findings);
    if (!def) return;
    if (seen.has(def.code)) {
      findings.push(finding("CFG-006", "error", source, i + 1, `码号重复：${def.code}`));
      return;
    }
    seen.add(def.code);
    checks.push(def);
  });
  // 确定性纪律：yaml 里的行序是清单的叙述顺序（N3 组就是 001,002,003,014,004…），
  // 加载后一律按码号重排，使 findings / 报告 / 快照与清单排版解耦。
  checks.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { checks, findings };
}

interface OverrideEntry {
  code?: unknown;
  severity?: unknown;
  enabled?: unknown;
  params?: unknown;
  reason?: unknown;
  approved_by?: unknown;
}

/**
 * 应用工程级覆盖。
 *
 * 放宽（error→更低、或 enabled true→false）**必须**带 reason + approved_by，否则报 error；
 * 收紧（warn→error、false→true）不需要留痕。未知码号报 error（D24：码号权威在清单）。
 */
export function applyOverrides(
  checks: CheckDef[],
  overrideDoc: unknown,
  path: string
): { checks: CheckDef[]; findings: Finding[] } {
  const findings: Finding[] = [];
  const byCode = new Map(checks.map((c) => [c.code, c]));
  const out = checks.map((c) => ({ ...c, params: { ...c.params } }));
  const outByCode = new Map(out.map((c) => [c.code, c]));

  if (overrideDoc === undefined || overrideDoc === null) return { checks: out, findings };
  if (!isRecord(overrideDoc)) {
    findings.push(finding("CFG-010", "error", path, 1, "工程 checks.yaml 顶层应是对象（overrides / custom）"));
    return { checks: out, findings };
  }

  const overrides = Array.isArray(overrideDoc.overrides) ? (overrideDoc.overrides as OverrideEntry[]) : [];
  if (overrideDoc.overrides !== undefined && !Array.isArray(overrideDoc.overrides))
    findings.push(finding("CFG-011", "error", path, 1, "overrides 应是列表"));

  overrides.forEach((o, i) => {
    const line = i + 1;
    if (!isRecord(o)) { findings.push(finding("CFG-012", "error", path, line, "覆盖项不是对象")); return; }
    const code = str(o.code);
    const target = outByCode.get(code);
    if (!target) {
      findings.push(finding("CFG-013", "error", path, line, `覆盖了未知码号 ${JSON.stringify(code)}（码号权威在检查清单，D24）；自定义规则请写在 custom 段`));
      return;
    }
    const changed: string[] = [];

    if (o.severity !== undefined) {
      const sev = str(o.severity) as Severity;
      if (!VALID_SEVERITY.includes(sev)) {
        findings.push(finding("CFG-014", "error", path, line, `${code} 覆盖的 severity 非法：${JSON.stringify(o.severity)}`));
      } else if (sev !== target.severity) {
        target.severity = sev;
        changed.push(`severity: ${target.defaultSeverity} → ${sev}`);
      }
    }
    if (o.enabled !== undefined) {
      const en = o.enabled === true || o.enabled === "true";
      if (en !== target.enabled) {
        target.enabled = en;
        changed.push(`enabled: ${target.defaultEnabled} → ${en}`);
      }
    }
    if (isRecord(o.params)) {
      for (const [k, v] of Object.entries(o.params)) {
        if (target.params[k] !== v) changed.push(`params.${k}: ${JSON.stringify(target.params[k])} → ${JSON.stringify(v)}`);
        target.params[k] = v;
      }
    }

    if (changed.length === 0) return;

    // 是否属于「放宽」：门槛变松（severity 降级 或 关规则）
    const loosened =
      (o.enabled === false || o.enabled === "false") ||
      (typeof o.severity === "string" &&
        SEVERITY_RANK[o.severity as Severity] !== undefined &&
        SEVERITY_RANK[o.severity as Severity] > SEVERITY_RANK[target.defaultSeverity]);

    const reason = str(o.reason);
    const approver = str(o.approved_by);
    if (loosened && (!reason || !approver)) {
      findings.push(finding("CFG-015", "error", path, line,
        `${code} 放宽了门槛（${changed.join("；")}）但缺 reason / approved_by —— 门槛不得被悄悄放宽（D30/R13）`));
      // 拒绝应用该放宽：回滚到默认
      const d = outByCode.get(code)!;
      const orig = byCode.get(code)!;
      d.severity = orig.severity; d.enabled = orig.enabled; d.params = { ...orig.params };
      return;
    }
    target.override = { reason: reason || "（收紧或中性变更，无需留痕）", approved_by: approver || "-", changed };
  });

  // 自定义规则
  const custom = Array.isArray(overrideDoc.custom) ? overrideDoc.custom : [];
  if (overrideDoc.custom !== undefined && !Array.isArray(overrideDoc.custom))
    findings.push(finding("CFG-016", "error", path, 1, "custom 应是列表"));
  custom.forEach((raw, i) => {
    const def = toCheckDef(raw, path, i, findings);
    if (!def) return;
    if (byCode.has(def.code)) {
      findings.push(finding("CFG-017", "error", path, i + 1, `自定义码号 ${def.code} 与产品默认码表冲突`));
      return;
    }
    out.push({ ...def, custom: true, defaultSeverity: def.severity, defaultEnabled: def.enabled });
  });

  // 确定性：按码号排序（自定义规则并入后整体重排）
  out.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { checks: out, findings };
}

/** 一次加载：默认码表 + 可选工程覆盖 */
export function loadChecks(opts: { overrideFile?: string | null; defaultFile?: string } = {}): LoadedChecks {
  const source = opts.defaultFile ?? DEFAULT_CHECKS_PATH;
  const { checks, findings } = loadDefaultChecks(opts.defaultFile);
  if (!opts.overrideFile) return { checks, findings, source };

  let doc: unknown;
  try {
    doc = parseYaml(readFileSync(opts.overrideFile, "utf8"));
  } catch (e) {
    findings.push(finding("CFG-010", "error", opts.overrideFile, 1,
      `工程 checks.yaml 读取/解析失败：${e instanceof Error ? e.message : String(e)}`));
    return { checks, findings, source };
  }
  const merged = applyOverrides(checks, doc, opts.overrideFile);
  return { checks: merged.checks, findings: [...findings, ...merged.findings], source };
}

// ---- 查询助手（M2 的规则引擎与编辑时机分层用）----

/** 一期启用的规则 */
export const enabledChecks = (checks: CheckDef[]): CheckDef[] => checks.filter((c) => c.enabled);

/**
 * 编辑时防抖可跑的规则：只需 DSL、且不需要目标方言（PH 组随保存跑）。
 * 实测 53 条（Tier-0 59 − PH 6），见清单 §0 执行时机表。
 */
export const editTimeChecks = (checks: CheckDef[]): CheckDef[] =>
  enabledChecks(checks).filter(
    (c) => c.needs.length === 1 && c.needs[0] === "dsl" && c.group !== "PH"
  );

/** 需要外部输入的规则（失败降 unknown，D28） */
export const externalChecks = (checks: CheckDef[]): CheckDef[] =>
  enabledChecks(checks).filter((c) => c.needs.some((n) => n !== "dsl"));

export function byGroup(checks: CheckDef[]): Map<string, CheckDef[]> {
  const m = new Map<string, CheckDef[]>();
  for (const c of checks) {
    const arr = m.get(c.group);
    if (arr) arr.push(c); else m.set(c.group, [c]);
  }
  return new Map([...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
}
