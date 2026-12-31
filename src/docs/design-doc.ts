/**
 * 设计说明书渲染器（M5 · spec §8.1 的 12 节 / A1）。
 *
 * 纪律：
 *   · **纯函数 + 模板字符串**，不引 Markdown 库（约束：不新增依赖）；不读网络、不读时钟。
 *   · **无 Date.now / Math.random / 未排序迭代**：同一 ModelManifest + model JSON + findings
 *     + Scorecard 两次渲染 → 逐字节一致（verify:docs 断言）。指纹只出现在第 1 节的显式字段里。
 *   · 缺失能力（M3 素材 / M4 DDL / M7 TDS）一律**显式降级为 unknown / 占位说明**，
 *     不编造数值、不假设不存在的模块（D28 + 用户约束）。
 *   · 第 2 节矩阵**降维为「业务过程 × 实体/表」**（一致性维度列随 Star 延后，D29）。
 *   · 第 7 节是**占位节**（D29 / O10）：标题 + 已声明键清单 + 延后说明 + 指向人工确认清单，
 *     算满足 A1 的「12 节」。
 */
import type { Finding, TypeRewrite } from "../dsl/types.ts";
import { compareFindings } from "../dsl/types.ts";
import { decodeMeta, phase2Keys } from "../dsl/metadata.ts";
import type { FieldJson, ModelJson, RefJson, TableJson } from "../dsl/parse.ts";
import type { CheckDef } from "../semantics/checks.ts";
import type { EngineReport, Materials } from "../semantics/rule.ts";
import type { NamingPack } from "../semantics/naming-pack.ts";
import type { ModelManifest } from "../project/manifest.ts";
import type { ScoreGateVerdict, Scorecard } from "../scorecard/scorecard.ts";
import { manualChecklist } from "../scorecard/scorecard.ts";
import type { ManualItem } from "../scorecard/scorecard.ts";
import type { DslSource } from "../dsl/types.ts";
import { CATEGORY_HELP, SEVERITY_HELP, ruleHelp } from "../semantics/explain.ts";

/** 12 节目录（标题即 spec §8.1 的节名；render 与测试都以此为准） */
export const DOC_SECTIONS: readonly { no: number; title: string }[] = [
  { no: 1, title: "模型概览" },
  { no: 2, title: "主题域模型与覆盖矩阵" },
  { no: 3, title: "实体/表清单" },
  { no: 4, title: "责任与合规" },
  { no: 5, title: "关系与基数" },
  { no: 6, title: "范式合规报告" },
  { no: 7, title: "聚合契约（V3 · 一期占位）" },
  { no: 8, title: "数据元素注册表" },
  { no: 9, title: "需求追溯矩阵与覆盖率" },
  { no: 10, title: "质量规则与 TDS 映射" },
  { no: 11, title: "Scorecard 与门槛结论" },
  { no: 12, title: "附录" },
];

export interface DesignDocInput {
  manifest: ModelManifest;
  model: ModelJson;
  /** 参与的 DSL 源文件（第 12 节全文 + 第 1 节指纹） */
  sources: readonly DslSource[];
  findings: readonly Finding[];
  rules: EngineReport;
  scorecard: Scorecard;
  gate: ScoreGateVerdict;
  checks: readonly CheckDef[];
  typeRewrites?: readonly TypeRewrite[];
  namingPack?: NamingPack;
  /** T1–T4 素材；缺省 = 相关判据降 unknown（R11） */
  materials?: Materials;
}

// ---- 渲染助手（全部确定性）----

const dash = (s: string | undefined | null): string => {
  const v = (s ?? "").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").trim();
  return v.length === 0 ? "—" : v;
};

