/**
 * 中栏画布（只读，D26）：@xyflow/react。
 * 节点 = 表卡片（名称 sans bold、kind/domain mono caption、字段 mono 小字、
 * 右上 worst-severity 徽标 + findings 计数）；边 = model refs 的 endpoints 连线。
 * 布局：domain 分组列（排序），列内垂直堆叠 —— 手写确定性布局，不用 dagre。
 * 点节点 → locate(表 anchor)（双向定位的画布侧）。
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
import { useEffect, useMemo, useState } from "react";
import { SEVERITY_LETTER, worstSeverity } from "../severity.ts";
import { useStore } from "../store.ts";
import type { TableJson } from "../../../src/dsl/parse.ts";
import type { Severity } from "../../../src/dsl/types.ts";

/** 布局常量（确定性）：与 styles.css 的 .table-card 宽度保持一致 */
const NODE_W = 224;
/** 卡片高度估算：头部+meta+字段行（与 .table-card 的 padding/行高对应） */
function cardHeight(fieldCount: number): number {
  return 56 + fieldCount * 17;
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
    height: cardHeight((n.data as TableNodeData).fields?.length ?? 0),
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
  kind: string;
  domain: string;
  fields: { name: string; type: string }[];
  worst: Severity | undefined;
  count: number;
  path: string;
  line: number;
  column: number;
}

function TableNode({ data }: NodeProps) {
  const d = data as unknown as TableNodeData;
  return (
    <div className="table-card">
      {/* xyflow 的边必须锚在节点 handle 上：没有 handle 边根本不渲染。
          上 target 下 source 单 handle：边方向（ref 朝向）MVP 不表达，
          视觉 handle 在 CSS 里隐藏，只作锚点。 */}
      <Handle type="target" position={Position.Top} className="table-handle" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} className="table-handle" isConnectable={false} />
      <div className="table-card-head">
        <span className="table-card-name" title={d.name}>
          {d.name}
        </span>
        {d.count > 0 && d.worst !== undefined && (
          <span className={`sev-badge sev-${d.worst}`}>{SEVERITY_LETTER[d.worst]}</span>
        )}
        {d.count > 0 && <span className="table-card-count t-micro">{d.count}</span>}
      </div>
      <div className="table-card-meta t-mono t-caption">
        {[d.kind, d.domain].filter(Boolean).join(" · ")}
      </div>
      {d.fields.length > 0 && (
        <ul className="table-card-fields">
          {d.fields.map((f) => (
            <li key={f.name}>
              <span>{f.name}</span>
              <span className="field-type">{f.type}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const nodeTypes = { table: TableNode };

export function CanvasPane() {
  const model = useStore((s) => s.model);
  const anchors = useStore((s) => s.anchors);
  const findings = useStore((s) => s.findings);
  const requestLocate = useStore((s) => s.requestLocate);
  const [flow, setFlow] = useState<ReactFlowInstance | null>(null);

  const { nodes, edges } = useMemo(() => {
    const tables: TableJson[] = model?.schemas?.flatMap((s) => s.tables ?? []) ?? [];
    const refs = model?.schemas?.flatMap((s) => s.refs ?? []) ?? [];

    // 输入序确定（表名排序）→ dagre 同输入同布局（A1）
    const sorted = [...tables].sort((a, b) => (a.name < b.name ? -1 : 1));

    const outNodes: Node[] = sorted.map((t) => {
      const fields = (t.fields ?? []).map((f) => ({
        name: f.name,
        type: f.type?.type_name ?? "",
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
          kind: String(t.metadata?.kind?.value ?? ""),
          domain: String(t.metadata?.domain?.value ?? ""),
          fields,
          worst: worstSeverity(tableFindings),
          count: tableFindings.length,
          path: anchor?.path ?? "",
          line: anchor?.line ?? 0,
          column: anchor?.column ?? 0,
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
  }, [model, anchors, findings]);

  // 数据到位/变化后重新适配视口
  useEffect(() => {
    if (nodes.length > 0) flow?.fitView({ padding: 0.15 });
  }, [nodes, flow]);

  if (!model) {
    return (
      <div className="canvas-empty t-micro">
        {anchors === null ? "等待 check 结果…" : "模型为空或 parse 失败"}
      </div>
    );
  }

  return (
    <div className="canvas-wrap">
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
  );
}