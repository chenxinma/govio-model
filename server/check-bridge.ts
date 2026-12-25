/**
 * check 桥：ws `check` 消息 → 内核 checkProject（带 drafts 覆盖）→ 可序列化子集。
 *
 * 画布要的三样东西都从同一次 parse 出：model JSON（渲染源）、findings（钉节点）、
 * PositionIndex 旁路（表/字段/ref 的行列 + 块行范围，双向定位用）。
 */
import { buildPositions, toAnchorSet } from "../src/dsl/positions.ts";
import { compareFindings } from "../src/dsl/types.ts";
import { checkProject, summarize } from "../src/semantics/engine.ts";
import type { WSAnchors, WSCheckResult } from "../shared/ws-protocol.ts";
import type { Project } from "./project.ts";

export function runCheck(project: Project, drafts: Record<string, string>): WSCheckResult {
  // manifest 注入：project.ts 已把 entry 归一成 cwd 可解析的形状，不让内核重读盘
  const report = checkProject({ manifestPath: project.manifestPath, manifest: project.manifest, drafts });
  // 注入 manifest 时内核跳过 loadManifest 的加载期 findings（契约：调用方呈报），
  // 这里与 checkProject 结果合并并沿用同一全局排序纪律（severity → code → path → line → column）
  const findings = [...project.manifestFindings, ...report.findings].sort(compareFindings);

  // 位置子集由 src 的 toAnchorSet 统一产出（verify:a5 断言的就是这份转换）
  const anchors: WSAnchors = report.parsed?.ok && report.parsed.database
    ? toAnchorSet(buildPositions(report.parsed.database, report.parsed.entry))
    : { tables: {}, fields: {}, refs: [], ranges: {} };
  const parsed = report.parsed;

  return {
    ok: report.ok,
    findings,
    states: report.rules.states,
    anchors,
    ...(parsed?.json ? { model: parsed.json } : {}),
    summary: summarize(findings),
  };
}