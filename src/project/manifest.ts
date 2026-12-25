/**
 * 工程清单 `model.yaml` 加载器（G1，M2 入口第一件事）。
 *
 * 为什么必需（F5/O14）：DBML 的 `Project` 块**拒绝自定义属性**（code 3006），也没有
 * 文件级属性语法 —— 所以 `paradigm` / `lifecycle_state` / 工程级 `owner`·`steward`·
 * `custodian`·`system_of_record` 这些**项目级键只能落在这里**。而规则引擎要靠
 * `paradigm` 决定加载哪套规则集、`gate.mode` 决定门槛、`inputs.materials` 决定素材路径，
 * 因此没有这个加载器，M2 起不来。
 *
 * 纪律：
 *   · 缺文件 / 形状非法 → 报 `CFG-02x` error，**不猜默认值**（工程清单是真源的一部分）
 *   · 单个字段缺失 → 能降级的降 `unknown`（治理属性），不能降级的报 error（paradigm/entry）
 *   · 项目级治理属性复用 §4 注册表校验（target = project），**不另立一套键定义**
 */
import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { validateMetadata } from "../dsl/metadata.ts";
import type { Finding, Severity } from "../dsl/types.ts";
import type { Paradigm } from "../dsl/metadata.ts";
import { DIALECTS, isDialect } from "../ddl/dialects.ts";

/** 一期只 3nf 生效（D29）；star/datavault 为二期占位，读到只提示不报错 */
export const PARADIGMS: readonly Paradigm[] = ["3nf", "star", "datavault"];
export const LIFECYCLE_STATES = ["draft", "in_review", "approved", "published", "retired"] as const;
export type LifecycleState = (typeof LIFECYCLE_STATES)[number];
export const GATE_MODES = ["strict", "reference_only"] as const;
export type GateMode = (typeof GATE_MODES)[number];

/** 工程级可继承的治理属性（R14：在工程/主题域声明一次，表级可覆盖） */
export interface ProjectGovernance {
  owner?: string;
  steward?: string;
  custodian?: string;
  system_of_record?: string;
}

export interface ModelManifest {
  name: string;
  version: string;
  paradigm: Paradigm;
  lifecycle_state: LifecycleState;
  governance: ProjectGovernance;
  inputs: {
    /** DSL 入口文件（工程相对路径） */
    entry: string;
    /** 四份素材 T1–T4 的路径；空数组 = 相关判据降 unknown（R11） */
    materials: string[];
    /** tds-source.yaml 路径；null = 走 CSV adapter 或降 unknown（D33/R18） */
    tds_source: string | null;
  };
  checks: {
    /** default = 用产品默认码表；file = 叠加工程级覆盖 */
    mode: "default" | "file";
    file?: string;
  };
  /**
   * 企业命名与类型规范包路径（CM-001/003/004/007/008/009 的判据来源）。
   * 缺省 = `config/naming.default.yaml`；未配置且默认包也不存在时，
   * 这几条检查降 `unknown` 而不是全报违规（宁可 unknown 不误报）。
   */
  naming_pack?: string;
  /**
   * 目标物理方言（`targets: [postgres, duckdb, trino]`，可选）。
   * PH-001（trino 不支持的构造）/ PH-002（duckdb 无 identity）/ PH-007（mysql·oracle 缺字符集）
   * 靠它判「目标方言」；未声明 → 这几条降 unknown（D28：不猜目标库）。
   * 枚举以 `src/ddl/dialects.ts` 的 DIALECTS 为唯一真源（五方言）。
   */
  targets?: string[];
  gate: {
    mode: GateMode;
    block_on: Severity[];
    /** 一期恒为 null（D17 修订：分数只出不阻塞）；二期按试点分布定值 */
    scorecard_thresholds: unknown;
  };
  /** 原始文档，供说明书第 1 节的「生成输入指纹」使用 */
  raw: Record<string, unknown>;
}

export interface LoadedManifest {
  manifest?: ModelManifest;
  findings: Finding[];
  path: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

/**
 * 加载并校验工程清单。
 *
 * **失败不抛**：返回 findings，让调用方（首启向导、CI、Agent）拿到可定位的诊断（D28）。
 */
export function loadManifest(path: string): LoadedManifest {
  const findings: Finding[] = [];
  const at = (line: number, code: string, severity: Severity, message: string) =>
    findings.push({ code, severity, path, line, column: 1, message, source: "rule" });

  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    at(1, "CFG-020", "error", `工程清单不存在或不可读：${path}（model.yaml 是工程真源的一部分，不猜默认值）`);
    return { findings, path };
  }

  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (e) {
    at(1, "CFG-021", "error", `工程清单 YAML 解析失败：${e instanceof Error ? e.message : String(e)}`);
    return { findings, path };
  }
  if (!isRecord(doc)) {
    at(1, "CFG-022", "error", "工程清单顶层应是映射（key: value），不是列表或标量");
    return { findings, path };
  }