function mdTable(
  headers: readonly string[],
  rows: readonly (readonly (string | undefined | null)[])[]
): string {
  const line = (cells: readonly (string | undefined | null)[]) => `| ${cells.map(dash).join(" | ")} |`;
  return [line(headers), `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map(line)].join("\n");
}

const bulletList = (items: readonly string[]): string =>
  items.length === 0 ? "- —" : items.map((i) => `- ${i}`).join("\n");

type MetaRec = Record<string, { value?: unknown; type?: string }> | undefined;

function rawMeta(meta: MetaRec, key: string): string | number | boolean | undefined {
  const v = meta?.[key]?.value;
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : undefined;
}

function metaStr(meta: MetaRec, key: string): string | undefined {
  const v = rawMeta(meta, key);
  if (v === undefined) return undefined;
  const s = String(v).trim();
  return s.length === 0 ? undefined : s;
}

function metaBool(meta: MetaRec, key: string): boolean | undefined {
  const v = rawMeta(meta, key);
  if (v === undefined) return undefined;
  return v === true || v === "true";
}

function metaList(meta: MetaRec, key: string): string[] {
  const v = rawMeta(meta, key);
  if (typeof v !== "string") return [];
  const decoded = decodeMeta(key, v).value;
  return Array.isArray(decoded) ? decoded.map((x) => String(x)) : [];
}

function typeOf(field: FieldJson): string {
  const name = field.type?.type_name ?? "";
  const args = field.type?.args ?? "";
  if (name.length === 0) return "—";
  // 实测：type_name 可能已含参数（varchar(32)），此时 args 只是同一份信息，勿重复拼
  return args.length > 0 && !name.includes("(") ? `${name}(${args})` : name;
}

function tablesOf(model: ModelJson): TableJson[] {
  const tables = (model.schemas ?? []).flatMap((s) => s.tables ?? []);
  return [...tables].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function refsOf(model: ModelJson): RefJson[] {
  return (model.schemas ?? []).flatMap((s) => s.refs ?? []);
}

function fieldsOf(table: TableJson): FieldJson[] {
  return [...(table.fields ?? [])].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function countBy(findings: readonly Finding[]): Record<string, number> {
  const out: Record<string, number> = { error: 0, warn: 0, info: 0, unknown: 0 };
  for (const f of findings) out[f.severity] = (out[f.severity] ?? 0) + 1;
  return out;
}

function percent(part: number, total: number): string {
  if (total === 0) return "unknown（分母为 0 / 素材未导入）";
  return `${Math.round((part / total) * 100)}%（${part}/${total}）`;
}

/** 人工确认清单渲染（第 12 节；脚本与测试复用） */
export function renderManualChecklist(items: readonly ManualItem[]): string {
  if (items.length === 0) return "- 无（无待确认项）";
  return mdTable(
    ["类别", "码号", "规则", "位置", "说明"],
    items.map((i) => [i.kind, i.code, ruleHelp(i.code).title, `${i.path}:${i.line}`, i.message])
  );
}

// ---- 各节 ----

function sectionOverview(input: DesignDocInput): string {
  const { manifest, scorecard } = input;
  const tables = tablesOf(input.model);
  const domains = [...new Set(tables.map((t) => metaStr(t.metadata, "domain") ?? "（未声明）"))].sort();
  const materials = manifest.inputs.materials;
  const enabled = input.checks.filter((c) => c.enabled).length;
  return [
    mdTable(
      ["项", "值"],
      [
        ["模型名", manifest.name],
        ["版本", manifest.version],
        ["范式档位", `${manifest.paradigm}（当前只做 3NF）`],
        ["生命周期", manifest.lifecycle_state],
        ["主题域", domains.join("、")],
        ["DSL 入口", manifest.inputs.entry],
        ["DSL 文件数", String(scorecard.inputs.dsl_files)],
        ["DSL 指纹", scorecard.model.fingerprint],
        ["素材", materials.length === 0 ? "未导入（依赖素材的覆盖率/术语类检查会标为待确认）" : materials.join("、")],
        ["TDS", manifest.inputs.tds_source === null ? "未配置（依赖 TDS 的比对类检查会标为待确认）" : manifest.inputs.tds_source],
        ["规则集", `已启用 ${enabled} / 全量 ${input.checks.length}（规则集可配置）`],
        ["问题汇总", `必须修 ${input.scorecard.findings.error} · 建议修 ${input.scorecard.findings.warn} · 提示 ${input.scorecard.findings.info} · 待确认 ${input.scorecard.findings.unknown}`],
      ]
    ),
    "",
    "> 指纹口径：DSL 全文按路径排序后 sha256；同一模型两次生成的说明书逐字节一致。",
  ].join("\n");
}

function sectionMatrix(input: DesignDocInput): string {
  const tables = tablesOf(input.model);
  const byProcess = new Map<string, string[]>();
  const unassigned: string[] = [];
  for (const t of tables) {
    const bp = metaStr(t.metadata, "business_process");
    if (!bp) unassigned.push(t.name);
    else byProcess.set(bp, [...(byProcess.get(bp) ?? []), t.name]);
  }

  const processes = new Map<string, { id: string; name: string; source: string }>();
  for (const p of input.materials?.processes ?? []) {
    processes.set(p.process_id, { id: p.process_id, name: p.name, source: "外部业务过程素材" });
  }
  for (const id of byProcess.keys()) {
    if (!processes.has(id)) processes.set(id, { id, name: "（素材未命中）", source: "模型 metadata 声明" });
  }
  const rows = [...processes.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const headers = ["业务过程", "名称", ...tables.map((t) => t.name), "状态"];
  const body: string[][] = rows.map((p) => {
    const modeled = byProcess.get(p.id) ?? [];
    return [
      p.id,
      p.name,
      ...tables.map((t) => (modeled.includes(t.name) ? "●" : "")),
      modeled.length === 0 ? "⚠ 未建模（CV-001）" : `已建模 ${modeled.length} 张表 · 来源：${p.source}`,
    ];
  });
  if (unassigned.length > 0)
    body.push(["（未声明业务过程）", "—", ...tables.map((t) => (unassigned.includes(t.name) ? "●" : "")), `⚠ ${unassigned.length} 张表未声明 business_process（CV-001 判据缺口）`]);

  return [
    rows.length === 0
      ? "> 模型内无 `business_process` 声明，且未导入业务过程素材，因此覆盖矩阵为空。"
      : mdTable(headers, body),
    "",
    "口径：**业务过程 × 实体/表**。一致性维度列与重复维度提示随星型模型档位延后到二期。",
    "`●` = 该表声明归属于该业务过程；`⚠` = 矩阵空行（未建模业务过程）。",
  ].join("\n");
}

function sectionTables(input: DesignDocInput): string {
  const tables = tablesOf(input.model);
  const gov = input.manifest.governance;
  const rows = tables.map((t) => {
    const fields = t.fields ?? [];
    const standardCount = fields.filter((f) => metaStr(f.metadata, "standard") !== undefined).length;
    const sor = metaStr(t.metadata, "system_of_record");
    return [
      t.name,
      `${metaStr(t.metadata, "kind") ?? "—"}${metaStr(t.metadata, "layer") ? `/${metaStr(t.metadata, "layer")}` : ""}`,
      metaStr(t.metadata, "domain"),
      metaStr(t.metadata, "definition") ?? (t.note ?? undefined),
      metaStr(t.metadata, "term_id"),
      `${standardCount}/${fields.length}`,
      metaStr(t.metadata, "source"),
      sor ?? (gov.system_of_record ? `${gov.system_of_record}（继承工程级）` : undefined),
    ];
  });
  return mdTable(
    ["表/实体", "kind/layer", "主题域", "定义", "术语", "已挂 standard 的列", "来源", "权威源"],
    rows
  );
}

function sectionGovernance(input: DesignDocInput): string {
  const tables = tablesOf(input.model);
  const gov = input.manifest.governance;
  const inheritable = ["owner", "steward", "custodian", "system_of_record"] as const;
  const ownership: (string | undefined)[][] = tables.map((t) =>
    inheritable.map((k) => {
      const own = metaStr(t.metadata, k);
      const inherited = gov[k];
      if (own) return own;
      return inherited ? `${inherited}（继承）` : undefined;
    })
  );
  const ownTable = mdTable(
    ["表", "owner", "steward", "custodian", "权威源"],
    tables.map((t, i) => [t.name, ...ownership[i]!])
  );

  const cdeRows: (string | undefined)[][] = [];
  for (const t of tables)
    for (const f of fieldsOf(t)) {
      if (metaBool(f.metadata, "cde") !== true) continue;
      const rules = metaList(f.metadata, "dq_rules");
      cdeRows.push([`${t.name}.${f.name}`, metaStr(f.metadata, "definition"), rules.length > 0 ? "已声明" : "⚠ 无质量规则意图"]);
    }

  const sensitiveRows: (string | undefined)[][] = [];
  for (const t of tables) {
    const tableRetention = metaStr(t.metadata, "retention");
    for (const f of fieldsOf(t)) {
      const sensitivity = metaStr(f.metadata, "sensitivity");
      const masking = metaStr(f.metadata, "masking");
      const retention = metaStr(f.metadata, "retention") ?? tableRetention;
      if (!sensitivity && !masking && !retention) continue;
      sensitiveRows.push([`${t.name}.${f.name}`, sensitivity, masking, retention]);
    }
  }

  return [
    "**归属（owner / steward / custodian 三个角色独立填写）**",
    ownTable,
    "",
    "**CDE 清单**（`cde: true`）",
    cdeRows.length > 0
      ? mdTable(["CDE 元素", "定义", "质量规则意图"], cdeRows)
      : "- 模型未声明 CDE 列（`cde` 键）",
    "",
    "**分级分类与保留期**",
    sensitiveRows.length > 0
      ? mdTable(["列", "分级分类", "脱敏", "保留期"], sensitiveRows)
      : "- 模型未声明 `sensitivity` / `masking` / `retention`",
  ].join("\n");
}

function sectionRelations(input: DesignDocInput): string {
  const refs = refsOf(input.model);
  if (refs.length === 0) return "- 模型未声明 Ref（无关系）";
  const rows: (string | undefined)[][] = refs.map((ref) => {
    const ends = ref.endpoints ?? [];
    const left = ends[0];
    const right = ends[1];
    const l = left?.tableName ? `${left.tableName}.${(left.fieldNames ?? []).join("+")}` : "?";
    const r = right?.tableName ? `${right.tableName}.${(right.fieldNames ?? []).join("+")}` : "?";
    const cardinality = metaStr(ref.metadata, "cardinality") ?? "unknown";
    return [
      `${l} → ${r}`,
      left?.relation ?? right?.relation,
      cardinality === "unknown" ? "unknown（待人工确认）" : cardinality,
      metaStr(ref.metadata, "evidence"),
      metaStr(ref.metadata, "confidence"),
    ];
  });
  rows.sort((a, b) => (a[0]! < b[0]! ? -1 : a[0]! > b[0]! ? 1 : 0));
  return [
    mdTable(["关系", "relation", "基数", "证据", "置信度"], rows),
    "",
    "基数缺省为 `unknown`（数据库外键本身看不出是一对一还是一对多）；unknown 不阻塞定稿，转入人工确认清单。",
  ].join("\n");
}

function sectionFindings(input: DesignDocInput): string {
  const findings = [...input.findings].sort(compareFindings);
  const counts = countBy(findings);
  const head = `问题计数：必须修 ${counts.error} · 建议修 ${counts.warn} · 提示 ${counts.info} · 待确认 ${counts.unknown}` +
    `（共 ${findings.length} 条，按严重度 → 规则码 → 文件 → 行 → 列排序）`;
  if (findings.length === 0) return `${head}\n\n- 没有发现问题`;
  const rows = findings.map((f) => [
    SEVERITY_HELP[f.severity].label,
    f.code,
    ruleHelp(f.code).title,
    `${f.path}:${f.line}:${f.column}`,
    f.message,
    ruleHelp(f.code).fix,
  ]);
  return [
    head,
    "",
    "> 级别说明：必须修 = 不修不能定稿；建议修 = 不阻塞但建议处理；提示 = 信息；待确认 = 信息不足，需补充或人工确认。",
    "",
    mdTable(["级别", "码号", "规则", "位置", "问题", "怎么改"], rows),
  ].join("\n");
}

function sectionAggregationPlaceholder(input: DesignDocInput): string {
  const declared = new Set<string>();
  for (const t of tablesOf(input.model)) {
    for (const k of Object.keys(t.metadata ?? {})) declared.add(k);
    for (const f of t.fields ?? []) for (const k of Object.keys(f.metadata ?? {})) declared.add(k);
  }
  const starKeys = phase2Keys().filter((k) => k.paradigm?.includes("star")).map((k) => k.key);
  const vaultKeys = phase2Keys().filter((k) => k.paradigm?.includes("datavault")).map((k) => k.key);
  const declaredStar = starKeys.filter((k) => declared.has(k));
  const declaredVault = vaultKeys.filter((k) => declared.has(k));
  const names = (keys: readonly string[]) => (keys.length === 0 ? "无" : keys.map((k) => `\`${k}\``).join("、"));
  return [
    "- 状态：**Star 档延后（星型模型），本节二期填充**。一期保留为占位节。",
    `- 模型内已声明的 Star 二期键：${names(declaredStar)}`,
    `- 模型内已声明的 Vault 二期键：${names(declaredVault)}`,
    `- 一期已登记（可写、规则不加载）的 Star 键：${names(starKeys)}`,
    `- 一期已登记（可写、规则不加载）的 Vault 键：${names(vaultKeys)}`,
    "- 二期内容：每个度量的可加性与不可累加维度（`additivity` / `not_additive_over`）、每个维表的可上钻层级路径（`hierarchy`）、退化/junk/bridge（含 `weighting_factor`）与角色扮演维处理。",
    "- 相关的 unknown / 未裁决项见第 12 节人工确认清单。",
  ].join("\n");
}

