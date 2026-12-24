/**
 * zustand 单一 store：draft buffer + check 结果 + proposals + chat。
 *
 * draft 纪律：files[path].text 是 buffer（可编辑），savedText 是上次写盘文本；
 * 两者不等 = 脏 → useWs debounce 后发 check（只带脏文件）。
 * Save 是唯一写盘路径；Apply 只写 buffer，永不直接落盘。
 */
import { create } from "zustand";
import type { Finding } from "../../src/dsl/types.ts";
import type { ModelJson } from "../../src/dsl/parse.ts";
import type {
  TriState,
  WSAnchorPos,
  WSAnchors,
  WSCheckResult,
  WSProposal,
  WSServerMessage,
} from "../../shared/ws-protocol.ts";

export interface FileBuffer {
  /** 当前 buffer（编辑即脏） */
  text: string;
  /** 上次 save 成功时的文本 */
  savedText: string;
}

export type ChatItem =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  | { kind: "tool"; name: string }
  | { kind: "proposal"; proposal: WSProposal };

export type AgentStatus = "idle" | "running" | "error";
export type ProposalOutcome = "applied" | "discarded";

export interface LocateRequest {
  path: string;
  line: number;
  column: number;
  /** 每次定位自增：同一点重复点击也要触发滚动/高亮 */
  seq: number;
}

interface AppState {
  project: string;
  entry: string;
  files: Record<string, FileBuffer>;
  activePath: string | null;

  findings: Finding[];
  anchors: WSAnchors | null;
  model: ModelJson | undefined;
  summary: Record<string, number>;
  states: Record<string, TriState>;
  checkOk: boolean;

  proposals: WSProposal[];
  /** 已处理的提案（Apply/Discard 后按钮消失，显示结果） */
  handledProposals: Record<string, ProposalOutcome>;

  chat: ChatItem[];
  agentStatus: AgentStatus;
  agentStatusMessage: string | undefined;

  connected: boolean;
  locate: LocateRequest | null;

  setActivePath: (path: string) => void;
  /** 编辑 → 标脏（savedText 不动） */
  setDraft: (path: string, text: string) => void;
  markSaved: (path: string) => void;
  ingestReady: (msg: Extract<WSServerMessage, { type: "ready" }>) => void;
  applyCheckResult: (result: WSCheckResult) => void;
  requestLocate: (pos: WSAnchorPos | { path: string; line: number; column: number }) => void;

  addProposal: (p: WSProposal) => void;
  discardProposal: (id: string) => void;
  /**
   * Apply 提案：sha256(当前 buffer) 与 baseHash 比对。
   * 不一致返回 "stale"（不写入，UI 弹二次确认）；force=true 跳过比对强制应用。
   * 成功只写 buffer（setDraft），写盘只走 save。
   */
  applyProposal: (p: WSProposal, force?: boolean) => Promise<"ok" | "stale">;

  pushChat: (item: ChatItem) => void;
  /** text_delta 流式追加：最后一条不是 assistant 就新开一条 */
  appendAssistantDelta: (content: string) => void;
  beginAssistant: () => void;
  setAgentStatus: (status: AgentStatus, message?: string) => void;
  setConnected: (connected: boolean) => void;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export const useStore = create<AppState>()((set, get) => ({
  project: "",
  entry: "",
  files: {},
  activePath: null,

  findings: [],
  anchors: null,
  model: undefined,
  summary: {},
  states: {},
  checkOk: false,

  proposals: [],
  handledProposals: {},

  chat: [],
  agentStatus: "idle",
  agentStatusMessage: undefined,

  connected: false,
  locate: null,

  setActivePath: (path) => set({ activePath: path }),

  setDraft: (path, text) =>
    set((s) => {
      const prev = s.files[path];
      return {
        files: {
          ...s.files,
          [path]: { text, savedText: prev ? prev.savedText : "" },
        },
      };
    }),

  markSaved: (path) =>
    set((s) => {
      const buf = s.files[path];
      if (!buf) return s;
      return { files: { ...s.files, [path]: { text: buf.text, savedText: buf.text } } };
    }),

  ingestReady: (msg) => {
    const files: Record<string, FileBuffer> = {};
    for (const f of msg.files) files[f.path] = { text: f.text, savedText: f.text };
    set({
      project: msg.project,
      entry: msg.entry,
      files,
      activePath: files[msg.entry] ? msg.entry : (Object.keys(files)[0] ?? null),
      findings: msg.manifestFindings,
    });
  },

  applyCheckResult: (result) =>
    set({
      checkOk: result.ok,
      findings: result.findings,
      anchors: result.anchors,
      model: result.model,
      summary: result.summary,
      states: result.states,
    }),

  requestLocate: (pos) =>
    set((s) => ({
      // 只有目标文件在闭包内才切 tab：CFG-/规范包/码表类 findings 的 path
      // （model.yaml 等）不在 files 里，切过去会卸载编辑器（内容消失）
      // 且 tab 失去选中。闭包外保持当前文件，locate 请求照发（DslPane 自然 no-op）。
      activePath: s.files[pos.path] !== undefined ? pos.path : s.activePath,
      locate: { path: pos.path, line: pos.line, column: pos.column, seq: (s.locate?.seq ?? 0) + 1 },
    })),

  addProposal: (p) =>
    set((s) => ({
      proposals: s.proposals.some((x) => x.id === p.id) ? s.proposals : [...s.proposals, p],
      chat: [...s.chat, { kind: "proposal", proposal: p }],
    })),

  discardProposal: (id) =>
    set((s) => ({ handledProposals: { ...s.handledProposals, [id]: "discarded" } })),

  applyProposal: async (p, force = false) => {
    const buf = get().files[p.path];
    // 文件不在 buffer（理论上 ready 会带全量文件）→ 无法比对，按 stale 处理不盲覆盖
    if (!buf) return "stale";
    const hash = await sha256Hex(buf.text);
    if (hash !== p.baseHash && !force) return "stale";
    get().setDraft(p.path, p.newText);
    set((s) => ({ handledProposals: { ...s.handledProposals, [p.id]: "applied" } }));
    return "ok";
  },

  pushChat: (item) => set((s) => ({ chat: [...s.chat, item] })),

  appendAssistantDelta: (content) =>
    set((s) => {
      const chat = [...s.chat];
      const last = chat[chat.length - 1];
      if (last && last.kind === "assistant") {
        chat[chat.length - 1] = { ...last, text: last.text + content };
      } else {
        chat.push({ kind: "assistant", text: content });
      }
      return { chat };
    }),

  beginAssistant: () =>
    set((s) => {
      const last = s.chat[s.chat.length - 1];
      if (last && last.kind === "assistant") return s;
      return { chat: [...s.chat, { kind: "assistant", text: "" }] };
    }),

  setAgentStatus: (status, message) => set({ agentStatus: status, agentStatusMessage: message }),
  setConnected: (connected) => set({ connected }),
}));

/** 脏文件 path 列表（TopBar Save 按钮 / useWs debounce check 消费） */
export function dirtyPaths(files: Record<string, FileBuffer>): string[] {
  return Object.keys(files).filter((p) => {
    const buf = files[p];
    return buf !== undefined && buf.text !== buf.savedText;
  });
}