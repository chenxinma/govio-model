/**
 * 中栏画布（只读，D26）：@xyflow/react。
 * 节点 = 表卡片（名称 sans bold、kind/domain mono caption、字段 mono 小字、
 * 右上 worst-severity 徽标 + findings 计数）；边 = model refs 的 endpoints 连线。
 * 布局：domain 分组列（排序），列内垂直堆叠 —— 手写确定性布局，不用 dagre。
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
import { basename } from "../path.ts";
import { SEVERITY_LETTER, worstSeverity } from "../severity.ts";
import { useStore } from "../store.ts";
import { FIRST_TABLE_PROMPT, SAMPLE_PROMPTS } from "../prompts.ts";
import type { TableJson } from "../../../src/dsl/parse.ts";
import type { Severity } from "../../../src/dsl/types.ts";

/** 布局常量（确定性）：与 styles.css 的 .table-card 宽度保持一致 */
const NODE_W = 224;
/** 表默认展示字段数上限，超出折叠 */
const FIELD_COLLAPSE_LIMIT = 10;
/** 卡片高度估算：头部+meta+字段行（与 .table-card 的 padding/行高对应） */
function cardHeight(d: TableNodeData): number {
  const total = d.fields.length;
  const visible = !d.showFields ? 0 : (total <= FIELD_COLLAPSE_LIMIT || d.expanded ? total : FIELD_COLLAPSE_LIMIT);
  const toggleRow = d.showFields && total > FIELD_COLLAPSE_LIMIT ? 22 : 0;
  return 56 + visible * 17 + toggleRow;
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
  g.setGraph({ rankdir: "TB", nodesep: 48, ranksep: 72, edgesep: 24, ranker: "network-simplex" });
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
  onToggleExpand: (tableName: string) => void;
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
    <div className="table-card">
      {/* xyflow 的边必须锚在节点 handle 上：没有 handle 边根本不渲染。
          上 target 下 source 单 handle：边方向（ref 朝向）MVP 不表达，
          视觉 handle 在 CSS 里隐藏，只作锚点。 */}
      <Handle type="target" position={Position.Top} className="table-handle" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} className="table-handle" isConnectable={false} />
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
                  <span className="field-type">{f.type}</span>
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

const nodeTypes = { table: TableNode };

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

  const { nodes, edges } = useMemo(() => {
    const tables: TableJson[] = model?.schemas?.flatMap((s) => s.tables ?? []) ?? [];
    const refs = model?.schemas?.flatMap((s) => s.refs ?? []) ?? [];

    // 输入序确定（表名排序）→ dagre 同输入同布局（A1）
    const sorted = [...tables].sort((a, b) => (a.name < b.name ? -1 : 1));

    const outNodes: Node[] = sorted.map((t) => {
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
          display,
          showFields,
          expanded: expanded.has(t.name),
          onToggleExpand: toggleExpand,
        } satisfies TableNodeData,
      };
    });

    // 边：refs 的 endpoints（两端表都存在才连）；既进 xyflow 渲染也进 dagre 分层
    const tableIds = new Set(sorted.map((t) => `table:${t.name}`));
    const outEdges: Edge[] = [];
    refs.forEach((r, i) => {
      const [from, to] = r.endpoints ?? [];
      const source = `table:${from?.tableName ?? ""}`;
      const target = `table:${to?.tableName ?? ""}`;
      if (tableIds.has(source) && tableIds.has(target)) {
        outEdges.push({ id: `ref:${i}`, source, target });
      }
    });

    return { nodes: layoutWithDagre(outNodes, outEdges), edges: outEdges };
  }, [model, anchors, findings, display, showFields, expanded, toggleExpand]);

  // 数据到位/变化后重新适配视口（展开/折叠字段不重适配）
  useEffect(() => {
    if (nodes.length > 0) flow?.fitView({ padding: 0.15 });
  }, [model, flow]);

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
          <button
            type="button"
            className={`button-small canvas-view-fields${showFields ? " canvas-view-toggle-active" : ""}`}
            aria-pressed={showFields}
            title="显示/隐藏字段（隐藏后仅展示表名）"
            onClick={() => setShowFields((v) => !v)}
          >
            字段
          </button>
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
            const d = node.data as unknown as TableNodeData;
            if (d.path && d.line > 0) {
              requestLocate({ path: d.path, line: d.line, column: d.column });
            }
          }}
        />
      </div>
    </div>
  );
}
