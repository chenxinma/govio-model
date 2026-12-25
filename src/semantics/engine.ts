/**
 * 校验门面：一个模型工程 → findings + 门槛结论。
 *
 * 这是 M2 要求的**端到端竖切**：DSL 文本 → parse → 位置索引 → 规则引擎 → findings
 * → 门槛判定 → PR 评论格式。之后的 98 条规则都挂在这条链上，不再动骨架。
 *
 * 全链降级纪律（D28）：任何一环失败都返回 findings 而不是抛错，
 * 让编辑器、CI、Agent 回喂循环都能拿到可定位的诊断。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildPositions } from "../dsl/positions.ts";
import { normalizeTypes } from "../dsl/normalize-types.ts";
import { collectSources, parseModel } from "../dsl/parse.ts";
import type { ParsedModel } from "../dsl/parse.ts";
import type { DslSource } from "../dsl/types.ts";
import { validateModelMetadata } from "../dsl/metadata.ts";
import type { Finding, TypeRewrite } from "../dsl/types.ts";
import { compareFindings } from "../dsl/types.ts";
import { formatPrComments } from "./report-format.ts";
import { loadManifest } from "../project/manifest.ts";
import type { ModelManifest } from "../project/manifest.ts";
import { loadChecks } from "./checks.ts";
import type { CheckDef, Needs } from "./checks.ts";
import { loadNamingPack } from "./naming-pack.ts";
import type { NamingPack } from "./naming-pack.ts";
import { evaluateGate, runRules } from "./rule.ts";
import type { EngineReport, GateVerdict, Materials, RuleInput, TdsSnapshot, GraphSnapshot } from "./rule.ts";
import { ALL_RULES, buildRegistry } from "./rules/index.ts";
import { runGvPost } from "./rules/gv.ts";
import type { ChangeSet } from "../dsl/change-set.ts";
import { buildScorecard, emptyScorecard } from "../scorecard/scorecard.ts";
import type { Scorecard } from "../scorecard/scorecard.ts";
import { runScChecks } from "../scorecard/sc.ts";

export interface CheckProjectOptions {
  /** model.yaml 路径 */
  manifestPath: string;
  /**
   * 注入已加载的 manifest（服务端 entry 归一场景：studio 把工程目录相对的 entry
   * 改写成绝对路径后再传进来）。提供时跳过 loadManifest 与其加载期 findings
   * （加载期 findings 由调用方自行呈报）。
   */
  manifest?: ModelManifest;
  /** 当前时机可用的输入；缺省 = 只跑 needs:[dsl]（编辑时防抖） */
  available?: readonly Needs[];
  /** 注入素材（Tier-1）；缺省 = 相关规则降 unknown */
  materials?: Materials;
  /** 注入 TDS 快照（Tier-2）；缺省 = 相关规则降 unknown */
  tds?: TdsSnapshot;
  /** 注入图谱快照（Tier-2）；缺省 = 相关规则降 unknown */
  graph?: GraphSnapshot;
  /** G2 的 DSL diff（GV-013）；缺省 = 无基线 → 降 unknown */
  changeSet?: ChangeSet;
  /** 规范包路径；缺省用 manifest.naming_pack，再缺省用内置默认包 */
  namingPackPath?: string;
  /** 工程级规则覆盖文件；缺省用 manifest.checks.file */
  checksOverridePath?: string;
  /**
   * 编辑器 draft 覆盖表（工程相对路径 → 未保存文本）。
   * 命中的文件不读磁盘 —— 实时预览渲染的是 buffer（draft 模型，画布三栏用）。
   */
  drafts?: Readonly<Record<string, string>>;
  /**
   * 上版 Scorecard 总分（pilot-log 最后一行）。
   * 缺省 = 无基线 → SC-005 降 unknown（D28），不阻塞。
   */
  previousTotal?: number | null;
}

