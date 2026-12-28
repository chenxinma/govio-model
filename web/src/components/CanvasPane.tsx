/**
 * 中栏画布（只读，D26）：@xyflow/react。
 * 节点 = 表卡片（名称 sans bold、kind/domain mono caption、字段 mono 小字、
 * 右上 worst-severity 徽标 + findings 计数）；边 = model refs 的 endpoints 连线。
 * 布局：dagre 分层（LR）；分组视图（逻辑/物理）用 compound dagre 对全图布局（表位置与概念视图同源、
 * 关系驱动），再用 xyflow subflow 容器按成员 bbox 包裹跟随表位置（确定性，不用随机/时间）。
 * 点节点 → locate(表 anchor)（双向定位的画布侧）。
 *
 * 空态分型：
 *   · 等待 check（anchors === null）→ 非错误文案；
 *   · parse 失败（anchors 有但 model 缺省）→ 错误卡片 + 可点跳转的 DSL findings；
 *   · 空模型（0 张表）→「还没有表」+ 3 CTA + 3 条示例 prompt pill。
 */
import "@xyflow/react/dist/style.css";
import Dagre from "@dagrejs/dagre";
import {
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CANVAS_VIEWS, TABLE_HANDLE_IDS, anchorOfTable, groupOf, refEdgeHandles, sortGroups, tableAtLine, viewLayout } from "../../../shared/canvas.ts";
import { basename } from "../path.ts";
import { SEVERITY_LETTER, worstSeverity } from "../severity.ts";
import { useStore } from "../store.ts";
import { FIRST_TABLE_PROMPT, SAMPLE_PROMPTS } from "../prompts.ts";
import type { TableJson } from "../../../src/dsl/parse.ts";
import type { Severity } from "../../../src/dsl/types.ts";

/** 布局常量（确定性）：与 styles.css 的 .table-card 宽度保持一致 */
const NODE_W = 224;
/** 分组 subflow 容器内边距与标题区高度（与 styles.css 的 .canvas-subflow padding 对齐） */
const GROUP_PAD = 12;
const GROUP_HEADER_H = 24;
/** 分组列（subflow 容器）之间的间距 */
const GROUP_GAP = 72;
/** 表默认展示字段数上限，超出折叠 */
const FIELD_COLLAPSE_LIMIT = 10;
/**
 * 卡片高度估算：与 styles.css 的 .table-card 实际占位对齐
 * （padding 12×2 + 标题 21 + meta 4+20 = 69 → 取 70；字段区 8 margin + 8 padding + 1 border + 17/行；
 *  展开按钮 4 margin + 4 padding + 1 border + 17 行高 = 26）。
 * shortcut: 估算而非实测 DOM（避免渲染→重测→重布局抖动）；改 .table-card 样式时同步此常量。
 */
function cardHeight(d: TableNodeData): number {
  const total = d.fields.length;
  const visible = !d.showFields ? 0 : (total <= FIELD_COLLAPSE_LIMIT || d.expanded ? total : FIELD_COLLAPSE_LIMIT);
  const fieldsBlock = d.showFields && total > 0 ? 17 + visible * 17 : 0;
  const toggleRow = d.showFields && total > FIELD_COLLAPSE_LIMIT ? 26 : 0;
  return 70 + fieldsBlock + toggleRow;
}

/**
 * dagre 布局（照 govio-map getLayoutedElements 的形态）：TB 分层 + network-simplex。
 * shortcut: 节点高度用 cardHeight 估算而非实测 DOM（避免 渲染→重测→重布局 的抖动）；
 * 输入序确定（表名排序）→ 同输入同布局（A1 纪律）。
 */
function layoutWithDagre(nodes: Node[], edges: Edge[]): Node[] {
  if (nodes.length === 0) return nodes;
  const g = new Dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  // LR：与 left/right 连接点一致（源从右侧出，目标从左侧入）
  g.setGraph({ rankdir: "LR", nodesep: 48, ranksep: 72, edgesep: 24, ranker: "network-simplex" });
  const sizeOf = (n: Node): { width: number; height: number } => ({
    width: NODE_W,
    height: cardHeight(n.data as TableNodeData),
  });
  for (const n of nodes) g.setNode(n.id, sizeOf(n));
  for (const e of edges) g.setEdge(e.source, e.target);
  Dagre.layout(g);
  // dagre 给的是中心点；xyflow 的 position 是左上角
  return nodes.map((n) => {
    const pos = g.node(n.id);
    const size = sizeOf(n);
    return { ...n, position: { x: pos.x - size.width / 2, y: pos.y - size.height / 2 } };
  });
}

