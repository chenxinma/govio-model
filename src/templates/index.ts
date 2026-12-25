/**
 * 四份素材模板（T1–T4，spec §6.2、D16）的导入即校验（M3）。
 *
 * 一件东西一个来源：**列契约（必填/可选/多值分隔）只在这里定义**，覆盖矩阵、
 * 四率、治理继承、CODEOWNERS 全部消费本模块产出的行结构。
 *
 * 三条纪律：
 *   1. **导入即校验**：缺列/缺必填/ID 重复/多值分隔写错，一律报出，且**定位到行列**
 *      （`path:line:column`，line = CSV 物理行号，column = 第几个字段 1-based）。
 *   2. **降级不抛错**（D28/R11）：素材缺文件只报 `unknown` 级诊断并让相关判据降 unknown，
 *      不阻塞导入、不阻塞编辑循环。
 *   3. **导入面安全**（G4）：单元格先过 secret-guard（命中即脱敏）与 prompt-injection
 *      （命中即中和并提示），再过权限门（外部来源/覆盖需 approver）。
 *
 * 列口径（spec §6.2）：
 *    T1 processes 必填 process_id/name/domain；可选 description/owner/source_system/kpi_refs
 *    T2 terms     必填 term_id/name/definition；可选 synonyms/steward/status/source_standard
 *    T3 metrics   必填 metric_code/name/process_id；可选 formula/dimensions/grain/additivity/owner
 *    T4 stewards  必填 domain/owner/steward；可选 custodian/approver/system_of_record/escalation
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Finding, Severity } from "../dsl/types.ts";
import { compareFindings } from "../dsl/types.ts";
import { detectSecretLeaks, redactSecrets } from "../security/secret-guard.ts";
import { detectInjection, neutralizeInjection } from "../security/prompt-injection.ts";
import { authorizeImport } from "../security/permission-manager.ts";
import type { ImportRequest } from "../security/permission-manager.ts";

export type TemplateName = "processes" | "terms" | "metrics" | "stewards";

/** 素材诊断码（`MAT-` 命名空间：素材层，不占检查清单的码组，同 META- 的约定） */
export const MAT_CODES = {
  "MAT-001": "素材文件缺失（判据降 unknown）",
  "MAT-002": "缺必填列",
  "MAT-003": "必填列取值为空",
  "MAT-004": "ID 重复",
  "MAT-005": "多值列分隔符不合法",
  "MAT-006": "单元格含凭据（已脱敏）",
  "MAT-007": "单元格疑似提示注入（已中和）",
  "MAT-008": "导入权限拒绝",
} as const;

export type MatCode = keyof typeof MAT_CODES;

export interface ColumnSpec {
  name: string;
  required?: boolean;
  /** 多值列：按该分隔符切分 */
  multi?: ",";
  /** 允许值（枚举列，不含则任意） */
  allowed?: readonly string[];
}

export interface TemplateSpec {
  name: TemplateName;
  /** 固定文件名（§6.1 `materials/` 下的四份） */
  file: string;
  /** ID 列（唯一性检查） */
  key: string;
  columns: readonly ColumnSpec[];
  /** 中文名（诊断消息用） */
  label: string;
}