export interface ProjectReport {
  ok: boolean;
  manifest?: ModelManifest;
  parsed?: ParsedModel;
  /** 参与解析的 DSL 源文件全文（说明书第 1 节指纹 + 第 12 节附录用） */
  dslSources: DslSource[];
  /** 语法（DSL-）+ schema（META-）+ 配置（CFG-）+ 规则（码组）四类 findings，已全局排序 */
  findings: Finding[];
  /** 类型归一改写记录（RV-004 与说明书附录消费） */
  typeRewrites: TypeRewrite[];
  rules: EngineReport;
  gate: GateVerdict;
  /** Scorecard（M5）：自动 7 类打分 + 人判 3 类未裁决（A10） */
  scorecard: Scorecard;
  namingPack: NamingPack;
  checks: CheckDef[];
}

/** 默认规范包随包发布，必须相对模块自身解析（否则 npx 下 cwd 是用户工程目录） */
const DEFAULT_NAMING_PACK_PATH = fileURLToPath(new URL("../../config/naming.default.yaml", import.meta.url));

/** 跑一个工程的全量校验（保存 / 出说明书 / 定稿三个时机都用它） */
export function checkProject(opts: CheckProjectOptions): ProjectReport {
  const findings: Finding[] = [];

  // 1) 工程清单（注入优先：studio 服务端已加载并归一 entry）
  const loaded = opts.manifest
    ? { manifest: opts.manifest, findings: [] as Finding[], path: opts.manifestPath }
    : loadManifest(opts.manifestPath);
  findings.push(...loaded.findings);
  if (!loaded.manifest) {
    return emptyReport(findings);
  }
  const manifest = loaded.manifest;

  // 2) 规则集（默认码表 + 工程级覆盖）
  const overridePath = opts.checksOverridePath
    ?? (manifest.checks.mode === "file" ? manifest.checks.file : undefined);
  const checksLoaded = loadChecks(overridePath ? { overrideFile: overridePath } : {});
  findings.push(...checksLoaded.findings);

  // 3) 规范包
  const packPath = opts.namingPackPath ?? manifest.naming_pack;
  const namingPack = packPath ? loadNamingPack(packPath) : loadNamingPack(DEFAULT_NAMING_PACK_PATH);
  findings.push(...namingPack.findings);

  // 4) DSL 解析（闭包收集多文件；drafts 覆盖磁盘）
  const loadedParsed = parseFromManifest(manifest, opts.drafts);
  const parsed = loadedParsed.parsed;
  const sources = loadedParsed.sources;
  findings.push(...parsed.findings);
  if (!parsed.ok || !parsed.database || !parsed.json) {
    const rules: EngineReport = { findings: [], states: {}, skipped: [], unimplemented: [], errors: [] };
    return {
      ok: false,
      manifest,
      parsed,
      findings: findings.sort(compareFindings),
      dslSources: sources,
      typeRewrites: [],
      rules,
      gate: { pass: false, blocking: [], referenceOnly: manifest.gate.mode === "reference_only" },
      scorecard: buildScorecard({ manifest, checks: checksLoaded.checks, rules, findings, sources }),
      namingPack,
      checks: checksLoaded.checks,
    };
  }

  // 5) 类型归一（R1）——必须在任何 DDL 导出之前
  const { rewrites } = normalizeTypes(parsed.database, parsed.json);

  // 6) 位置索引（F7）+ metadata schema 校验
  const positions = buildPositions(parsed.database, manifest.inputs.entry);
  findings.push(...validateModelMetadata(parsed.json, positions));

  // 7) 规则引擎
  const input: RuleInput = {
    manifest,
    model: parsed.json,
    positions,
    namingPack,
    ...(opts.materials ? { materials: opts.materials } : {}),
    ...(opts.tds ? { tds: opts.tds } : {}),
    ...(opts.graph ? { graph: opts.graph } : {}),
    ...(opts.changeSet ? { changeSet: opts.changeSet } : {}),
  };
  const report = runRules(buildRegistry(ALL_RULES), checksLoaded.checks, input, {
    ...(opts.available ? { available: opts.available } : {}),
  });
  findings.push(...report.findings);

  // 7b) GV-012 后置一遍（判据是「本轮 error findings」—— 同 SC 组，避免自指）
  const gvPost = runGvPost({
    manifest,
    manifestPath: opts.manifestPath,
    checks: checksLoaded.checks,
    findings,
    tables: (parsed.json.schemas ?? []).flatMap((s) => s.tables ?? []),
    entryPath: manifest.inputs.entry,
  });
  findings.push(...gvPost.findings);
  for (const [code, state] of Object.entries(gvPost.states)) report.states[code] = state;
  report.unimplemented = report.unimplemented.filter((c) => !gvPost.states[c]);
  report.skipped = report.skipped.filter((s) => gvPost.states[s.code] === undefined);

  // 8) Scorecard（M5）：自动 7 类按 check state 打分，人判 3 类记未裁决（A10）。
  //    先算一次供 SC 组使用（SC 只看分数与门槛，不含自己产出的留痕，避免自指）。
  const scorecardBase = buildScorecard({ manifest, checks: checksLoaded.checks, rules: report, findings, sources });

  // 9) SC 组 5 条：Scorecard 后置一遍（needs scorecard/human/config），
  //    结果合并回同一条检查链 —— 门槛、第 11 节、PR 评论看到的是同一份 states。
  const sc = runScChecks({
    manifest,
    checks: checksLoaded.checks,
    scorecard: scorecardBase,
    findings,
    ...(opts.manifestPath.length > 0 ? { manifestPath: opts.manifestPath } : {}),
    ...(opts.previousTotal !== undefined ? { previousTotal: opts.previousTotal } : {}),
  });
  findings.push(...sc.findings);
  for (const [code, state] of Object.entries(sc.states)) report.states[code] = state;
  const scHandled = new Set([...Object.keys(sc.states), ...sc.skipped]);
  report.skipped = report.skipped.filter((s) => !scHandled.has(s.code));
  report.unimplemented = report.unimplemented.filter((c) => !scHandled.has(c));

  findings.sort(compareFindings);
  // Scorecard 的 findings 计数含 SC 留痕（与说明书第 6 节同一口径），分数不受 SC 状态影响
  const scorecard = buildScorecard({ manifest, checks: checksLoaded.checks, rules: report, findings, sources });
  return {
    ok: true,
    manifest,
    parsed,
    findings,
    dslSources: sources,
    typeRewrites: rewrites,
    rules: report,
    gate: evaluateGate(findings, manifest),
    scorecard,
    namingPack,
    checks: checksLoaded.checks,
  };
}

