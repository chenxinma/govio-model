/**
 * 导入动作的权限判定（M3 · G4 定点移植，来源 govio-map `server/permission-manager.ts`）。
 *
 * 参考实现是「交互式命令确认门 + 审计 sidecar」。素材导入没有命令面板，真正需要的
 * 只是它背后那条纪律：**动作分级 + 谁有权批 + 覆盖必须留痕**（D23 定点移植）。
 * 所以这里只保留一个纯策略函数与一条可复现的决策记录：
 *   · {@link authorizeImport}：本地素材直接导入；远程/外部来源或覆盖既有素材，
 *     要求 approver 角色，否则拒绝并给可读原因（fail-closed，不猜）；
 *   · {@link importAuditLine}：一行固定字段序的记录（**不含时间戳**，时间由调用方
 *     在显式字段里给，A1）；写不写盘由调用方决定。
 *
 * 与 `templates/` 的关系：导入器在解析 CSV 之前先过这道门，拒绝时只回一条 `MAT-008`，
 * 不读文件、不落内存。
 */

/** 导入面动作 */
export type ImportAction = "materials.read" | "materials.override" | "materials.import";

/** 素材来源：本地工作区文件 / 外部（TDS 导出、远端 URL、他人提交的 CSV） */
export type ImportSource = "local" | "remote";

export interface ImportRequest {
  action: ImportAction;
  /** 发起人（工程/人名，可为空 = 未声明身份） */
  actor?: string;
  /** 角色集合（owner / steward / custodian / architect / approver / viewer） */
  roles: readonly string[];
  source: ImportSource;
}

export interface ImportDecision {
  allow: boolean;
  /** 拒绝或放行的原因（人可读，进 MAT-008 的 message） */
  reason: string;
  /** 是否因为缺 approver 而拒绝（供调用方给「找谁批」的引导） */
  requiresApprover?: boolean;
}

/** 有权审批的角色（spec §1.3 的 RACI：Owner 批概念/定稿，Architect 批设计件） */
const APPROVER_ROLES: readonly string[] = ["approver", "owner", "architect"];

const hasAny = (roles: readonly string[], allowed: readonly string[]): boolean =>
  roles.some((r) => allowed.includes(r));

/**
 * 判定一次导入动作（纯函数）。
 *
 * 规则（少而硬，避免「什么都放行」或「什么都拦」）：
 *   1. 只读（materials.read）：一律放行——读素材不该需要审批。
 *   2. 本地导入（materials.import + local）：放行；无身份也放行（本机 CLI 常态）。
 *   3. 外部来源导入（remote）：要求 approver/owner/architect 之一，否则拒绝。
 *   4. 覆盖既有素材（materials.override）：无论来源都要求 approver 角色（留痕义务）。
 */
export function authorizeImport(req: ImportRequest): ImportDecision {
  if (req.action === "materials.read")
    return { allow: true, reason: "只读素材无需审批" };

  if (req.action === "materials.import" && req.source === "local")
    return { allow: true, reason: "本地工作区素材导入（工作区本身已是信任边界）" };

  if (req.action === "materials.import")
    return hasAny(req.roles, APPROVER_ROLES)
      ? { allow: true, reason: `外部来源导入，已由 ${req.roles.filter((r) => APPROVER_ROLES.includes(r)).sort().join("/")} 批准` }
      : {
          allow: false,
          reason: "外部来源的素材导入需要 approver / owner / architect 之一批准（未声明角色即拒绝，fail-closed）",
          requiresApprover: true,
        };

  // materials.override
  return hasAny(req.roles, APPROVER_ROLES)
    ? { allow: true, reason: "覆盖既有素材，已由 approver 角色批准（覆盖须在证据包 10-执行 留痕）" }
    : {
        allow: false,
        reason: "覆盖既有素材需要 approver / owner / architect 之一批准（覆盖不留痕等于绕过评审，R13）",
        requiresApprover: true,
      };
}

/** 决策记录版本；字段增删时递增 */
export const IMPORT_AUDIT_VERSION = 1;

export interface ImportAuditEntry {
  v: number;
  action: ImportAction;
  source: ImportSource;
  actor: string;
  allow: boolean;
  reason: string;
}

/** 由请求 + 决策组装审计条目（纯函数，无时间戳；时间由调用方显式给） */
export function importAuditEntry(req: ImportRequest, decision: ImportDecision): ImportAuditEntry {
  return {
    v: IMPORT_AUDIT_VERSION,
    action: req.action,
    source: req.source,
    actor: req.actor ?? "",
    allow: decision.allow,
    reason: decision.reason,
  };
}

/** 审计行：固定字段序 JSON（双跑字节一致） */
export function importAuditLine(req: ImportRequest, decision: ImportDecision): string {
  return JSON.stringify(importAuditEntry(req, decision));
}