interface TableNodeData extends Record<string, unknown> {
  name: string;
  description: string;
  kind: string;
  domain: string;
  fields: { name: string; type: string; description: string }[];
  worst: Severity | undefined;
  count: number;
  path: string;
  line: number;
  column: number;
  /** 显示模式：name = 原始表名/字段名；desc = definition 描述（缺 definition 回退原名） */
  display: "name" | "desc";
  /** 是否展示字段（关闭 = 只展示表名） */
  showFields: boolean;
  /** 超长字段列表是否已展开 */
  expanded: boolean;
  /** 是否显示字段类型（物理视图才显示） */
  showTypes: boolean;
  /** 当前光标所在节点（A5 反向定位：DSL 行 → 节点高亮） */
  active: boolean;
  onToggleExpand: (tableName: string) => void;
}

/** 分组头节点数据（分组折叠布局；点它折叠/展开该组） */
interface GroupNodeData extends Record<string, unknown> {
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: (key: string) => void;
}

/** 从 metadata 取 definition 描述（非字符串/空白 → 空串） */
function definitionOf(metadata: Record<string, { value: string | number | boolean }> | undefined): string {
  const v = metadata?.definition?.value;
  return typeof v === "string" ? v.trim() : "";
}

function TableNode({ data }: NodeProps) {
  const d = data as unknown as TableNodeData;
  const tableLabel = d.display === "desc" && d.description !== "" ? d.description : d.name;
  return (
    <div className={`table-card${d.active ? " table-card-active" : ""}`}>
      {/* xyflow 的边必须锚在节点 handle 上：没有 handle 边根本不渲染。
          左 target / 右 source：与 dagre LR 布局、smoothstep 水平连线一致；
          顶部 target 只给自表关联用（right→top 绕出卡片，不横穿自身）。
          handle 一律带 id —— 有第二个 target 后，缺省 id 的边会取「该类型第一个」，
          普通边必须显式写 target-left，否则会被顶部锚点抢走。id 取自 TABLE_HANDLE_IDS，
          与 refEdgeHandles() 同源，不会漂。视觉 handle 在 CSS 里隐藏，只作锚点。 */}
      <Handle type="target" position={Position.Left} id={TABLE_HANDLE_IDS.targetLeft} className="table-handle" isConnectable={false} />
      <Handle type="source" position={Position.Right} id={TABLE_HANDLE_IDS.source} className="table-handle" isConnectable={false} />
      <Handle type="target" position={Position.Top} id={TABLE_HANDLE_IDS.targetTop} className="table-handle" isConnectable={false} />
      <div className="table-card-head">
        <span
          className="table-card-name"
          title={d.description !== "" ? `${d.name} — ${d.description}` : d.name}
        >
          {tableLabel}
        </span>
        {d.count > 0 && d.worst !== undefined && (
          <span className={`sev-badge sev-${d.worst}`}>{SEVERITY_LETTER[d.worst]}</span>
        )}
        {d.count > 0 && <span className="table-card-count t-micro">{d.count}</span>}
      </div>
      <div className="table-card-meta t-mono t-caption">
        {[d.kind, d.domain].filter(Boolean).join(" · ")}
      </div>
      {d.showFields && d.fields.length > 0 && (
        <>
          <ul className="table-card-fields">
            {(d.fields.length > FIELD_COLLAPSE_LIMIT && !d.expanded
              ? d.fields.slice(0, FIELD_COLLAPSE_LIMIT)
              : d.fields
            ).map((f) => {
              const label = d.display === "desc" && f.description !== "" ? f.description : f.name;
              return (
                <li key={f.name} title={f.description !== "" ? `${f.name} — ${f.description}` : f.name}>
                  <span className="field-label">{label}</span>
                  {d.showTypes && <span className="field-type">{f.type}</span>}
                </li>
              );
            })}
          </ul>
          {d.fields.length > FIELD_COLLAPSE_LIMIT && (
            <button
              type="button"
              className="table-card-expand nodrag"
              title={d.expanded ? "收起字段" : `展开其余 ${d.fields.length - FIELD_COLLAPSE_LIMIT} 个字段`}
              onClick={(e) => {
                e.stopPropagation();
                d.onToggleExpand(d.name);
              }}
            >
              {d.expanded ? `收起` : `展开其余 ${d.fields.length - FIELD_COLLAPSE_LIMIT} 个字段`}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function SubflowNode({ data }: NodeProps) {
  const d = data as unknown as GroupNodeData;
  return (
    <div className={`canvas-subflow${d.collapsed ? " canvas-subflow-collapsed" : ""}`}>
      <button
        type="button"
        className={`canvas-group${d.collapsed ? " canvas-group-collapsed" : ""}`}
        title={d.collapsed ? "展开分组" : "折叠分组"}
        onClick={(e) => {
          e.stopPropagation();
          d.onToggle(d.label);
        }}
      >
        <span className="canvas-group-caret">{d.collapsed ? "▸" : "▾"}</span>
        <span className="canvas-group-label">{d.label}</span>
        <span className="canvas-group-count t-caption">{d.count}</span>
      </button>
    </div>
  );
}

const nodeTypes = { table: TableNode, subflow: SubflowNode };

export function CanvasPane() {
  const model = useStore((s) => s.model);
  const anchors = useStore((s) => s.anchors);
  const findings = useStore((s) => s.findings);
  const entry = useStore((s) => s.entry);
  const requestLocate = useStore((s) => s.requestLocate);
  const seedChat = useStore((s) => s.seedChat);
  const focusEditor = useStore((s) => s.focusEditor);
  const setPasteOpen = useStore((s) => s.setPasteOpen);
  const [flow, setFlow] = useState<ReactFlowInstance | null>(null);
  const [display, setDisplay] = useState<"name" | "desc">("name");
  const [showFields, setShowFields] = useState(true);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggleExpand = useCallback((tableName: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(tableName)) next.delete(tableName);
      else next.add(tableName);
      return next;
    });
  }, []);

  const view = useStore((s) => s.canvasView);
  const setCanvasView = useStore((s) => s.setCanvasView);
  const collapsedGroups = useStore((s) => s.collapsedGroups);
  const toggleGroup = useStore((s) => s.toggleGroup);
  const cursor = useStore((s) => s.cursor);
  const layout = viewLayout(view);

  // 切视图时把「原名/描述」复位到该视图的默认口径（概念→描述，其余→原名），之后用户可手动覆盖
  useEffect(() => {
    setDisplay(layout.tableLabel);
  }, [layout.tableLabel]);

  // A5 反向定位：DSL 光标落进哪个 Table 块 → 高亮哪个节点（纯函数在 shared/canvas.ts）
  const activeTable = useMemo(
    () => (cursor ? tableAtLine(anchors, cursor.path, cursor.line) : null),
    [anchors, cursor]
  );

  const { nodes, edges } = useMemo(() => {
    const tables: TableJson[] = model?.schemas?.flatMap((s) => s.tables ?? []) ?? [];
    const refs = model?.schemas?.flatMap((s) => s.refs ?? []) ?? [];

    // 输入序确定（表名排序）→ dagre 同输入同布局（A1）
    const sorted = [...tables].sort((a, b) => (a.name < b.name ? -1 : 1));

    // 分组（概念视图不分组）：分组键与顺序都走 shared/canvas.ts 的纯函数
    const groupOfTable = new Map<string, string>();
    for (const t of sorted) groupOfTable.set(t.name, groupOf(t.metadata, layout.groupBy));
    const groups = sortGroups([...groupOfTable.values()], layout.groupBy);
    const isCollapsed = (key: string): boolean =>
      key !== "" && collapsedGroups[key] !== undefined;

    const visibleTables = sorted.filter((t) => !isCollapsed(groupOfTable.get(t.name) ?? ""));

    const outNodes: Node[] = visibleTables.map((t) => {
      const fields = (t.fields ?? []).map((f) => ({
        name: f.name,
        type: f.type?.type_name ?? "",
        description: definitionOf(f.metadata),
      }));
      // findings 钉表：finding.line 落进 anchors.ranges[表名] 就计这张表
      const range = anchors?.ranges[t.name];
      const tableFindings = range
        ? findings.filter(
            (f) => f.path === range.path && f.line >= range.startLine && f.line <= range.endLine,
          )
        : [];
      const anchor = anchors?.tables[t.name];
      return {
        id: `table:${t.name}`,
        type: "table",
        position: { x: 0, y: 0 },
        data: {
          name: t.name,
          description: definitionOf(t.metadata),
          kind: String(t.metadata?.kind?.value ?? ""),
          domain: String(t.metadata?.domain?.value ?? ""),
          fields,
          worst: worstSeverity(tableFindings),
          count: tableFindings.length,
          path: anchor?.path ?? "",
          line: anchor?.line ?? 0,
          column: anchor?.column ?? 0,
          // 视图策略（三视图）单点决定：字段/类型/标题口径
          display,
          showFields: layout.showFields && showFields,
          showTypes: layout.showTypes,
          active: activeTable === t.name,
          expanded: expanded.has(t.name),
          onToggleExpand: toggleExpand,
        } satisfies TableNodeData,
      };
    });

    // 边：refs 的 endpoints（两端表都存在且都可见才连）
    const tableIds = new Set(outNodes.map((n) => n.id));
    const outEdges: Edge[] = [];
    refs.forEach((r, i) => {
      const [from, to] = r.endpoints ?? [];
      const source = `table:${from?.tableName ?? ""}`;
      const target = `table:${to?.tableName ?? ""}`;
      if (tableIds.has(source) && tableIds.has(target)) {
        // 端点选择走 shared/canvas.ts 的纯函数（自表关联 right→top，普通 right→left）
        outEdges.push({ id: `ref:${i}`, source, target, type: "smoothstep", ...refEdgeHandles(source, target) });
      }
    });

    if (layout.groupBy === "none") {
      return { nodes: layoutWithDagre(outNodes, outEdges), edges: outEdges };
    }

    // 分组视图：表位置保持与概念视图同源的 dagre 全局排版（compound 图：组作为 parent 约束簇），
    // 再用 xyflow subflow 容器包裹成员（容器边界跟随表位置）
    const countsByGroup = new Map<string, number>();
    for (const t of sorted) {
      const key = groupOfTable.get(t.name) ?? "";
      countsByGroup.set(key, (countsByGroup.get(key) ?? 0) + 1);
    }
    const groupOfNode = (n: Node): string => groupOfTable.get(String((n.data as TableNodeData).name)) ?? "";
    const g = new Dagre.graphlib.Graph({ compound: true });
    g.setDefaultEdgeLabel(() => ({}));
    g.setGraph({ rankdir: "LR", nodesep: 48, ranksep: 72, edgesep: 24, ranker: "network-simplex" });
    const visibleGroups = new Set(outNodes.map(groupOfNode));
    for (const key of groups) {
      if (visibleGroups.has(key)) g.setNode(`group:${key}`, {});
    }
    for (const n of outNodes) {
      g.setNode(n.id, { width: NODE_W, height: cardHeight(n.data as TableNodeData) });
      g.setParent(n.id, `group:${groupOfNode(n)}`);
    }
    for (const e of outEdges) g.setEdge(e.source, e.target);
    Dagre.layout(g);

    const absolute = new Map<string, { x: number; y: number }>();
    for (const n of outNodes) {
      const pos = g.node(n.id);
      const h = cardHeight(n.data as TableNodeData);
      // dagre 给中心点；转左上角
      absolute.set(n.id, { x: pos.x - NODE_W / 2, y: pos.y - h / 2 });
    }

    const parentNodes: Node[] = [];
    const childNodes: Node[] = [];
    const emptyGroups: string[] = [];
    for (const key of groups) {
      const groupId = `group:${key}`;
      const members = outNodes.filter((n) => groupOfNode(n) === key);
      const data: GroupNodeData = {
        label: key,
        count: countsByGroup.get(key) ?? 0,
        collapsed: isCollapsed(key),
        onToggle: toggleGroup,
      };
      // 容器宽：max(标题按钮宽, 成员区宽 + 两侧 pad)；标题宽按等宽字 + caret + 计数 + padding 估算
      const headerW = Math.max(140, key.length * 9 + 72);
      if (members.length === 0) {
        emptyGroups.push(key);
        continue;
      }
      const minX = Math.min(...members.map((m) => absolute.get(m.id)!.x));
      const minY = Math.min(...members.map((m) => absolute.get(m.id)!.y));
      const maxX = Math.max(...members.map((m) => absolute.get(m.id)!.x + NODE_W));
      const maxY = Math.max(
        ...members.map((m) => absolute.get(m.id)!.y + cardHeight(m.data as TableNodeData))
      );
      const containerW = Math.max(headerW + GROUP_PAD * 2, maxX - minX + GROUP_PAD * 2);
      const containerH = GROUP_PAD * 2 + GROUP_HEADER_H + (maxY - minY);
      const containerX = minX - GROUP_PAD;
      const containerY = minY - GROUP_PAD - GROUP_HEADER_H;
      // 父节点必须排在子节点之前（xyflow subflow 契约）
      parentNodes.push({
        id: groupId,
        type: "subflow",
        position: { x: containerX, y: containerY },
        style: { width: containerW, height: containerH },
        data,
        draggable: false,
        selectable: false,
      });
      for (const m of members) {
        const abs = absolute.get(m.id)!;
        childNodes.push({
          ...m,
          parentId: groupId,
          extent: "parent" as const,
          position: { x: abs.x - containerX, y: abs.y - containerY },
        });
      }
    }
    // 折叠 / 空分组：无成员可包，排到主体下方一行（确定性顺序）
    if (emptyGroups.length > 0) {
      const baseX = parentNodes.length > 0 ? Math.min(...parentNodes.map((p) => p.position.x)) : 0;
      const baseY = parentNodes.length > 0
        ? Math.max(...parentNodes.map((p) => p.position.y + Number((p.style as { height?: number } | undefined)?.height ?? 0))) + 24
        : 0;
      let cursorX = baseX;
      for (const key of emptyGroups) {
        const headerW = Math.max(140, key.length * 9 + 72);
        const containerW = headerW + GROUP_PAD * 2;
        const containerH = GROUP_PAD * 2 + GROUP_HEADER_H;
        parentNodes.push({
          id: `group:${key}`,
          type: "subflow",
          position: { x: cursorX, y: baseY },
          style: { width: containerW, height: containerH },
          data: {
            label: key,
            count: countsByGroup.get(key) ?? 0,
            collapsed: isCollapsed(key),
            onToggle: toggleGroup,
          },
          draggable: false,
          selectable: false,
        });
        cursorX += containerW + GROUP_GAP;
      }
    }

    return { nodes: [...parentNodes, ...childNodes], edges: outEdges };
  }, [
    model, anchors, findings, display, showFields, expanded, toggleExpand,
    layout, collapsedGroups, toggleGroup, activeTable,
  ]);

  // 数据/视图/折叠变化后重新适配视口（展开/折叠字段不重适配）
  useEffect(() => {
    if (nodes.length > 0) flow?.fitView({ padding: 0.15 });
  }, [model, flow, view, collapsedGroups]);

  // 等待 check：非错误文案
  if (!model && anchors === null) {
    return (
      <div className="canvas-body">
        <div className="canvas-empty t-caption">正在校验模型…</div>
      </div>
    );
  }

  // parse 失败：错误卡片 + 可点跳转的 DSL findings
  if (!model) {
    const syntaxFindings = findings.filter(
      (f) => f.code.startsWith("DSL-") || f.source === "syntax"
    );
    const shown = syntaxFindings.length > 0 ? syntaxFindings : findings;
    return (
      <div className="canvas-body">
        <div className="canvas-parse-error">
          <div className="parse-error-card">
            <div className="parse-error-title t-title-sm">模型解析失败</div>
            <p className="parse-error-desc t-caption t-muted">
              修正 DSL 语法错误后，画布会自动刷新。点击诊断可跳到对应行。
            </p>
            {shown.length > 0 ? (
              <div className="parse-error-list">
                {shown.map((f, i) => (
                  <button
                    key={`${f.path}:${f.line}:${f.column}:${f.code}:${i}`}
                    type="button"
                    className="parse-error-row"
                    onClick={() =>
                      requestLocate({ path: f.path, line: f.line, column: f.column })
                    }
                  >
                    <span className={`sev-badge sev-${f.severity}`}>
                      {SEVERITY_LETTER[f.severity]}
                    </span>
                    <span className="finding-code">{f.code}</span>
                    <span className="finding-message">{f.message}</span>
                    <span className="finding-line t-caption">
                      {basename(f.path)}:{f.line}:{f.column}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="t-caption t-subtle">没有可定位的语法诊断。</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  const tableCount = model.schemas?.reduce((n, s) => n + (s.tables?.length ?? 0), 0) ?? 0;

  // 空模型：还没有表 + 3 CTA + 3 条示例 prompt pill
  if (tableCount === 0) {
    return (
      <div className="canvas-body">
        <div className="canvas-empty-model">
          <div className="empty-model-card">
            <h2 className="empty-model-title">还没有表</h2>
            <p className="empty-model-desc t-caption t-muted">
              从手写、粘贴 DBML 或让 Agent 起草第一张表开始；模型文本是唯一真源。
            </p>
            <div className="empty-actions">
              <button
                type="button"
                className="button-primary"
                onClick={() => seedChat(FIRST_TABLE_PROMPT)}
              >
                让 Agent 起草第一张表
              </button>
              <button
                type="button"
                className="button-small"
                onClick={() => focusEditor(entry || undefined)}
              >
                手写 DBML
              </button>
              <button type="button" className="button-small" onClick={() => setPasteOpen(true)}>
                粘贴 DBML
              </button>
            </div>
            <div className="prompt-pills">
              {SAMPLE_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  className="prompt-pill"
                  title="填入 chat 输入框并聚焦"
                  onClick={() => seedChat(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="canvas-body">
      <div className="canvas-wrap">
        <div className="canvas-toolbar">
          <div className="canvas-view-toggle" role="group" aria-label="画布视图（只读）">
            {CANVAS_VIEWS.map((v) => (
              <button
                key={v.view}
                type="button"
                className={`button-small${view === v.view ? " canvas-view-toggle-active" : ""}`}
                aria-pressed={view === v.view}
                title={v.title}
                onClick={() => setCanvasView(v.view)}
              >
                {v.label}
              </button>
            ))}
          </div>
          {activeTable !== null && (
            <div className="canvas-locate-hint t-caption" title="DSL 光标所在表（DSL 行 → 节点反向定位）">
              DSL 行 → 表：{activeTable}
            </div>
          )}
          <div className="canvas-view-toggle" role="group" aria-label="画布显示内容">
            <button
              type="button"
              className={`button-small${display === "name" ? " canvas-view-toggle-active" : ""}`}
              aria-pressed={display === "name"}
              title="表/字段显示原始名字"
              onClick={() => setDisplay("name")}
            >
              原名
            </button>
            <button
              type="button"
              className={`button-small${display === "desc" ? " canvas-view-toggle-active" : ""}`}
              aria-pressed={display === "desc"}
              title="表/字段显示 definition 描述（缺 definition 时回退原名）"
              onClick={() => setDisplay("desc")}
            >
              描述
            </button>
            {layout.showFields && (
              <button
                type="button"
                className={`button-small canvas-view-fields${showFields ? " canvas-view-toggle-active" : ""}`}
                aria-pressed={showFields}
                title="显示/隐藏字段（隐藏后仅展示表名）"
                onClick={() => setShowFields((v) => !v)}
              >
                字段
              </button>
            )}
          </div>
        </div>
        <ReactFlow
          onInit={setFlow}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          nodesConnectable={false}
          fitView
          fitViewOptions={{ padding: 0.15 }}
          minZoom={0.1}
          onNodeClick={(_event, node) => {
            if (node.type !== "table") return;
            const pos = anchorOfTable(anchors, String((node.data as TableNodeData).name));
            if (pos) requestLocate({ path: pos.path, line: pos.line, column: pos.column });
          }}
        />
      </div>
    </div>
  );
}