function sectionElementRegistry(input: DesignDocInput): string {
  const caseStyle = input.namingPack?.naming.case_style ?? "（未加载规范包）";
  const rows: (string | undefined)[][] = [];
  for (const t of tablesOf(input.model))
    for (const f of fieldsOf(t)) {
      const allowed = metaList(f.metadata, "allowed_values");
      const codeSet = metaStr(f.metadata, "code_set");
      const valueDomain = allowed.length > 0 ? allowed.join(" / ") : codeSet ? `码值域 ${codeSet}` : undefined;
      const unit = metaStr(f.metadata, "unit");
      rows.push([
        `${t.name}.${f.name}`,
        metaStr(f.metadata, "definition") ?? (f.note ?? undefined),
        valueDomain,
        `${typeOf(f)}${unit ? `（${unit}）` : ""}`,
        caseStyle,
        metaStr(f.metadata, "standard"),
        metaStr(f.metadata, "term_id") ?? metaStr(t.metadata, "term_id"),
      ]);
    }
  if (rows.length === 0) return "- 模型无列";
  return [
    mdTable(["元素（表.列）", "定义", "值域/码值", "表示类", "命名规则", "挂接标准", "术语"], rows),
    "",
    "ISO/IEC 11179 风格：元素 = 对象类 + 特性 + 表示。`挂接标准` 只能引用 TDS 里的标准，不能在模型里新建标准。",
  ].join("\n");
}