  // ---- 必填：name / version ----
  const name = str(doc.name);
  if (!name)
    at(1, "CFG-023", "error",
      `缺 name（工程名，说明书第 1 节与指纹要用）${doc.name !== undefined ? `：当前值 ${JSON.stringify(doc.name)} 不是非空字符串` : ""}`);
  const version = str(doc.version);
  if (!version)
    at(1, "CFG-024", "error",
      `缺 version（工程版本，ChangeSet 与证据包要用）${
        doc.version !== undefined
          ? `：当前值 ${JSON.stringify(doc.version)} 是 ${typeof doc.version} 而不是字符串 —— YAML 会把 1.10 当成数字 1.1，**请加引号**，如 version: "1.10"`
          : ""
      }`);

  // ---- 必填：paradigm（决定加载哪套规则集）----
  const paradigmRaw = str(doc.paradigm);
  let paradigm: Paradigm = "3nf";
  if (!paradigmRaw) {
    at(1, "CFG-025", "error", "缺 paradigm —— 规则引擎靠它选规则集，不得默认（一期应为 3nf，D29）");
  } else if (!(PARADIGMS as readonly string[]).includes(paradigmRaw)) {
    at(1, "CFG-026", "error", `paradigm 非法：${paradigmRaw}（允许：${PARADIGMS.join(" / ")}）`);
  } else {
    paradigm = paradigmRaw as Paradigm;
    if (paradigm !== "3nf")
      at(1, "CFG-027", "info",
        `paradigm = ${paradigm}，但一期只启用 3NF 规则集（D27/D29）；该档位的键可写、规则二期生效`);
  }

  // ---- lifecycle_state ----
  const lcRaw = str(doc.lifecycle_state) ?? "draft";
  let lifecycle_state: LifecycleState = "draft";
  if (!(LIFECYCLE_STATES as readonly string[]).includes(lcRaw)) {
    at(1, "CFG-028", "error", `lifecycle_state 非法：${lcRaw}（允许：${LIFECYCLE_STATES.join(" / ")}）`);
  } else {
    lifecycle_state = lcRaw as LifecycleState;
  }

  // ---- 项目级治理属性：复用 §4 注册表校验（target = project）----
  const governance: ProjectGovernance = {};
  const govKeys = ["owner", "steward", "custodian", "system_of_record"] as const;
  const present: Record<string, { value: unknown; type: string }> = {};
  for (const k of govKeys) {
    const v = doc[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") {
      at(1, "CFG-029", "error", `工程级 ${k} 应是字符串，实际是 ${typeof v}`);
      continue;
    }
    present[k] = { value: v, type: "string" };
  }
  // 走注册表校验：位置合法性、未知键、枚举值都一次性覆盖，不另立规则
  findings.push(...validateMetadata({
    path, line: 1, column: 1, metadata: present, target: "project", subject: "工程清单",
  }));
  for (const k of govKeys) {
    const v = present[k];
    if (v && typeof v.value === "string") governance[k] = v.value;
  }
  // 三个角色必须是独立字段（spec §1.3 硬约束）；混填由 GV-004 判，这里只保证结构上分得开

  // ---- inputs ----
  const inputsRaw = isRecord(doc.inputs) ? doc.inputs : undefined;
  if (!inputsRaw) at(1, "CFG-031", "error", "缺 inputs 段（至少要给 entry：DSL 入口文件）");
  const entry = str(inputsRaw?.entry);
  if (!entry) at(1, "CFG-032", "error", "缺 inputs.entry —— 不知道从哪个 .dbml 开始解析");

  const materialsRaw = inputsRaw?.materials;
  let materials: string[] = [];
  if (materialsRaw === undefined || materialsRaw === null) {
    materials = [];
  } else if (!Array.isArray(materialsRaw) || materialsRaw.some((m) => typeof m !== "string")) {
    at(1, "CFG-033", "error", "inputs.materials 应是字符串列表（T1–T4 素材路径）");
  } else {
    materials = materialsRaw as string[];
  }
  if (materials.length === 0)
    at(1, "CFG-034", "info",
      "inputs.materials 为空 —— 覆盖率与挂接率类判据（CV-/GL-/GV- 部分）将降 unknown，不阻塞（R11）");

  const tdsRaw = inputsRaw?.tds_source;
  let tds_source: string | null = null;
  if (tdsRaw === undefined || tdsRaw === null || tdsRaw === "") {
    tds_source = null;
  } else if (typeof tdsRaw !== "string") {
    at(1, "CFG-035", "error", "inputs.tds_source 应是字符串路径或 null");
  } else {
    tds_source = tdsRaw;
  }
  if (tds_source === null)
    at(1, "CFG-036", "info",
      "inputs.tds_source 为 null —— TDS 相关判据（DQ- 8 条 / GL-006·009 / XS-003 / GV-006·007）走 CSV adapter 或降 unknown（D33/R18）");

