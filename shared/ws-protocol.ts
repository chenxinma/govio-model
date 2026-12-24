/**
 * `/ws` 通道协议契约 —— 双端类型单一来源（server/ 与 web/ 都从这里导入）。
 *
 * 纪律（照 govio-map X2 收敛后的 govio-model 版）：
 *   · `type` 是唯一判别字段；客户端容忍未知服务端消息（switch 无 default 不崩），
 *     服务端拒绝未知/非法客户端消息（回 error，连接不断）。
 *   · 附加字段容忍：新增消息类型对旧端零破坏。
 *
 * draft 模型（三栏画布的核心裁决）：
 *   · 编辑器 buffer = draft；`check` 只带**脏文件**的文本，服务端用 overrides 覆盖磁盘
 *     （collectSources(entry, drafts)）——画布渲染的永远是 buffer，不是主档。
 *   · `save` 是**唯一写盘路径**；Agent 的修改走 `proposal` → 用户 Apply → draft → check，
 *     永远不直接落盘。
 */
import type { Finding } from "../src/dsl/types.ts";
import type { ModelJson } from "../src/dsl/parse.ts";

/** 三态（与 src/semantics/rule.ts 的 TriState 同形；不导入是为了 shared 保持零运行时依赖） */
export type TriState = "consistent" | "conflict" | "unknown";

export interface WSAnchorPos {
  path: string;
  line: number;
  column: number;
  endLine?: number;
}

/** 定位旁路（PositionIndex 的可序列化子集）：画布节点 ↔ DSL 行列双向跳转用 */
export interface WSAnchors {
  /** 表名 → 表头位置 */
  tables: Record<string, WSAnchorPos>;
  /** `${table}.${field}` → 字段位置 */
  fields: Record<string, WSAnchorPos>;
  /** ref 位置（按解析序） */
  refs: WSAnchorPos[];
  /** 表名 → 块行范围（findings 钉节点用：finding.line 落进哪个范围就钉哪张表） */
  ranges: Record<string, { path: string; startLine: number; endLine: number }>;
}

export interface WSCheckResult {
  /** parse 是否成功（失败时 model 为 undefined，findings 带 DSL- 诊断） */
  ok: boolean;
  findings: Finding[];
  /** 逐条规则判定状态（Scorecard / 画布徽标用） */
  states: Record<string, TriState>;
  anchors: WSAnchors;
  /** model JSON（画布渲染源）；parse 失败时缺省 */
  model?: ModelJson;
  /** 四态计数（画布顶栏 / chat 上下文用） */
  summary: Record<string, number>;
}

/** Agent 工具提案：渲染好的 DSL 全文 + 渲染块 + 校验 findings，等用户 Apply */
export interface WSProposal {
  id: string;
  tool: string;
  /** 目标文件（工程相对路径） */
  path: string;
  /** 提案时目标文件文本的 sha256：Apply 前比对当前 buffer，过期则警示不盲覆盖 */
  baseHash: string;
  /** 应用后的目标文件全文 */
  newText: string;
  /** 渲染出的块/行（卡片预览用，避免整文件 diff） */
  block: string;
  /** 校验该提案文本时命中的 error/warn findings（≤10 条） */
  findings: { code: string; severity: string; message: string; line?: number }[];
  /** 卡片一句话结论 */
  summary: string;
}

export type WSClientMessage =
  | { type: "hello" }
  | { type: "check"; drafts: Record<string, string> }
  | { type: "save"; path: string; text: string }
  | { type: "prompt"; text: string; clientMsgId?: string }
  | { type: "abort" };

export type WSServerMessage =
  | { type: "ready"; project: string; entry: string; files: { path: string; text: string }[]; manifestFindings: Finding[] }
  | { type: "check_result"; result: WSCheckResult }
  | { type: "saved"; path: string }
  | { type: "error"; message: string }
  | { type: "agent_start" }
  | { type: "agent_end" }
  | { type: "text_delta"; content: string }
  | { type: "thinking_delta"; content: string }
  | { type: "message_start" }
  | { type: "message_end" }
  | { type: "tool_start"; toolName: string; toolCallId?: string; args?: unknown }
  | { type: "tool_end"; toolName: string; toolCallId?: string; success: boolean }
  | { type: "proposal"; proposal: WSProposal }
  | { type: "chat_status"; status: "idle" | "running" | "error"; message?: string };