function sectionCoverage(input: DesignDocInput): string {
  const tables = tablesOf(input.model);
  const fieldsCount = tables.reduce((n, t) => n + (t.fields ?? []).length, 0);
  const withTerm = tables.reduce((n, t) => n + (t.fields ?? []).filter((f) => metaStr(f.metadata, "term_id") !== undefined).length, 0);
  const gov = input.manifest.governance;
  const owned = tables.filter((t) => metaStr(t.metadata, "owner") ?? gov.owner).length;

  const processIds = new Set(
    tables.map((t) => metaStr(t.metadata, "business_process")).filter((x): x is string => x !== undefined)
  );
  const materialProcesses = input.materials?.processes;
  const denominator = materialProcesses ? materialProcesses.length : processIds.size;
  const modeled = materialProcesses
    ? materialProcesses.filter((p) => processIds.has(p.process_id)).length
    : processIds.size;

  const orphans = tables.filter((t) => !metaStr(t.metadata, "business_process") && !metaStr(t.metadata, "domain"));
  const metrics = input.materials?.metrics;
  const rows: string[][] = [
    [
      "业务过程覆盖率",
      denominator === 0 ? "unknown（没有业务过程素材，模型内也没有声明 business_process）" : percent(modeled, denominator),
      materialProcesses ? "外部素材口径" : "模型声明口径（未导入业务过程素材）",
    ],
    ["术语挂接率", percent(withTerm, fieldsCount), `列级 term_id 命中 / 列总数（${fieldsCount} 列）`],
    ["owner 归属完整率", `${Math.round((owned / Math.max(tables.length, 1)) * 100)}%（${owned}/${tables.length}）`, "表级 owner 或工程级继承"],
    [
      "KPI 可算率",
      metrics ? unknownKpi(metrics.length) : "unknown（未导入指标素材；指标可算性检查依赖星型模型，已延后到二期）",
      "二期口径：指标 → 事实/维度/grain 可算性",
    ],
    [
      "需求覆盖率",
      "unknown（需求覆盖检查尚未启用；当前只登记 `requirement_refs`）",
      `${tables.reduce((n, t) => n + (metaStr(t.metadata, "requirement_refs") !== undefined ? 1 : 0), 0)} 张表已声明 requirement_refs`,
    ],
    [
      "孤儿元素（候选）",
      orphans.length === 0 ? "0（全部表至少声明了业务过程或主题域）" : `${orphans.length} 张表：${orphans.map((t) => t.name).join("、")}`,
      "仅列出既无业务过程也无主题域的表供参考，不另出问题",
    ],
  ];
  return [
    mdTable(["指标", "数值", "口径/状态"], rows),
    "",
    "> 覆盖率的分母来自四份业务素材（流程/术语/指标/归属）。素材未导入时相关检查标为待确认，不猜、不阻塞。",
  ].join("\n");
}

