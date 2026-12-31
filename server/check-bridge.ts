/**
 * check 桥：ws `check` 消息 → 内核 checkProject（带 drafts 覆盖）→ 可序列化子集。
 *
 * 画布要的三样东西都从同一次 parse 出：model JSON（渲染源）、findings（钉节点）、
 * PositionIndex 旁路（表/字段/ref 的行列 + 块行范围，双向定位用）。
 */
import { buildPositions, toAnchorSet } from "../src/dsl/positions.ts";
import { compareFindings } from "../src/dsl/types.ts";
import { checkProject, summarize } from "../src/semantics/engine.ts";
import type { Needs } from "../src/semantics/checks.ts";
import type { WSAnchors, WSCheckResult } from "../shared/ws-protocol.ts";
import { manifestClientPath } from "./project.ts";
import type { Project } from "./project.ts";

/**
 * Studio 的校验档位：编辑态手上只有 DSL 文本 + **内存里的工程清单（config 就是指 manifest）**。
 * Tier-1+（materials / tds / graph / reverse / stats / datasource）仍缺，按 D28 降 `unknown`
 * —— 画布实时校验不为拿外部输入去连库或读素材。
 */
export const STUDIO_AVAILABLE: readonly Needs[] = ["dsl", "config"];

export function runCheck(project: Project, drafts: Record<string, string>): WSCheckResult {
  // manifest 注入：project.ts 已把 entry 归一成 cwd 可解析的形状，不让内核重读盘
  const report = checkProject({
    manifestPath: project.manifestPath,
    manifest: project.manifest,
    available: STUDIO_AVAILABLE,
    drafts,
  });
  // 注入 manifest 时内核跳过 loadManifest 的加载期 findings（契约：调用方呈报），
  // 这里与 checkProject 结果合并并沿用同一全局排序纪律（severity → code → path → line → column）。
  // 路径统一成客户端形态：反斜杠转 POSIX；工程清单路径用相对路径（与 ready.manifest.path /
  // 设置面板一致），否则 Windows 绝对入口下 findings 对不上 files / manifest。
  const manifestClient = manifestClientPath(project.manifestPath);
  const manifestAbs = project.manifestPath.replace(/\\/g, "/");
  const toClientPath = (p: string): string => {
    const posix = p.replace(/\\/g, "/");
    return posix === manifestAbs ? manifestClient : posix;
  };
  const findings = [...project.manifestFindings, ...report.findings]
    .map((f) => ({ ...f, path: toClientPath(f.path) }))
    .sort(compareFindings);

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