export const TEMPLATE_SPECS: readonly TemplateSpec[] = [
  {
    name: "processes",
    file: "processes.csv",
    key: "process_id",
    label: "T1 业务过程清单",
    columns: [
      { name: "process_id", required: true },
      { name: "name", required: true },
      { name: "domain", required: true },
      { name: "description" },
      { name: "owner" },
      { name: "source_system" },
      { name: "kpi_refs", multi: "," },
    ],
  },
  {
    name: "terms",
    file: "terms.csv",
    key: "term_id",
    label: "T2 术语表",
    columns: [
      { name: "term_id", required: true },
      { name: "name", required: true },
      { name: "definition", required: true },
      { name: "synonyms", multi: "," },
      { name: "steward" },
      { name: "status" },
      { name: "source_standard" },
    ],
  },
  {
    name: "metrics",
    file: "metrics.csv",
    key: "metric_code",
    label: "T3 指标/KPI 清单",
    columns: [
      { name: "metric_code", required: true },
      { name: "name", required: true },
      { name: "process_id", required: true },
      { name: "formula" },
      { name: "dimensions", multi: "," },
      { name: "grain" },
      { name: "additivity" },
      { name: "owner" },
    ],
  },
  {
    name: "stewards",
    file: "stewards.csv",
    key: "domain",
    label: "T4 归属表",
    columns: [
      { name: "domain", required: true },
      { name: "owner", required: true },
      { name: "steward", required: true },
      { name: "custodian" },
      { name: "approver" },
      { name: "system_of_record" },
      { name: "escalation" },
    ],
  },
];

export const specOf = (name: TemplateName): TemplateSpec =>
  TEMPLATE_SPECS.find((t) => t.name === name)!;

// ---- 行结构（消费方共用；全部可选列带 `| undefined` 以配合 exactOptionalPropertyTypes）----

export interface ProcessRow {
  process_id: string;
  name: string;
  domain?: string | undefined;
  description?: string | undefined;
  owner?: string | undefined;
  source_system?: string | undefined;
  kpi_refs?: string[] | undefined;
}

export interface TermRow {
  term_id: string;
  name: string;
  definition?: string | undefined;
  synonyms?: string[] | undefined;
  steward?: string | undefined;
  status?: string | undefined;
  source_standard?: string | undefined;
}

export interface MetricRow {
  metric_code: string;
  name: string;
  process_id?: string | undefined;
  formula?: string | undefined;
  dimensions?: string[] | undefined;
  grain?: string | undefined;
  additivity?: string | undefined;
  owner?: string | undefined;
}

export interface StewardRow {
  domain: string;
  owner?: string | undefined;
  steward?: string | undefined;
  custodian?: string | undefined;
  approver?: string | undefined;
  system_of_record?: string | undefined;
  escalation?: string | undefined;
}

/** 一次导入的全部素材（行已脱敏/中和；诊断已排序） */
export interface Materials {
  processes: ProcessRow[];
  terms: TermRow[];
  metrics: MetricRow[];
  stewards: StewardRow[];
  /** 成功加载的模板名（缺哪份 → CV-007 的判据来源） */
  present: readonly TemplateName[];
  /** 导入期诊断（MAT-，带文件行列） */
  diagnostics: readonly Finding[];
}

export const emptyMaterials = (): Materials => ({
  processes: [], terms: [], metrics: [], stewards: [], present: [], diagnostics: [],
});

// ---- CSV 解析（最小实现：引号、转义引号、CRLF、BOM；不支持跨行单元格）----

export interface CsvRow {
  /** 物理行号（1-based，表头是第 1 行） */
  line: number;
  cells: string[];
}

export interface CsvParseResult {
  header: string[];
  rows: CsvRow[];
  /** 解析期错误（列数与表头不一致等） */
  errors: { line: number; column: number; message: string }[];
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      cells.push(cur);
      cur = "";
    } else cur += ch;
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

export function parseCsv(text: string): CsvParseResult {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = clean.split("\n");
  const first = lines.findIndex((l) => l.trim().length > 0);
  if (first < 0) return { header: [], rows: [], errors: [{ line: 1, column: 1, message: "文件为空（连表头都没有）" }] };
  const header = splitCsvLine(lines[first]!);
  const rows: CsvRow[] = [];
  const errors: CsvParseResult["errors"] = [];
  for (let i = first + 1; i < lines.length; i++) {
    const raw = lines[i]!;
    if (raw.trim().length === 0) continue;
    const cells = splitCsvLine(raw);
    if (cells.length !== header.length)
      errors.push({
        line: i + 1,
        column: Math.min(cells.length, header.length) + 1,
        message: `列数 ${cells.length} 与表头 ${header.length} 不一致（多余字段会静默错位，先修分隔符/引号）`,
      });
    rows.push({ line: i + 1, cells });
  }
  return { header, rows, errors };
}