/** 按 manifest.inputs.entry 递归收集并解析（多文件工程靠 `use * from`，F6） */
function parseFromManifest(
  manifest: ModelManifest,
  drafts?: Readonly<Record<string, string>>
): { parsed: ParsedModel; sources: DslSource[] } {
  const entry = manifest.inputs.entry;
  const norm = (p: string): string => p.split("\\").join("/");
  let text: string;
  try {
    text = drafts?.[norm(entry)] ?? readFileSync(entry, "utf8");
  } catch {
    return {
      sources: [],
      parsed: {
        ok: false,
        findings: [{
          code: "CFG-060", severity: "error", path: manifest.inputs.entry, line: 1, column: 1,
          message: `DSL 入口文件不存在或不可读：${entry}（model.yaml 的 inputs.entry 指向它）`,
          source: "rule",
        }],
        entry,
        sources: [],
      },
    };
  }
  const sources = collectSources(entry, drafts);
  return { parsed: parseModel(sources, entry), sources };
}

function emptyReport(findings: Finding[]): ProjectReport {
  findings.sort(compareFindings);
  return {
    ok: false,
    findings,
    dslSources: [],
    typeRewrites: [],
    rules: { findings: [], states: {}, skipped: [], unimplemented: [], errors: [] },
    gate: { pass: false, blocking: findings.filter((f) => f.severity === "error"), referenceOnly: false },
    scorecard: emptyScorecard(),
    namingPack: loadNamingPack(DEFAULT_NAMING_PACK_PATH),
    checks: [],
  };
}

/** 导出给 CLI / PR 集成：findings → `path:line:code:message` 行内评论（A7，唯一格式实现在 report-format.ts） */
export function toPrComments(findings: Finding[]): string {
  return formatPrComments(findings);
}

/** 按 severity 汇总（说明书第 6/11 节用） */
export function summarize(findings: Finding[]): Record<string, number> {
  const out: Record<string, number> = { error: 0, warn: 0, info: 0, unknown: 0 };
  for (const f of findings) out[f.severity] = (out[f.severity] ?? 0) + 1;
  return out;
}
