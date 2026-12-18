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
import { buildPositions } from "../dsl/positions.ts";
import { normalizeTypes } from "../dsl/normalize-types.ts";
import { parseModel, resolveUse } from "../dsl/parse.ts";
import type { ParsedModel } from "../dsl/parse.ts";
import { validateModelMetadata } from "../dsl/metadata.ts";
import type { Finding } from "../dsl/types.ts";
import { compareFindings, toPrComment } from "../dsl/types.ts";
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
}

export interface ProjectReport {
  ok: boolean;
  manifest?: ModelManifest;
  parsed?: ParsedModel;
  /** 语法（DSL-）+ schema（META-）+ 配置（CFG-）+ 规则（码组）四类 findings，已全局排序 */
  findings: Finding[];
  rules: EngineReport;
  gate: GateVerdict;
  namingPack: NamingPack;
  checks: CheckDef[];
}

/** 跑一个工程的全量校验（保存 / 出说明书 / 定稿三个时机都用它） */
export function checkProject(opts: CheckProjectOptions): ProjectReport {
  const findings: Finding[] = [];

  // 1) 工程清单
  const loaded = loadManifest(opts.manifestPath);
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
  const namingPack = packPath ? loadNamingPack(packPath) : loadNamingPack("config/naming.default.yaml");
  findings.push(...namingPack.findings);

  // 4) DSL 解析（闭包收集多文件）
  const parsed = parseFromManifest(manifest);
  findings.push(...parsed.findings);
  if (!parsed.ok || !parsed.database || !parsed.json) {
    return {
      ok: false,
      manifest,
      parsed,
      findings: findings.sort(compareFindings),
      rules: { findings: [], states: {}, skipped: [], unimplemented: [], errors: [] },
      gate: { pass: false, blocking: [], referenceOnly: manifest.gate.mode === "reference_only" },
      namingPack,
      checks: checksLoaded.checks,
    };
  }

  // 5) 类型归一（R1）——必须在任何 DDL 导出之前
  normalizeTypes(parsed.database, parsed.json);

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
    rules: report,
    gate: evaluateGate(findings, manifest),
    namingPack,
    checks: checksLoaded.checks,
  };
}

/** 按 manifest.inputs.entry 递归收集并解析（多文件工程靠 `use * from`，F6） */
function parseFromManifest(manifest: ModelManifest): ParsedModel {
  const entry = manifest.inputs.entry;
  let text: string;
  try {
    text = readFileSync(entry, "utf8");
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
  // 同步版本的多文件收集：先扫 use 闭包再一次性挂载
  const sources = collectSync(entry, text);
  return parseModel(sources, entry);
}

function collectSync(entry: string, text: string): { path: string; text: string }[] {
  const out = new Map<string, string>();
  const queue: [string, string][] = [[entry, text]];
  while (queue.length > 0) {
    const [p, t] = queue.shift() as [string, string];
    if (out.has(p)) continue;
    out.set(p, t);
    for (const m of t.matchAll(/^\s*use\s+\*\s+from\s+['"]([^'"]+)['"]/gm)) {
      const spec = m[1];
      if (!spec) continue;
      const dep = resolveUse(p, spec);
      if (out.has(dep)) continue;
      try {
        queue.push([dep, readFileSync(dep, "utf8")]);
      } catch {
        out.set(dep, ""); // 让 DBML 报「依赖不存在」而不是在这里抛（D28）
      }
    }
  }
  return [...out.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([path, t]) => ({ path, text: t }));
}

function emptyReport(findings: Finding[]): ProjectReport {
  findings.sort(compareFindings);
  return {
    ok: false,
    findings,
    rules: { findings: [], states: {}, skipped: [], unimplemented: [], errors: [] },
    gate: { pass: false, blocking: findings.filter((f) => f.severity === "error"), referenceOnly: false },
    namingPack: loadNamingPack("config/naming.default.yaml"),
    checks: [],
  };
}

/** 导出给 CLI / PR 集成：findings → `path:line:code:message` 行内评论（A7） */
export function toPrComments(findings: Finding[]): string {
  return findings.map(toPrComment).join("\n");
}

/** 按 severity 汇总（说明书第 6/11 节用） */
export function summarize(findings: Finding[]): Record<string, number> {
  const out: Record<string, number> = { error: 0, warn: 0, info: 0, unknown: 0 };
  for (const f of findings) out[f.severity] = (out[f.severity] ?? 0) + 1;
  return out;
}