function unknownKpi(metricCount: number): string {
  return `unknown（已导入 ${metricCount} 个指标，但指标可算性检查依赖星型模型，已延后到二期）`;
}

function dqRuleTypes(meta: MetaRec): string[] {
  const raw = rawMeta(meta, "dq_rules");
  if (typeof raw !== "string") return [];
  const decoded = decodeMeta("dq_rules", raw).value;
  if (!Array.isArray(decoded)) return [];
  return decoded.map((r) => {
    if (typeof r === "object" && r !== null && typeof (r as { type?: unknown }).type === "string")
      return (r as { type: string }).type;
    return JSON.stringify(r);
  });
}

function sectionQuality(input: DesignDocInput): string {
  const tables = tablesOf(input.model);
  const declared: (string | undefined)[][] = [];
  const cdeGaps: string[] = [];
  const pkGaps: string[] = [];
  for (const t of tables)
    for (const f of fieldsOf(t)) {
      const rules = dqRuleTypes(f.metadata);
      const tdsId = metaStr(f.metadata, "tds_rule_id");
      if (rules.length > 0 || tdsId)
        declared.push([`${t.name}.${f.name}`, rules.length > 0 ? rules.join(" / ") : undefined, tdsId]);
      if (metaBool(f.metadata, "cde") === true && rules.length === 0) cdeGaps.push(`${t.name}.${f.name}`);
      if (f.pk === true && rules.length === 0) pkGaps.push(`${t.name}.${f.name}`);
    }
  const fkFields: string[] = [];
  for (const ref of refsOf(input.model))
    for (const end of ref.endpoints ?? [])
      if (end.tableName)
        for (const fn of end.fieldNames ?? [])
          fkFields.push(`${end.tableName}.${fn}`);

  const tds =
    input.manifest.inputs.tds_source === null
      ? "未配置 `inputs.tds_source`，依赖 TDS 的比对类检查暂时标为待确认"
      : `已配置：${input.manifest.inputs.tds_source}（只读；合格率与未关闭工单数本期为 unknown）`;

  return [
    `**TDS 接入状态**：${tds}`,
    "",
    "**已声明的质量规则意图**（模型侧的声明，不是 TDS 里的真值；当前只声明与映射，不执行）",
    declared.length > 0
      ? mdTable(["列", "规则类型", "TDS 规则 ID"], declared)
      : "- 模型未声明 `dq_rules` / `tds_rule_id`",
    "",
    "**覆盖缺口清单**（基于模型声明；未接入 TDS，部分检查待确认）",
    bulletList([
      `CDE 列无质量规则意图：${cdeGaps.length === 0 ? "无" : cdeGaps.join("、")}`,
      `主键列无唯一性规则意图：${pkGaps.length === 0 ? "无" : pkGaps.join("、")}`,
      `外键列无完整性规则意图：${fkFields.length === 0 ? "无外键列" : `未逐列检查（仅登记 ${fkFields.length} 个候选列）`}`,
    ]),
    "",
    "**TDS 当前检核合格率与未关闭工单数**：unknown（尚未接入 TDS；提供 CSV 数据后同口径填充）",
  ].join("\n");
}

