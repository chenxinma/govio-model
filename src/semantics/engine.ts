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
import type { EngineReport, GateVerdict, Materials, RuleInput, TdsSnapshot } from "./rule.ts";
import { ALL_RULES, buildRegistry } from "./rules/index.ts";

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
  graph?: RuleInput["graph"];
  /** 规范包路径；缺省用 manifest.naming_pack，再缺省用内置默认包 */
  namingPackPath?: string;
  /** 工程级规则覆盖文件；缺省用 manifest.checks.file */
  checksOverridePath?: string;
  /**
   * 编辑器 draft 覆盖表（工程相对路径 → 未保存文本）。
   * 命中的文件不读磁盘 —— 实时预览渲染的是 buffer（draft 模型，画布三栏用）。
   */
  drafts?: Readonly<Record<string, string>>;
}

export interface ProjectReport {
  ok: boolean;
  manifest?: ModelManifest;
  parsed?: ParsedModel;
  /** 语法（DSL-）+ schema（META-）+ 配置（CFG-）+ 规则（码组）四类 findings，已全局排序 */
  findings: Finding[];
  /** 类型归一改写记录（RV-004 与说明书附录消费） */
  typeRewrites: TypeRewrite[];
  rules: EngineReport;
  gate: GateVerdict;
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
  const parsed = parseFromManifest(manifest, opts.drafts);
  findings.push(...parsed.findings);
  if (!parsed.ok || !parsed.database || !parsed.json) {
    return {
      ok: false,
      manifest,
      parsed,
      findings: findings.sort(compareFindings),
      typeRewrites: [],
      rules: { findings: [], states: {}, skipped: [], unimplemented: [], errors: [] },
      gate: { pass: false, blocking: [], referenceOnly: manifest.gate.mode === "reference_only" },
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
  };
  const report = runRules(buildRegistry(ALL_RULES), checksLoaded.checks, input, {
    ...(opts.available ? { available: opts.available } : {}),
  });
  findings.push(...report.findings);

  findings.sort(compareFindings);
  return {
    ok: true,
    manifest,
    parsed,
    findings,
    typeRewrites: rewrites,
    rules: report,
    gate: evaluateGate(findings, manifest),
    namingPack,
    checks: checksLoaded.checks,
  };
}

/** 按 manifest.inputs.entry 递归收集并解析（多文件工程靠 `use * from`，F6） */
function parseFromManifest(manifest: ModelManifest, drafts?: Readonly<Record<string, string>>): ParsedModel {
  const entry = manifest.inputs.entry;
  const norm = (p: string): string => p.split("\\").join("/");
  let text: string;
  try {
    text = drafts?.[norm(entry)] ?? readFileSync(entry, "utf8");
  } catch {
    return {
      ok: false,
      findings: [{
        code: "CFG-060", severity: "error", path: manifest.inputs.entry, line: 1, column: 1,
        message: `DSL 入口文件不存在或不可读：${entry}（model.yaml 的 inputs.entry 指向它）`,
        source: "rule",
      }],
      entry,
      sources: [],
    };
  }
  const sources = collectSources(entry, drafts);
  return parseModel(sources, entry);
}

function emptyReport(findings: Finding[]): ProjectReport {
  findings.sort(compareFindings);
  return {
    ok: false,
    findings,
    typeRewrites: [],
    rules: { findings: [], states: {}, skipped: [], unimplemented: [], errors: [] },
    gate: { pass: false, blocking: findings.filter((f) => f.severity === "error"), referenceOnly: false },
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
