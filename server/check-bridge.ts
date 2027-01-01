/**
 * check 桥：ws `check` 消息 → 内核 checkProject（带 drafts 覆盖）→ 可序列化子集。
 *
 * 画布要的三样东西都从同一次 parse 出：model JSON（渲染源）、findings（钉节点）、
 * PositionIndex 旁路（表/字段/ref 的行列 + 块行范围，双向定位用）。
 */
import { buildPositions, toAnchorSet } from "../src/dsl/positions.ts";
import { normalizeSourcePath } from "../src/dsl/parse.ts";
import { compareFindings } from "../src/dsl/types.ts";
import { checkProject, summarize } from "../src/semantics/engine.ts";
import type { Needs } from "../src/semantics/checks.ts";
import type { WSAnchorPos, WSAnchors, WSCheckResult } from "../shared/ws-protocol.ts";
import { normalizeProjectDrafts, projectEntryKey, projectFindingPath } from "./project.ts";
import type { Project } from "./project.ts";

/**
 * Studio 的校验档位：编辑态手上只有 DSL 文本 + **内存里的工程清单（config 就是指 manifest）**。
 * Tier-1+（materials / tds / graph / reverse / stats / datasource）仍缺，按 D28 降 `unknown`
 * —— 画布实时校验不为拿外部输入去连库或读素材。
 */
export const STUDIO_AVAILABLE: readonly Needs[] = ["dsl", "config"];

export function runCheck(project: Project, drafts: Record<string, string>): WSCheckResult {
  // 源键、草稿键和诊断键全部工程相对；projectDir 只用于真实读盘，不受 cwd 影响。
  const canonicalDrafts = normalizeProjectDrafts(project, drafts);
  const entryKey = projectEntryKey(project);
  const report = checkProject({
    manifestPath: project.manifestPath,
    manifest: { ...project.manifest, inputs: { ...project.manifest.inputs, entry: entryKey } },
    projectDir: project.dir,
    available: STUDIO_AVAILABLE,
    drafts: canonicalDrafts,
  });
  // 注入 manifest 时内核跳过 loadManifest 的加载期 findings（契约：调用方呈报），
  // 这里与 checkProject 结果合并并沿用同一全局排序纪律（severity → code → path → line → column）。
  // 路径统一成客户端形态：反斜杠转 POSIX；工程清单路径用相对路径（与 ready.manifest.path /
  // 设置面板一致），否则 Windows 绝对入口下 findings 对不上 files / manifest。
  const sourceKeys = new Set([...(report.parsed?.sources ?? []), ...Object.keys(canonicalDrafts), "model.yaml"].map(normalizeSourcePath));
  const toClientPath = (path: string): string => projectFindingPath(project, path, sourceKeys);
  const findings = [...project.manifestFindings, ...report.findings]
    .map((f) => ({ ...f, path: toClientPath(f.path) }))
    .sort(compareFindings);

  // findings 与 anchors 必须使用同一文件键空间，不能只修诊断行而漏掉画布定位。
  const rawAnchors: WSAnchors = report.parsed?.ok && report.parsed.database
    ? toAnchorSet(buildPositions(report.parsed.database, report.parsed.entry))
    : { tables: {}, fields: {}, refs: [], ranges: {} };
  const anchorPath = <T extends { path: string }>(anchor: T): T => ({ ...anchor, path: toClientPath(anchor.path) });
  const anchorRecord = <T extends WSAnchorPos | WSAnchors["ranges"][string]>(record: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(record).map(([key, anchor]) => [key, anchorPath(anchor)]));
  const anchors: WSAnchors = {
    tables: anchorRecord(rawAnchors.tables),
    fields: anchorRecord(rawAnchors.fields),
    refs: rawAnchors.refs.map(anchorPath),
    ranges: anchorRecord(rawAnchors.ranges),
  };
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