/** 多值列里出现这些分隔符 = 写错了（spec §6.2 约定是逗号） */
const WRONG_SEPARATORS = [";", "；", "|", "、"] as const;

// ---- 单元格安全（G4 注入面）----

interface CellScan {
  value: string;
  findings: { code: MatCode; severity: Severity; message: string }[];
}

function scanCell(value: string): CellScan {
  if (value.length === 0) return { value, findings: [] };
  const findings: CellScan["findings"] = [];
  let out = value;
  const secrets = detectSecretLeaks(out);
  if (secrets.length > 0) {
    findings.push({
      code: "MAT-006",
      // 已脱敏 → 行仍可消费，但必须提示（凭据不该出现在素材里）
      severity: "warn",
      message: `单元格含凭据（${[...new Set(secrets.map((s) => s.category))].sort().join("/")}），已脱敏为 ${secrets.map((s) => s.snippet).join(" / ")}；凭据只应走数据源表单，不进素材与模型`,
    });
    out = redactSecrets(out);
  }
  const injects = detectInjection(out);
  if (injects.length > 0) {
    findings.push({
      code: "MAT-007",
      severity: "warn",
      message: `单元格含指令式片段（${[...new Set(injects.map((s) => s.rule))].sort().join("/")}），已中和；素材内容进 Agent 上下文前不得带指令`,
    });
    out = neutralizeInjection(out);
  }
  return { value: out, findings };
}

// ---- 单份模板校验 ----

export interface TemplateParseResult {
  rows: Record<string, string>[];
  findings: Finding[];
  /** 有 error 级诊断 → 该模板视为无效（行不消费） */
  ok: boolean;
}

const mkFinding = (
  code: MatCode,
  severity: Severity,
  path: string,
  line: number,
  column: number,
  message: string
): Finding => ({ code, severity, path, line, column, message, source: "rule" });

/**
 * 校验并解析一份模板文本。
 * `path` 只进诊断（工程相对路径，如 `materials/processes.csv`）。
 */
