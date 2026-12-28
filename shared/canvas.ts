/**
 * 画布纯逻辑（A5 + 三视图）—— **双端单一来源**：web 组件与 `verify:a5` 脚本共用同一份函数，
 * 这样「脚本里断言的定位」就是「画布上跑的定位」，不是两套实现。
 *
 * 三个方向：
 *   · 节点 → DSL 行：`anchorOfTable`（点表卡片跳行）
 *   · DSL 行 → 节点：`tableAtLine`（光标落进哪个 Table 块 → 高亮哪个节点）
 *   · 诊断 → 节点：也是 `tableAtLine`（finding.line 落进哪个块就钉哪张表）
 *
 * 三视图（概念/逻辑/物理）只改变**看什么**（字段/类型/分组），不改变数据：画布一期只读（D26）。
 */
import type { WSAnchorPos, WSAnchors } from "./ws-protocol.ts";

/** 三视图（concept/logical/physical；主题域视图已去除） */
export type CanvasView = "concept" | "logical" | "physical";

export interface CanvasViewDef {
  view: CanvasView;
  label: string;
  title: string;
}

export const CANVAS_VIEWS: readonly CanvasViewDef[] = [
  { view: "concept", label: "概念", title: "概念视图：只看实体与关系（不展开字段）" },
  { view: "logical", label: "逻辑", title: "逻辑视图：实体 + 字段（不含类型参数），按主题域分组" },
  { view: "physical", label: "物理", title: "物理视图：字段 + 类型，按分层（source/vault/mart）分组" },
];

/** 视图 → 展示策略（纯数据，不做 IO） */
export interface ViewLayout {
  /** 是否展开字段 */
  showFields: boolean;
  /** 字段是否显示类型（物理视图才显示） */
  showTypes: boolean;
  /** 表标题显示类型 */
  tableLabel: "name" | "desc";
  /** 分组键：domain / layer / none */
  groupBy: "domain" | "layer" | "none";
}

export function viewLayout(view: CanvasView): ViewLayout {
  switch (view) {
    case "concept":
      return { showFields: false, showTypes: false, tableLabel: "desc", groupBy: "none" };
    case "logical":
      return { showFields: true, showTypes: false, tableLabel: "name", groupBy: "domain" };
    case "physical":
      return { showFields: true, showTypes: true, tableLabel: "name", groupBy: "layer" };
  }
}

/** 分组键的取值（metadata 缺键时归「未分组」；不猜、不编造） */
export function groupOf(
  metadata: Record<string, { value: string | number | boolean }> | undefined,
  groupBy: "domain" | "layer" | "none"
): string {
  if (groupBy === "none") return "";
  const raw = metadata?.[groupBy]?.value;
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : "未分组";
}

/** 固定分组排序：分层按 source → vault → mart，其余按字典序（确定性纪律，A1） */
const LAYER_ORDER = ["source", "vault", "mart", "未分组"];

export function sortGroups(keys: readonly string[], groupBy: ViewLayout["groupBy"]): string[] {
  const uniq = [...new Set(keys)];
  if (groupBy === "layer") {
    return uniq.sort((a, b) => {
      const ia = LAYER_ORDER.indexOf(a);
      const ib = LAYER_ORDER.indexOf(b);
      if (ia !== ib) return (ia < 0 ? LAYER_ORDER.length : ia) - (ib < 0 ? LAYER_ORDER.length : ib);
      return a < b ? -1 : a > b ? 1 : 0;
    });
  }
  return uniq.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** 节点 → DSL 行（点表卡片跳行；缺锚点返回 null，调用方不跳） */
export function anchorOfTable(anchors: WSAnchors | null, table: string): WSAnchorPos | null {
  return anchors?.tables[table] ?? null;
}

/**
 * DSL 行列 → 节点（表名）。
 * 同一行有多个块重叠时取**最内层**（跨度最小），保证同输入同结果（A1）。
 * finding 钉节点也走这里：`finding.line` 落进哪个 Table 块的范围就钉哪张表。
 */
export function tableAtLine(anchors: WSAnchors | null, path: string, line: number): string | null {
  if (!anchors || !Number.isFinite(line) || line < 1) return null;
  let best: { table: string; span: number } | null = null;
  for (const [table, range] of Object.entries(anchors.ranges)) {
    if (range.path !== path) continue;
    if (line < range.startLine || line > range.endLine) continue;
    const span = range.endLine - range.startLine;
    if (best === null || span < best.span || (span === best.span && table < best.table)) best = { table, span };
  }
  if (best !== null) return best.table;
  // 兜底：行正好落在 `Table x` 声明行（ranges 缺失时的旧服务端）
  for (const [table, pos] of Object.entries(anchors.tables)) {
    if (pos.path === path && pos.line === line) return table;
  }
  return null;
}

/** 诊断 → 节点（A5：诊断钉在对应节点上） */
export function tableOfFinding(
  anchors: WSAnchors | null,
  finding: { path: string; line: number }
): string | null {
  return tableAtLine(anchors, finding.path, finding.line);
}

/**
 * TableNode 三个锚点的 id（画布唯一来源）：`refEdgeHandles()` 与 CanvasPane 的
 * `<Handle id>` 共用同一份常量 —— 两边字符串一旦漂移，React Flow 会报 008 且边静默消失。
 */
export const TABLE_HANDLE_IDS = {
  source: "source-right",
  targetLeft: "target-left",
  targetTop: "target-top",
} as const;

/**
 * 表关系边的端点（画布唯一来源）：自表关联（两端同一节点）固定 right→top，绕出卡片
 * 而不是横穿自身；普通跨表关联 right→left。两个分支都**显式**给 handle id ——
 * 节点上多了一个 top target 后，缺省 id 的边会取「该类型第一个 handle」，
 * 不写死 target-left 的普通边会被顶部锚点抢走。
 */
export function refEdgeHandles(source: string, target: string): { sourceHandle: string; targetHandle: string } {
  return {
    sourceHandle: TABLE_HANDLE_IDS.source,
    targetHandle: source === target ? TABLE_HANDLE_IDS.targetTop : TABLE_HANDLE_IDS.targetLeft,
  };
}
