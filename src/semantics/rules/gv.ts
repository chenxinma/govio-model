/**
 * GV 组：治理与责任（一期 15 条，M3）。
 *
 * 三条判据来源，都不猜：
 *   1. **三层继承**（R14）：表级 metadata → **domain 级（T4 归属表）** → 工程级（model.yaml）。
 *      继承解析在 `governance/inherit.ts`（第二层是本任务的 M3 新增），规则只读结果。
 *   2. **素材/图谱/TDS 注入**（D28）：`needs` 里写了 materials/tds/graph 的规则，缺输入时
 *      引擎直接跳过并降 unknown；规则内部再做一层「快照为空 → 不判」的防御。
 *   3. **changeSet**（G2）：GV-013 判「published 之后被改却没变更单」，无基线时降 unknown。
 *
 * GV-012（未过门槛却标定稿）需要「本轮 error 级 findings」这一跨规则输入 —— 与 SC 组同款，
 * 它由 `runGvPost` 在规则链之后跑一遍（**不是**注册表里的普通规则），结果合并回同一条链。
 */
import type { ModelJson, TableJson } from "../../dsl/parse.ts";
import type { Finding, Severity } from "../../dsl/types.ts";
import { compareFindings } from "../../dsl/types.ts";
import type { CheckDef } from "../checks.ts";
import type { ModelManifest } from "../../project/manifest.ts";
import { changeSetSummary } from "../../dsl/change-set.ts";
import { DEFAULT_SENSITIVE_KEYWORDS, govValue, govSource, hasRetention, hitsSensitiveName, isPersonalSensitivity, resolveGovernance } from "../../governance/inherit.ts";
import { ok, paramStrings, unknown, unknownSilent, violation, violations } from "../rule.ts";
import type { FieldCtx, ModelCtx, RuleDefinition, TableCtx, TriState } from "../rule.ts";
import { fieldAt, modelAt, tableAt } from "./anchors.ts";
import { metaStr } from "./model-index.ts";

type Meta = Record<string, { value?: unknown; type?: string }> | undefined;

const domainOfTable = (t: TableJson): string | undefined => metaStr(t.metadata, "domain");

/** 表的三层继承解析（规则里反复用到，封装一次保证口径一致） */
const resolveFor = (ctx: TableCtx) =>
  resolveGovernance({
    manifest: ctx.manifest,
    materials: ctx.materials,
    tableMeta: ctx.table.metadata as Meta,
    domain: domainOfTable(ctx.table),
  });

/** 继承来源的人可读标注（消息里说清「表级没写、靠哪层继承」） */
const origin = (src: string | undefined): string =>
  src === undefined ? "未声明" : src === "table" ? "表级" : src === "domain" ? "T4 domain 级继承" : "工程级继承";

