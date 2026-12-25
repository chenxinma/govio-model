/**
 * `.github/CODEOWNERS` 生成（M3 · spec §1.3 / §6.1，来源 T4 归属表）。
 *
 * 语义：PR 派单是治理落地的最小闭环——**谁拥有这个主题域，谁就是这条 `models/<domain>/**`
 * 变更的 reviewer**（"未获批准不得 lifecycle_state: 定稿"的前提）。
 *
 * 纪律：
 *   · 来源唯一 = T4 `stewards.csv`（domain / owner / steward），缺归属的 domain 出一条注释，
 *     **不替它们编造**（D28）；表级覆盖不参与 CODEOWNERS（GitHub 只认路径）。
 *   · 确定性：domain 排序、同一行内 owner 在 steward 之前，名称去重后按声明序。
 *   · GitHub 只认 `@handle`；中文/工号形式的责任人不做任何转换（转错比不转更糟），
 *     交由人补映射（`approver` 列相同处理）。
 */
import type { ModelManifest } from "../project/manifest.ts";
import type { Materials } from "../templates/index.ts";

/** 归属表里可以当 reviewer 的角色（顺序即 CODEOWNERS 里的书写顺序） */
const REVIEWER_ROLES = ["owner", "steward"] as const;

/** `@` 前缀：已是 handle 形态则原样，否则补 `@`（GitHub 语义）；空白名返回 undefined */
export function toHandle(name: string | undefined): string | undefined {
  const v = (name ?? "").trim();
  if (v.length === 0) return undefined;
  if (/^@/.test(v)) return v.replace(/\s+/g, "-");
  return `@${v.replace(/\s+/g, "-")}`;
}

export interface CodeownersInput {
  manifest: Pick<ModelManifest, "governance">;
  materials?: Materials | undefined;
  /** 模型里出现的 domain（用于发现「T4 没覆盖到」的主题域） */
  domains?: readonly string[] | undefined;
  /** 模型工程在仓库里的路径前缀（默认 `models`） */
  pathPrefix?: string | undefined;
}

export interface CodeownersResult {
  content: string;
  /** T4 没给出 owner/steward 的 domain（GV-015 的同一缺口，这里只提示） */
  uncovered: string[];
}

/**
 * 生成 CODEOWNERS 文本（纯函数）。
 * 首行注释固定说明来源与「不要手改」，便于人一眼看出这是生成物。
 */
export function buildCodeowners(input: CodeownersInput): CodeownersResult {
  const prefix = (input.pathPrefix ?? "models").replace(/\/+$/, "");
  const byDomain = new Map<string, { owner?: string | undefined; steward?: string | undefined }>();
  for (const row of input.materials?.stewards ?? []) {
    if (row.domain.length === 0) continue;
    byDomain.set(row.domain, { owner: row.owner, steward: row.steward });
  }

  const domains = [...new Set([...byDomain.keys(), ...(input.domains ?? [])].filter((d) => d.length > 0))].sort();
  const lines: string[] = [
    "# 由 T4 归属表（materials/stewards.csv）生成 —— 不要手改；改归属请改素材后重新生成。",
    "# 生成器：src/governance/codeowners.ts（M3，确定性：domain 排序、无时间戳）",
    "",
  ];
  const uncovered: string[] = [];
  for (const domain of domains) {
    const entry = byDomain.get(domain);
    const handles: string[] = [];
    for (const role of REVIEWER_ROLES) {
      const h = toHandle(entry?.[role]);
      if (h !== undefined && !handles.includes(h)) handles.push(h);
    }
    if (handles.length === 0) {
      uncovered.push(domain);
      lines.push(`# ${domain}：T4 未给出 owner/steward → 该主题域暂无 reviewer（GV-015）`);
      continue;
    }
    lines.push(`/${prefix}/${domain}/**  ${handles.join(" ")}`);
  }

  // 工程兜底：未被上面任何 domain 规则命中的路径，指给工程级 owner/steward（缺失则注释掉）
  const projectHandles = REVIEWER_ROLES.map((r) => toHandle(input.manifest.governance[r])).filter(
    (h): h is string => h !== undefined
  );
  const unique = [...new Set(projectHandles)];
  if (unique.length > 0) lines.push("", `*  ${unique.join(" ")}`);
  else lines.push("", "# 工程级 owner/steward 未声明 → 无兜底 reviewer（GV-001/GV-002）");

  return { content: `${lines.join("\n").replace(/\n+$/, "")}\n`, uncovered };
}

/** 便捷：只要文本 */
export function renderCodeowners(input: CodeownersInput): string {
  return buildCodeowners(input).content;
}