export function parseTemplate(name: TemplateName, path: string, text: string): TemplateParseResult {
  const spec = specOf(name);
  const findings: Finding[] = [];
  const parsed = parseCsv(text);

  for (const e of parsed.errors) findings.push(mkFinding("MAT-005", "error", path, e.line, e.column, e.message));

  // 必填列缺失：schema 不成立 → 整份不可用
  const missing = spec.columns.filter((c) => c.required && !parsed.header.includes(c.name));
  for (const c of missing) {
    const col = Math.max(parsed.header.indexOf(c.name) + 1, 1);
    findings.push(
      mkFinding("MAT-002", "error", path, 1, col, `${spec.label} 缺必填列 "${c.name}"（表头实际为：${parsed.header.join(",")}）`)
    );
  }
  if (missing.length > 0) return { rows: [], findings: findings.sort(compareFindings), ok: false };

  // 未知列：只提示，不阻断（企业模板常有扩展列）
  for (const h of parsed.header)
    if (h.length > 0 && !spec.columns.some((c) => c.name === h))
      findings.push(
        mkFinding("MAT-002", "warn", path, 1, parsed.header.indexOf(h) + 1, `${spec.label} 出现契约外列 "${h}"（不会被消费，确认是否拼写错）`)
      );

  const seen = new Map<string, number>();
  const rows: Record<string, string>[] = [];
  let hasError = false;

  for (const row of parsed.rows) {
    for (const c of spec.columns) {
      const idx = parsed.header.indexOf(c.name);
      if (idx < 0) continue;
      const raw = row.cells[idx] ?? "";

      // 必填为空
      if (c.required && raw.length === 0) {
        findings.push(
          mkFinding("MAT-003", "error", path, row.line, idx + 1, `${spec.label} 第 ${row.line} 行 "${c.name}" 必填但为空`)
        );
        hasError = true;
      }

      // 多值分隔符写错（逗号才是约定）
      if (c.multi && raw.length > 0) {
        const wrong = WRONG_SEPARATORS.find((sep) => raw.includes(sep));
        if (wrong !== undefined)
          findings.push(
            mkFinding(
              "MAT-005",
              "error",
              path,
              row.line,
              idx + 1,
              `${spec.label} 第 ${row.line} 行 "${c.name}" 用了分隔符 "${wrong}"，约定是逗号（多值会被当成一个值，命中率因此失真）`
            )
          );
      }
    }

    // 单元格安全（凭据/注入）
    const cleaned: Record<string, string> = {};
    for (let i = 0; i < parsed.header.length; i++) {
      const colName = parsed.header[i]!;
      if (colName.length === 0) continue;
      const scanned = scanCell(row.cells[i] ?? "");
      cleaned[colName] = scanned.value;
      for (const f of scanned.findings)
        findings.push(mkFinding(f.code, f.severity, path, row.line, i + 1, `第 ${row.line} 行 "${colName}"：${f.message}`));
      if (scanned.findings.some((f) => f.severity === "error")) hasError = true;
    }

    // ID 唯一性
    const key = cleaned[spec.key] ?? "";
    if (key.length > 0) {
      const prev = seen.get(key);
      const keyCol = parsed.header.indexOf(spec.key) + 1;
      if (prev !== undefined)
        findings.push(
          mkFinding("MAT-004", "error", path, row.line, keyCol, `${spec.label} ${spec.key} "${key}" 重复（首次出现在第 ${prev} 行）`)
        );
      else seen.set(key, row.line);
    }

    // 枚举列取值
    for (const c of spec.columns)
      if (c.allowed && cleaned[c.name] !== undefined && cleaned[c.name]!.length > 0 && !c.allowed.includes(cleaned[c.name]!))
        findings.push(
          mkFinding(
            "MAT-002",
            "warn",
            path,
            row.line,
            parsed.header.indexOf(c.name) + 1,
            `${spec.label} 第 ${row.line} 行 "${c.name}" 取值 "${cleaned[c.name]}" 不在允许值 ${c.allowed.join("/")} 内`
          )
        );

    rows.push(cleaned);
  }

  findings.sort(compareFindings);
  return { rows, findings, ok: !(hasError || findings.some((f) => f.severity === "error")) };
}

// ---- 四份一起加载 ----

export interface LoadMaterialsOptions {
  /** `materials/` 目录（四份固定文件名） */
  dir?: string;
  /** 显式文件路径覆盖（`{ processes: "x/y.csv" }`；诊断里的路径用原值） */
  files?: Partial<Record<TemplateName, string>>;
  /** 已读到的文本（fixtures / 编辑器 draft 场景；优先于文件） */
  texts?: Partial<Record<TemplateName, { path: string; text: string }>>;
  /** 导入权限上下文；缺省 = 本地导入（放行） */
  permission?: ImportRequest;
}

interface RawTemplate {
  path: string;
  text: string;
}

function readTemplate(name: TemplateName, opts: LoadMaterialsOptions): RawTemplate | { missing: string } {
  const spec = specOf(name);
  const textOverride = opts.texts?.[name];
  if (textOverride) return textOverride;
  const explicit = opts.files?.[name];
  const path = explicit ?? (opts.dir ? join(opts.dir, spec.file) : undefined);
  if (!path) return { missing: `${spec.file}（未给 materials 目录）` };
  if (!existsSync(path)) return { missing: path.split("\\").join("/") };
  try {
    return { path: path.split("\\").join("/"), text: readFileSync(path, "utf8") };
  } catch {
    return { missing: `${path.split("\\").join("/")}（不可读）` };
  }
}