// ---- GV-001 缺 owner（error）----
const GV001: RuleDefinition = {
  code: "GV-001",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (govValue(resolveFor(ctx), "owner") !== undefined) return ok();
    return violation(
      `表 "${ctx.table.name}" 在表级、domain 级（T4）与工程级都没有 owner —— ` +
      `Owner 是对数据定义与质量**负责**的业务角色，缺失即无人可追`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- GV-002 缺 steward（error）----
const GV002: RuleDefinition = {
  code: "GV-002",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (govValue(resolveFor(ctx), "steward") !== undefined) return ok();
    return violation(
      `表 "${ctx.table.name}" 在表级、domain 级（T4）与工程级都没有 steward —— ` +
      `Steward 是维护定义/术语/码值的责任人，缺失即定义无人维护（R14 允许在 T4 里按 domain 声明一次）`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- GV-003 缺 custodian（warn）----
const GV003: RuleDefinition = {
  code: "GV-003",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (govValue(resolveFor(ctx), "custodian") !== undefined) return ok();
    return violation(
      `表 "${ctx.table.name}" 没有 custodian（技术保管：存储/装载/运维）——` +
      `运维问题会回流给业务 Owner，责任边界不清`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- GV-004 三角色混填（warn）----
const GV004: RuleDefinition = {
  code: "GV-004",
  scope: "table",
  run: (ctx: TableCtx) => {
    const res = resolveFor(ctx);
    const owner = govValue(res, "owner");
    const steward = govValue(res, "steward");
    const custodian = govValue(res, "custodian");
    if (owner === undefined || steward === undefined || custodian === undefined) return ok();
    if (!(owner === steward && steward === custodian)) return ok();
    // 有说明即不报（spec §1.3 允许小团队合并但要写清楚）；note 为空字符串/null 都不算说明
    const note = typeof ctx.table.note === "string" ? ctx.table.note.trim() : "";
    if (ctx.str("definition") !== undefined || note.length > 0) return ok();
    return violation(
      `表 "${ctx.table.name}" 的 owner = steward = custodian = "${owner}" 且无说明 —— ` +
      `三角色混同是治理落不了地的常见根因，至少要写一段说明为什么小团队可合并（spec §1.3）`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- GV-005 缺权威源（error）----
const GV005: RuleDefinition = {
  code: "GV-005",
  scope: "table",
  run: (ctx: TableCtx) => {
    const res = resolveFor(ctx);
    if (govValue(res, "system_of_record") !== undefined) return ok();
    return violation(
      `表 "${ctx.table.name}" 没有 system_of_record（权威数据源）—— ` +
      `BCBS 239 的授权数据源声明缺失，冲突时无法判定"以谁为准"`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- GV-006 权威源与来源不一致（warn）----
const sameSource = (a: string, b: string): boolean => {
  const norm = (x: string) => x.toLowerCase().split(".").filter((p) => p.length > 0).pop() ?? x.toLowerCase();
  return norm(a) === norm(b);
};
const GV006: RuleDefinition = {
  code: "GV-006",
  scope: "table",
  run: (ctx: TableCtx) => {
    const sor = govValue(resolveFor(ctx), "system_of_record");
    const source = metaStr(ctx.table.metadata, "source");
    if (sor === undefined || source === undefined) return ok();
    if (sameSource(sor, source)) return ok();
    return violation(
      `表 "${ctx.table.name}" 的 source="${source}" 与 system_of_record="${sor}" 指向不同系统 —— ` +
      `来源是"这一层从哪搬来"，权威源是"这条数据的真相在哪"；两者不同必须写清为什么`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- GV-007 CDE 未标识（warn，needs dsl+materials+graph）----
const GV007: RuleDefinition = {
  code: "GV-007",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const cde = ctx.graph?.cde;
    if (!cde || cde.length === 0) return ok();
    const element = `${ctx.table.name}.${ctx.field.name}`;
    const flagged = cde.includes(element) || cde.includes(ctx.field.name);
    if (!flagged) return ok();
    if (ctx.fbool("cde") === true) return ok();
    return violation(
      `列 "${element}" 被素材/图谱标为**关键数据元素（CDE）**，但模型未标 \`cde: true\` —— ` +
      `CDE 是更严阈值与优先校验的入口，标识不上就会漏掉重点字段`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GV-008 敏感列未分级（error，needs dsl+materials）----
const GV008: RuleDefinition = {
  code: "GV-008",
  scope: "field",
  run: (ctx: FieldCtx) => {
    if (ctx.materials === undefined) return unknownSilent();
    if (ctx.fstr("sensitivity") !== undefined) return ok();
    const configured = paramStrings(ctx, "sensitive_keywords");
    const keywords = configured.length > 0 ? configured : DEFAULT_SENSITIVE_KEYWORDS;
    const hit = hitsSensitiveName(ctx.field.name, keywords);
    if (hit === undefined) return ok();
    return violation(
      `列 "${ctx.table.name}.${ctx.field.name}" 命中敏感词根「${hit}」但未声明 sensitivity（分级分类）—— ` +
      `未分级的疑似个人信息列无法进入合规评审（GB/T 43697）`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GV-009 个人信息缺脱敏或保留期（error）----
const GV009: RuleDefinition = {
  code: "GV-009",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const sensitivity = ctx.fstr("sensitivity");
    if (sensitivity === undefined || !isPersonalSensitivity(sensitivity)) return ok();
    const masking = ctx.fstr("masking");
    const retention = ctx.fstr("retention") ?? ctx.str("retention");
    if (masking !== undefined && hasRetention(retention)) return ok();
    const missing = [masking === undefined ? "脱敏说明（masking）" : undefined, hasRetention(retention) ? undefined : "保留期（retention）"].filter(
      (x): x is string => x !== undefined
    );
    return violation(
      `列 "${ctx.table.name}.${ctx.field.name}" 是个人信息（sensitivity="${sensitivity}"）但缺 ${missing.join(" 与 ")} —— ` +
      `个人信息"可保留多久、要不要脱敏"必须写在模型里，否则只能靠人记`,
      fieldAt(ctx, ctx.table.name, ctx.field.name)
    );
  },
};

// ---- GV-010 缺保留期（warn）----
const GV010: RuleDefinition = {
  code: "GV-010",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (hasRetention(metaStr(ctx.table.metadata, "retention"))) return ok();
    const fieldRetention = (ctx.table.fields ?? []).some((f) => hasRetention(metaStr(f.metadata, "retention")));
    if (fieldRetention) return ok();
    return violation(
      `表 "${ctx.table.name}" 未声明 retention（表级或列级）—— 保留期是合规与容量规划的硬约束`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- GV-011 缺更新频率/时效（warn）----
const GV011: RuleDefinition = {
  code: "GV-011",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (metaStr(ctx.table.metadata, "update_frequency") !== undefined) return ok();
    if (metaStr(ctx.table.metadata, "freshness_sla") !== undefined) return ok();
    return violation(
      `表 "${ctx.table.name}" 既无 update_frequency 也无 freshness_sla —— 消费方无法判断"这数据多新"（ODCS slaProperties）`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- GV-013 已发布模型无变更单（error，依赖 G2 ChangeSet）----
const GV013: RuleDefinition = {
  code: "GV-013",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const cs = ctx.changeSet;
    if (cs === undefined) return unknown("无基线模型，无法判定「published 后是否被改」——ChangeSet 未计算（D28）", modelAt(ctx));
    const summary = changeSetSummary(cs);
    if (!summary.changed) return ok();

    // 声明了 published 的元素（工程级或表级）
    const published: string[] = [];
    if (ctx.manifest.lifecycle_state === "published") published.push("工程级 lifecycle_state");
    for (const t of ctx.tables) if (metaStr(t.metadata, "lifecycle_state") === "published") published.push(`表 ${t.name}`);
    if (published.length === 0) return ok();

    // 变更单：表级 change_set 或工程清单里的 change_set
    const changeSetIds = new Set<string>();
    for (const t of ctx.tables) {
      const id = metaStr(t.metadata, "change_set");
      if (id !== undefined) changeSetIds.add(id);
    }
    const raw = ctx.manifest.raw as { change_set?: unknown };
    if (typeof raw.change_set === "string" && raw.change_set.trim().length > 0) changeSetIds.add(raw.change_set.trim());
    if (changeSetIds.size > 0) return ok();

    return violation(
      `${published.join("、")} 已发布，但相对基线有 ${summary.count} 处结构变更且未声明 \`change_set\` —— ` +
      `已发布模型只能追加式演进，改动必须带变更单号（C5 变更承诺 / 证据包 10-执行）`,
      modelAt(ctx)
    );
  },
};

// ---- GV-014 责任人不在归属表（warn，needs dsl+materials）----
const GV014: RuleDefinition = {
  code: "GV-014",
  scope: "table",
  run: (ctx: TableCtx) => {
    if (ctx.materials === undefined) return unknownSilent();
    if (!ctx.materials.present.includes("stewards")) return unknownSilent(); // T4 缺 → CV-007 统一报
    const known = new Set<string>();
    for (const row of ctx.materials.stewards)
      for (const name of [row.owner, row.steward, row.custodian, row.approver])
        if (name !== undefined && name.length > 0) known.add(name);
    const res = resolveFor(ctx);
    const unknownNames: string[] = [];
    for (const key of ["owner", "steward"] as const) {
      const value = govValue(res, key);
      if (value === undefined) continue;
      if (known.has(value)) continue;
      unknownNames.push(`${key}="${value}"（${origin(govSource(res, key))}）`);
    }
    if (unknownNames.length === 0) return ok();
    return violation(
      `表 "${ctx.table.name}" 的责任人不在 T4 归属表里：${unknownNames.join("、")} —— ` +
      `归属表是 CODEOWNERS 与派单的唯一来源，写不进表里的人批不到 PR`,
      tableAt(ctx, ctx.table.name)
    );
  },
};

// ---- GV-015 domain 无归属（error）----
const GV015: RuleDefinition = {
  code: "GV-015",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const domains = [...new Set(ctx.tables.map(domainOfTable).filter((d): d is string => d !== undefined))].sort();
    const results = domains.map((domain) => {
      const res = resolveGovernance({ manifest: ctx.manifest, materials: ctx.materials, tableMeta: {}, domain });
      if (govValue(res, "owner") !== undefined || govValue(res, "steward") !== undefined) return ok();
      return violation(
        `主题域 "${domain}" 继承不到 owner/steward（T4 无该 domain 行，工程级也没声明）—— ` +
        `主题域是 CODEOWNERS 的派单粒度，无归属的域所有变更都无人认领`,
        modelAt(ctx)
      );
    });
    return violations(results);
  },
};

export const GV_RULES: readonly RuleDefinition[] = [
  GV001, GV002, GV003, GV004, GV005, GV006, GV007, GV008, GV009, GV010, GV011, GV013, GV014, GV015,
];

// ---- GV-012：Scorecard 同款的「后置一遍」----

export interface GvPostInput {
  manifest: ModelManifest;
  /** model.yaml 路径（工程级结论的锚点；缺省退回 DSL 入口） */
  manifestPath: string;
  checks: readonly CheckDef[];
  /** 规则链在这一步之前的 findings（GV-012 只看别人的 error，不看自己） */
  findings: readonly Finding[];
  /** 表级 lifecycle_state 的检查对象（表级 approved 也要拦） */
  tables: readonly TableJson[];
  entryPath: string;
}

export interface GvPostReport {
  findings: Finding[];
  states: Record<string, TriState>;
  /** 码表里没启用 / 没这条 → 跳过 */
  skipped: string[];
}

/**
 * GV-012 未过门槛却标定稿（error）。
 *
 * 为什么后置：判据是「存在 error 级 findings」，而 findings 由规则链产生 —— 放进同一遍
 * 会自己判自己（同 SC 组的循环问题）。后置一遍后，结果仍合并回同一条检查链：
 * 门槛、说明书第 11 节、PR 评论看到的是同一份 states（与 M5 的 SC 处理方式一致）。
 */
export function runGvPost(input: GvPostInput): GvPostReport {
  const def = input.checks.find((c) => c.code === "GV-012");
  if (!def || !def.enabled) return { findings: [], states: {}, skipped: ["GV-012"] };

  const anchors = (): string[] => {
    const out: string[] = [];
    if (input.manifest.lifecycle_state === "approved") out.push(`工程级 lifecycle_state=approved`);
    for (const t of [...input.tables].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)))
      if (metaStr(t.metadata, "lifecycle_state") === "approved") out.push(`表 ${t.name}（lifecycle_state=approved）`);
    return out;
  };

  const approved = anchors();
  if (approved.length === 0) return { findings: [], states: { "GV-012": "consistent" }, skipped: [] };

  // 阻塞口径 = 本轮 error 级 findings（含语法/schema 类），只排除 GV-012 自己
  const blocking = input.findings
    .filter((f) => f.code !== "GV-012" && input.manifest.gate.block_on.includes(f.severity))
    .sort(compareFindings);
  if (blocking.length === 0) return { findings: [], states: { "GV-012": "consistent" }, skipped: [] };

  const codes = [...new Set(blocking.map((f) => f.code))].sort();
  const severity: Severity = def.severity;
  const path = input.manifestPath.length > 0 ? input.manifestPath : input.entryPath;
  return {
    findings: [
      {
        code: "GV-012",
        severity,
        path,
        line: 1,
        column: 1,
        message:
          `${approved.join("、")}，但本轮仍有 ${blocking.length} 条 error 级 findings（${codes.join("、")}）—— ` +
          `定稿必须先清零（一期唯一门槛 = error = 0，D17）；确认要放行请切 gate.mode=reference_only 并在证据包留痕`,
        source: "rule",
      },
    ],
    states: { "GV-012": "conflict" },
    skipped: [],
  };
}

/** GV-012 需要在引擎里后置（不在注册表里） */
export const GV_POST_CODES: readonly string[] = ["GV-012"];

