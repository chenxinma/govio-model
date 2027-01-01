/**
 * 一轮对话的过程折叠（纯函数，无 store / React 依赖，tests/web/ 可直接断言）。
 *
 * 规则（对齐 govio-map 的 chat-fold，按本仓扁平 ChatItem 结构重写）：
 *   · agent 运行中（agent_start → agent_end）保持逐条展示，不折；
 *   · 一轮结束后，把本轮的 thinking / tool 收成**一条** `process` 项，插在本轮首个被折项的位置；
 *   · **正文（assistant）全部保留**，只剥过程；proposal 卡片永不折叠（它带 Apply 按钮）；
 *   · 被中止的一轮折叠规则相同，只在末尾多一行「已终止」。
 *   · 历史回放没有轮边界，用 user 消息近似（shortcut，同 govio-map）。
 */
import type { WSChatHistoryItem, WSProposal } from "../../shared/ws-protocol.ts";

export type ToolStatus = "running" | "success" | "failure";

export interface ProcessTool {
  name: string;
  status?: ToolStatus;
  args?: unknown;
}

export type ChatItem =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "thinking"; text: string }
  | { kind: "tool"; name: string; toolCallId?: string; status?: ToolStatus; args?: unknown }
  | { kind: "proposal"; proposal: WSProposal }
  | { kind: "process"; tools: ProcessTool[]; thinking: string[] }
  | { kind: "notice"; text: string };

type ProcessItem = Extract<ChatItem, { kind: "thinking" } | { kind: "tool" }>;
const isProcess = (it: ChatItem): it is ProcessItem => it.kind === "thinking" || it.kind === "tool";

/** 把一轮（不含本轮之前的消息）的过程项收成一条 process，插在本轮首个过程项的位置 */
export function foldTurn(items: readonly ChatItem[]): ChatItem[] {
  const thinking: string[] = [];
  const tools: ProcessTool[] = [];
  const out: ChatItem[] = [];
  let insertAt = -1;

  for (const it of items) {
    if (!isProcess(it)) {
      out.push(it);
      continue;
    }
    if (insertAt === -1) insertAt = out.length;
    if (it.kind === "thinking") {
      if (it.text.trim() !== "") thinking.push(it.text);
    } else {
      tools.push({
        name: it.name,
        ...(it.status !== undefined ? { status: it.status } : {}),
        ...(it.args !== undefined ? { args: it.args } : {}),
      });
    }
  }

  if (insertAt === -1) return out;
  out.splice(insertAt, 0, { kind: "process", tools, thinking });
  return out;
}

/**
 * 一轮结束（agent_end）：折叠本轮 + 可选的「已终止」提示。
 * `aborted` 时轮末追加一行 notice —— 折叠规则与正常轮完全一致。
 * 同一轮重复结束事件不重复追加「已终止」。
 */
export function endTurn(items: readonly ChatItem[], turnStart: number, aborted: boolean): ChatItem[] {
  if (turnStart < 0 || turnStart > items.length) return [...items];
  const head = items.slice(0, turnStart);
  const turn = items.slice(turnStart);
  const last = turn[turn.length - 1];
  const alreadyAborted = last?.kind === "notice" && last.text === "已终止";
  const folded = foldTurn(alreadyAborted ? turn.slice(0, -1) : turn);
  return aborted ? [...head, ...folded, { kind: "notice", text: "已终止" }] : [...head, ...folded];
}

/** 历史回放：以 user 消息为轮分隔，逐轮折叠（与运行态观感一致） */
export function foldHistory(items: readonly WSChatHistoryItem[]): ChatItem[] {
  const out: ChatItem[] = [];
  let turn: ChatItem[] = [];
  const flush = (): void => {
    if (turn.length === 0) return;
    out.push(...foldTurn(turn));
    turn = [];
  };
  for (const it of items) {
    if (it.kind === "user") {
      flush();
      out.push({ kind: "user", text: it.text });
    } else if (it.kind === "assistant") {
      turn.push({ kind: "assistant", text: it.text });
    } else if (it.kind === "thinking") {
      turn.push({ kind: "thinking", text: it.text });
    } else {
      turn.push({
        kind: "tool",
        name: it.name,
        ...(it.status !== undefined ? { status: it.status } : {}),
        ...(it.args !== undefined ? { args: it.args } : {}),
      });
    }
  }
  flush();
  return out;
}