/** 多值列切分（逗号；空项剔除） */
const splitMulti = (v: string | undefined): string[] | undefined => {
  if (v === undefined || v.length === 0) return undefined;
  const parts = v.split(",").map((x) => x.trim()).filter((x) => x.length > 0);
  return parts.length > 0 ? parts : undefined;
};

/**
 * 加载 T1–T4（缺文件降 unknown，不抛错；diagnostics 全量返回，已排序）。
 * 权限拒绝时返回空素材 + 一条 MAT-008（不读文件）。
 */
export function loadMaterials(opts: LoadMaterialsOptions = {}): Materials {
  const permission = opts.permission;
  if (permission) {
    const decision = authorizeImport(permission);
    if (!decision.allow)
      return {
        ...emptyMaterials(),
        diagnostics: [
          mkFinding("MAT-008", "error", permission.source === "remote" ? "<remote>" : "<materials>", 1, 1, decision.reason),
        ],
      };
  }

  const diagnostics: Finding[] = [];
  const present: TemplateName[] = [];
  const out = emptyMaterials();
  const rows: Record<TemplateName, Record<string, string>[]> = {
    processes: [], terms: [], metrics: [], stewards: [],
  };

  for (const spec of TEMPLATE_SPECS) {
    const raw = readTemplate(spec.name, opts);
    if ("missing" in raw) {
      diagnostics.push(
        mkFinding(
          "MAT-001",
          "unknown",
          raw.missing,
          1,
          1,
          `未找到 ${spec.label}（${spec.file}）—— 覆盖率与可算率类判据降 unknown（R11/D28），不阻塞`
        )
      );
      continue;
    }
    const parsed = parseTemplate(spec.name, raw.path, raw.text);
    diagnostics.push(...parsed.findings);
    if (!parsed.ok) continue; // schema 不成立/有 error → 行不消费（但诊断已报出）
    present.push(spec.name);
    rows[spec.name] = parsed.rows;
  }

  for (const r of rows.processes)
    out.processes.push({
      process_id: r.process_id ?? "",
      name: r.name ?? "",
      domain: r.domain,
      description: r.description,
      owner: r.owner,
      source_system: r.source_system,
      kpi_refs: splitMulti(r.kpi_refs),
    });
  for (const r of rows.terms)
    out.terms.push({
      term_id: r.term_id ?? "",
      name: r.name ?? "",
      definition: r.definition,
      synonyms: splitMulti(r.synonyms),
      steward: r.steward,
      status: r.status,
      source_standard: r.source_standard,
    });
  for (const r of rows.metrics)
    out.metrics.push({
      metric_code: r.metric_code ?? "",
      name: r.name ?? "",
      process_id: r.process_id,
      formula: r.formula,
      dimensions: splitMulti(r.dimensions),
      grain: r.grain,
      additivity: r.additivity,
      owner: r.owner,
    });
  for (const r of rows.stewards)
    out.stewards.push({
      domain: r.domain ?? "",
      owner: r.owner,
      steward: r.steward,
      custodian: r.custodian,
      approver: r.approver,
      system_of_record: r.system_of_record,
      escalation: r.escalation,
    });

  diagnostics.sort(compareFindings);
  return { ...out, present, diagnostics };
}

/** 便捷：把内联文本打包成 Materials（夹具与测试用，免临时文件） */
export function materialsFromTexts(
  texts: Partial<Record<TemplateName, string>>,
  pathPrefix = "materials"
): Materials {
  const overrides: Partial<Record<TemplateName, { path: string; text: string }>> = {};
  for (const spec of TEMPLATE_SPECS) {
    const text = texts[spec.name];
    if (text === undefined) continue;
    overrides[spec.name] = { path: `${pathPrefix}/${spec.file}`, text };
  }
  return loadMaterials({ texts: overrides });
}