function sectionScorecard(input: DesignDocInput): string {
  const sc = input.scorecard;
  const gate = input.gate;
  const catRows = sc.categories.map((c) => [
    c.category,
    CATEGORY_HELP[c.category]?.label ?? "—",
    CATEGORY_HELP[c.category]?.desc ?? "—",
    c.manual === "undecided" ? "未裁决" : c.score === null ? "未计分（暂无可判定规则）" : String(c.score),
    String(c.judged),
    String(c.violating),
    c.manual === "undecided"
      ? "需要人工裁决（当前只提示，不阻塞）"
      : c.notScored.length > 0
        ? `未计分 ${c.notScored.length} 条（未实现或缺少输入）`
        : "全部启用规则已判定",
  ]);
  const overrides = input.checks.filter((c) => c.override);
  const blocking = gate.blocking;
  return [
    `**门槛结论**：${gate.pass ? "✅ 允许进入 approved" : "⛔ 阻止进入 approved"}${gate.referenceOnly ? "（仅参考模式）" : ""}`,
    "",
    bulletList(gate.reasons),
    "",
    `**Scorecard 十类评分** · 自动 7 类总分：${sc.auto_total === null ? "未计分" : sc.auto_total}（一期**不启用阈值**，分数为参考值）`,
    mdTable(["类别", "中文名", "说明", "得分", "判定规则数", "冲突规则数", "备注"], catRows),
    "",
    "**规则覆盖双口径呈报（默认级别 vs 工程覆盖后级别）**",
    overrides.length > 0
      ? mdTable(
          ["码号", "默认 severity", "覆盖后", "变更", "reason", "approved_by"],
          overrides.map((c) => [
            c.code,
            c.defaultSeverity,
            c.severity,
            c.override?.changed.join("；"),
            c.override?.reason,
            c.override?.approved_by,
          ])
        )
      : "- 无工程级覆盖（单口径）",
    "",
    "**阻塞清单（必须修的问题，同时出现在 PR 行内评论）**",
    blocking.length > 0
      ? mdTable(["码号", "位置", "消息"], blocking.map((f) => [f.code, `${f.path}:${f.line}`, f.message]))
      : "- 无（error = 0）",
    "",
    "> 当前唯一门槛：有必须修（error）级问题 → 不能进入 approved。Scorecard 分数再低也不阻塞；二期再按实际分布启用分数阈值。",
  ].join("\n");
}