  // ---- checks ----
  const checksRaw = doc.checks;
  let checks: ModelManifest["checks"] = { mode: "default" };
  if (checksRaw === undefined || checksRaw === null || checksRaw === "default") {
    checks = { mode: "default" };
  } else if (typeof checksRaw === "string") {
    checks = { mode: "file", file: checksRaw };
  } else if (isRecord(checksRaw)) {
    const f = str(checksRaw.file);
    checks = f ? { mode: "file", file: f } : { mode: "default" };
  } else {
    at(1, "CFG-037", "error", "checks 应是 'default' 或工程级 checks.yaml 的路径");
  }

  // ---- gate ----
  const gateRaw = isRecord(doc.gate) ? doc.gate : undefined;
  const modeRaw = str(gateRaw?.mode) ?? "strict";
  let gateMode: GateMode = "strict";
  if (!(GATE_MODES as readonly string[]).includes(modeRaw)) {
    at(1, "CFG-038", "error", `gate.mode 非法：${modeRaw}（允许：${GATE_MODES.join(" / ")}）`);
  } else {
    gateMode = modeRaw as GateMode;
  }
  if (gateMode === "reference_only")
    at(1, "CFG-039", "warn",
      "gate.mode = reference_only（仅参考模式）：门槛不阻塞定稿，**必须写进证据包**（谁/何时/为何，SC-004）");

  const blockRaw = gateRaw?.block_on;
  let block_on: Severity[] = ["error"];
  if (blockRaw !== undefined && blockRaw !== null) {
    if (!Array.isArray(blockRaw) || blockRaw.some((s) => typeof s !== "string")) {
      at(1, "CFG-040", "error", "gate.block_on 应是 severity 列表（一期默认 [error]）");
    } else {
      const valid: readonly string[] = ["error", "warn", "info", "unknown"];
      const bad = (blockRaw as string[]).filter((s) => !valid.includes(s));
      if (bad.length > 0) at(1, "CFG-041", "error", `gate.block_on 含非法 severity：${bad.join(", ")}`);
      else block_on = blockRaw as Severity[];
    }
  }

  const scorecard_thresholds = gateRaw?.scorecard_thresholds ?? null;
  if (scorecard_thresholds !== null && scorecard_thresholds !== undefined)
    at(1, "CFG-042", "info",
      "gate.scorecard_thresholds 非空，但**一期不启用分数阈值**（D17 修订：分数只出分不阻塞，二期按试点分布定值）");

  // ---- naming_pack（可选）----
  let naming_pack: string | undefined;
  if (doc.naming_pack !== undefined && doc.naming_pack !== null) {
    const np = str(doc.naming_pack);
    if (!np) at(1, "CFG-043", "error", "naming_pack 应是非空字符串路径（或整行删掉用默认规范包）");
    else naming_pack = np;
  }

  // ---- targets（可选）：目标物理方言，PH 组判据的来源 ----
  let targets: string[] | undefined;
  if (doc.targets !== undefined && doc.targets !== null) {
    if (!Array.isArray(doc.targets) || doc.targets.some((t) => typeof t !== "string" || t.length === 0)) {
      at(1, "CFG-044", "error", `targets 应是方言名单（如 [postgres, duckdb]），当前 ${JSON.stringify(doc.targets)}`);
    } else {
      targets = doc.targets as string[];
      const unknown = targets.filter((t) => !isDialect(t));
      if (unknown.length > 0)
        at(1, "CFG-045", "error", `targets 含未知方言：${unknown.join(", ")}（允许：${DIALECTS.join(" / ")}）`);
    }
  }

  const hasError = findings.some((f) => f.severity === "error");
  if (hasError || !name || !version || !entry)
    return { findings, path };

  return {
    manifest: {
      name,
      version,
      paradigm,
      lifecycle_state,
      governance,
      inputs: { entry, materials, tds_source },
      checks,
      ...(naming_pack ? { naming_pack } : {}),
      ...(targets ? { targets } : {}),
      gate: { mode: gateMode, block_on, scorecard_thresholds },
      raw: doc,
    },
    findings,
    path,
  };
}

/**
 * 表级属性回退到工程级（R14 的第一层：工程 → 表；第二层 domain → 表在 M3 的 governance/ 里做）。
 * 表级已声明的**不被覆盖**。
 */
export function withProjectDefaults(
  tableMeta: Record<string, { value: string | number | boolean; type: string }>,
  governance: ProjectGovernance
): Record<string, { value: string | number | boolean; type: string }> {
  const out = { ...tableMeta };
  for (const [k, v] of Object.entries(governance)) {
    if (v === undefined) continue;
    if (out[k] !== undefined) continue; // 表级优先
    out[k] = { value: v, type: "string" };
  }
  return out;
}
