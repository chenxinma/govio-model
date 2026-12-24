/**
 * check 桥：ws `check` 消息 → 内核 checkProject（带 drafts 覆盖）→ 可序列化子集。
 *
 * 画布要的三样东西都从同一次 parse 出：model JSON（渲染源）、findings（钉节点）、
 * PositionIndex 旁路（表/字段/ref 的行列 + 块行范围，双向定位用）。
 */
import { buildPositions } from "../src/dsl/positions.ts";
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

  const anchors: WSAnchors = { tables: {}, fields: {}, refs: [], ranges: {} };
  const parsed = report.parsed;
  if (parsed?.ok && parsed.database) {
    const positions = buildPositions(parsed.database, parsed.entry);
    for (const name of positions.tableNames()) {
      const p = positions.table(name);
      if (!p) continue;
      anchors.tables[name] = {
        path: p.path, line: p.line, column: p.column,
        ...(p.endLine !== undefined ? { endLine: p.endLine } : {}),
      };
      anchors.ranges[name] = { path: p.path, startLine: p.line, endLine: p.endLine ?? p.line };
      for (const [fname, fp] of positions.fields(name) ?? [])
        anchors.fields[`${name}.${fname}`] = { path: fp.path, line: fp.line, column: fp.column };
    }
    for (let i = 0; i < positions.refCount(); i++) {
      const rp = positions.ref(i);
      if (rp) anchors.refs.push({ path: rp.path, line: rp.line, column: rp.column });
    }
  }

  return {
    ok: report.ok,
    findings,
    states: report.rules.states,
    anchors,
    ...(parsed?.json ? { model: parsed.json } : {}),
    summary: summarize(findings),
  };
}