function sectionAppendix(input: DesignDocInput): string {
  const sources = [...input.sources].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const dsl = sources
    .map((s) => `### ${s.path}\n\n\`\`\`dbml\n${s.text.replace(/\s+$/, "")}\n\`\`\``)
    .join("\n\n");
  const rewrites = input.typeRewrites ?? [];
  const items = manualChecklist({
    manifest: input.manifest,
    findings: input.findings,
    rules: input.rules,
    scorecard: input.scorecard,
  });
  return [
    "### 12.1 DSL 全文（真源，字节稳定）",
    "",
    dsl.length > 0 ? dsl : "- 无 DSL 源文件",
    "",
    "### 12.2 类型归一改写",
    "",
    rewrites.length > 0
      ? mdTable(["位置", "改前", "改后"], rewrites.map((r) => [`${r.path}:${r.table}.${r.field}`, r.before, r.after]))
      : "- 无改写",
    "",
    "### 12.3 五方言 DDL 与 Trino 逻辑约束清单",
    "",
    "- **占位（M4 未合入本分支）**：postgres/mysql/oracle 由 DBML 原生导出；duckdb/trino 由建模层生成；Trino 本期不出 `WITH (...)`。",
    "- Trino 不落地的 PK/FK/UNIQUE/ENUM 会转为本节的「逻辑约束（不强制）」清单；DDL 生成器接入后在此填充。",
    "",
    "### 12.4 人工确认清单（待确认项 + 人工评审 + 二期延后）",
    "",
    renderManualChecklist(items),
  ].join("\n");
}

/** 渲染 12 节 Markdown 说明书（纯函数；同输入两次调用逐字节一致） */
export function renderDesignDoc(input: DesignDocInput): string {
  const sc = input.scorecard;
  const toc = DOC_SECTIONS.map((s) => `${s.no}. ${s.title}`).join("\n");
  const head = [
    `# ${input.manifest.name} 设计说明书 v${input.manifest.version}`,
    "",
    `> 生成：govio-model 说明书渲染器（确定性；无时钟、无随机）· DSL 指纹 \`${sc.model.fingerprint}\``,
    "> 一期口径：3NF；Scorecard 为参考值（暂不启用阈值）；门槛 = 必须修（error）级问题为 0。",
    "",
    "**目录**",
    toc,
  ].join("\n");
  const sections = [
    sectionOverview,
    sectionMatrix,
    sectionTables,
    sectionGovernance,
    sectionRelations,
    sectionFindings,
    sectionAggregationPlaceholder,
    sectionElementRegistry,
    sectionCoverage,
    sectionQuality,
    sectionScorecard,
    sectionAppendix,
  ];
  const body = sections.map((render, i) => {
    const meta = DOC_SECTIONS[i]!;
    return `## ${meta.no}. ${meta.title}\n\n${render(input)}`;
  });
  return [head, ...body, ""].join("\n\n");
}
