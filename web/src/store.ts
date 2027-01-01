/**
 * zustand 单一 store：draft buffer + check 结果 + proposals + chat + 工程阶段。
 *
 * draft 纪律：files[path].text 是 buffer（可编辑），savedText 是上次写盘文本；
 * 两者不等 = 脏 → useWs debounce 后发 check（只带脏文件）。
 * Save 是唯一写盘路径；Apply 只写 buffer，永不直接落盘。
 *
 * 工程阶段（欢迎页 / 新建向导 / 三栏）：
 *   · phase=welcome：无当前工程（或未连接），欢迎页全屏；不渲染空三栏、不自动 check。
 *   · phase=loading：project_create / project_open 已发、等 ready（在欢迎页上叠 modal）。
 *   · phase=studio：ready 已到，三栏工作台；ingestReady 用 mergeReadyFiles 合并磁盘与
 *     当前 buffer（同一工程 = 重连，保留脏 draft 与 proposals；新工程全量换磁盘）。
 */
import { create } from "zustand";
import type { Finding, Severity } from "../../src/dsl/types.ts";
import type { ModelJson } from "../../src/dsl/parse.ts";
import type { CanvasView } from "../../shared/canvas.ts";
import type {
  DslCatalog,
  ProjectSummary,
  TriState,
  WSAnchorPos,
  WSAnchors,
  WSCheckResult,
  WSModelOption,
  WSProposal,
  WSReverseResult,
  WSServerMessage,
} from "../../shared/ws-protocol.ts";
import { newDbmlFileText, tableTemplate } from "./prompts.ts";
import { projectFileKey, removeUseToFile, sameDbmlPath } from "./path.ts";
import { applyOneProposal, applyProposalBatch, normalizeEol } from "./proposal-apply.ts";
import type { ApplyChain, BatchApplyItem } from "./proposal-apply.ts";
import { endTurn, foldHistory } from "./chat-fold.ts";
import type { ChatItem, ToolStatus } from "./chat-fold.ts";
import { isSameProject, mergeReadyFiles } from "./store-merge.ts";
import type { FileBuffer, ManifestBuffer, ProposalOutcome } from "./types.ts";

// 类型定义在 ./types.ts（不依赖 zustand，tests/ 的 node:test 可直接 import）；
// 这里 re-export 保持组件侧 from "../store.ts" 的既有 import 路径不变。
export type { FileBuffer, ManifestBuffer, ProposalOutcome } from "./types.ts";
export type { BatchApplyItem } from "./proposal-apply.ts";
export type { ChatItem, ProcessTool, ToolStatus } from "./chat-fold.ts";

export type AgentStatus = "idle" | "running" | "error";

/** 欢迎页 / 加载中 / 三栏工作台 */
export type Phase = "welcome" | "loading" | "studio";

export interface ProjectErrorState {
  message: string;
  code: string;
}

export interface PendingProject {
  kind: "create" | "open";
  label: string;
  /** 失败时回退到哪一态（从 studio 切工程失败回 studio；从欢迎页失败回 welcome） */
  from: Phase;
}

export interface ChatSeed {
  text: string;
  seq: number;
}

export interface LocateRequest {
  path: string;
  line: number;
  column: number;
  /** 每次定位自增：同一点重复点击也要触发滚动/高亮 */
  seq: number;
}

interface AppState {
  phase: Phase;
  project: string;
  /** 工程身份（数据根相对目录；来自 ready.projectDir）—— 比 name 稳定，重连合并靠它判同一工程 */
  projectDir: string;
  entry: string;
  files: Record<string, FileBuffer>;
  activePath: string | null;
  /** 文件删除等操作的错误，独立展示在 DSL 区，不写入 chat */
  fileError: string | null;
  /** 已确认删除的文件 key；同工程重连不得复活旧草稿 */
  deletedPaths: string[];

  /** 工程列表（欢迎页 / TopBar 下拉） */
  projectList: ProjectSummary[];
  projectListLoaded: boolean;
  /** 最近一次工程级错误（新建向导 / 欢迎页 / TopBar 显示，不关闭 modal） */
  projectError: ProjectErrorState | null;
  /** 正在创建/打开的目标工程 */
  pendingProject: PendingProject | null;
  /** DSL 补全/悬停目录（ready.catalog） */
  catalog: DslCatalog | null;
  /** model.yaml（设置面板编辑，save 走同一条写盘路径） */
  manifest: ManifestBuffer | null;
  manifestJustSaved: boolean;

  findings: Finding[];
  /** findings 面板按 severity 筛选；null = 不筛选 */
  findingsFilter: Severity | null;
  anchors: WSAnchors | null;
  model: ModelJson | undefined;
  summary: Record<string, number>;
  states: Record<string, TriState>;
  checkOk: boolean;

  proposals: WSProposal[];
  /** 已处理的提案（Apply/Discard 后按钮消失，显示结果） */
  handledProposals: Record<string, ProposalOutcome>;
  /**
   * 每个文件的应用链（我们自己 Apply 出来的文本序列）—— 过期判定用，见 proposal-apply.ts。
   * 外部改动会让当前文本不再是链尾，链随即失效（只丢判定能力，不丢数据）。
   */
  applyChain: Record<string, ApplyChain>;

  chat: ChatItem[];
  agentStatus: AgentStatus;
  agentStatusMessage: string | undefined;
  /**
   * 本轮（一次 prompt → agent_end）在 chat 数组里的起点下标；null = 不在轮中。
   * agent_start 记、agent_end（含中止）据此折叠本轮过程项。
   */
  turnStart: number | null;

  /** 可用模型列表（服务端 get_available_models） */
  modelOptions: WSModelOption[];
  /** 当前选中的模型（服务端 model_set / ready.model 确认） */
  selectedModel: { provider: string; modelId: string } | null;

  connected: boolean;
  locate: LocateRequest | null;
  /** DSL 编辑器光标（A5 反向定位：DSL 行 → 画布节点高亮） */
  cursor: { path: string; line: number } | null;
  /** 画布视图（概念 / 逻辑 / 物理 / 主题域；只读渲染，D26） */
  canvasView: CanvasView;
  /** 已折叠的分组（domain/layer 键 → true） */
  collapsedGroups: Record<string, true>;

  /** 弹层/面板开关（TopBar / WelcomeScreen / CanvasPane 触发） */
  newProjectOpen: boolean;
  settingsOpen: boolean;
  pasteOpen: boolean;
  /** 逆向数据源 modal 开关与最近一次结果（提议区，不写盘） */
  reverseOpen: boolean;
  reverseResult: WSReverseResult | null;
  reverseError: string | null;
  /** 填入 chat 输入框 + 聚焦（CTA / 示例 prompt 共用；seq 自增保证重复点击也生效） */
  chatSeed: ChatSeed | null;
  /** 聚焦 DSL 编辑器（seq 自增） */
  editorFocusSeq: number;

  setActivePath: (path: string) => void;
  /** 编辑 → 标脏（savedText 不动） */
  setDraft: (path: string, text: string) => void;
  markSaved: (path: string) => void;
  /** 新建 *.dbml 到 buffer（未写盘 → 脏；保存走 save） */
  createFile: (path: string, text?: string) => void;
  /** 服务端已确认磁盘删除：清理 buffer/import/应用链 */
  applyFileDeletion: (path: string, updates: { path: string; text: string }[]) => void;
  setFileError: (message: string | null) => void;
  /** 向当前 entry buffer 末尾插入最小 Table 模板；返回插入的表名 */
  insertTableTemplate: () => string | null;

  ingestReady: (msg: Extract<WSServerMessage, { type: "ready" }>) => void;
  applyCheckResult: (result: WSCheckResult) => void;
  requestLocate: (pos: WSAnchorPos | { path: string; line: number; column: number }) => void;

  addProposal: (p: WSProposal) => void;
  discardProposal: (id: string) => void;
  /** 服务端 /clear 后清屏：chat/proposals/状态一并清空 */
  clearChat: () => void;
  /**
   * Apply 提案：拿提案自带 `baseText` 与当前 buffer 比对 —— 相同（fresh）或落在
   * 本会话自己 Apply 出来的文本链上（chain）都可用，其余判过期并返回提示文案不落地；
   * 然后在当前 buffer 上重放结构化变更 `change`（多个提案不互相覆盖；无 `change` 的
   * 旧提案退回写入 newText），切到该文件 tab 并定位首个改动行；写盘仍只走 save。
   * 返回错误文案（失败不一并吞掉），成功返回 null。
   */
  applyProposal: (p: WSProposal) => string | null;
  /**
   * 批量应用：按传入顺序（到达序）在同一份运行文本上逐条重放，中途失败/过期只标记自己，
   * 不阻断其余；全部应用完再一次性提交 files/handledProposals（只触发一次 check）。
   */
  applyProposals: (ids: readonly string[]) => BatchApplyItem[];

  pushChat: (item: ChatItem) => void;
  /** text_delta 流式追加：最后一条不是 assistant 就新开一条 */
  appendAssistantDelta: (content: string) => void;
  /** thinking_delta 流式追加：最后一条不是 thinking 就新开一条 */
  appendThinkingDelta: (content: string) => void;
  beginAssistant: () => void;
  finishTool: (toolName: string, toolCallId: string | undefined, success: boolean) => void;
  setAgentStatus: (status: AgentStatus, message?: string) => void;
  /** agent_start：记本轮起点，之后的过程项在 agent_end 时折叠 */
  beginTurn: () => void;
  /** agent_end：折叠本轮 thinking/tool；aborted=true 时轮末多一行「已终止」 */
  endTurn: (aborted: boolean) => void;
  setModelOptions: (options: WSModelOption[]) => void;
  setSelectedModel: (model: { provider: string; modelId: string } | null) => void;
  setConnected: (connected: boolean) => void;
  setCursor: (cursor: { path: string; line: number } | null) => void;
  setCanvasView: (view: CanvasView) => void;
  toggleGroup: (key: string) => void;

  setProjectList: (projects: ProjectSummary[]) => void;
  enterWelcome: () => void;
  beginProject: (kind: PendingProject["kind"], label: string) => void;
  failProject: (err: ProjectErrorState) => void;
  clearProjectError: () => void;

  setNewProjectOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setPasteOpen: (open: boolean) => void;
  setReverseOpen: (open: boolean) => void;
  setReverseResult: (result: WSReverseResult | null) => void;
  setReverseError: (err: string | null) => void;
  toggleFindingsFilter: (sev: Severity) => void;
  setFindingsFilter: (sev: Severity | null) => void;
  setManifestDraft: (text: string) => void;
  markManifestSaved: (path: string) => void;
  seedChat: (text: string) => void;
  focusEditor: (path?: string) => void;
}

/** 切换工程时重置的 per-project 状态；工厂函数保证每次新对象/新数组，避免跨工程复用可变引用 */
function resetProjectState() {
  return {
    findings: [] as Finding[],
    findingsFilter: null as Severity | null,
    anchors: null as WSAnchors | null,
    model: undefined as ModelJson | undefined,
    summary: {} as Record<string, number>,
    states: {} as Record<string, TriState>,
    checkOk: false,
    proposals: [] as WSProposal[],
    handledProposals: {} as Record<string, ProposalOutcome>,
    applyChain: {} as Record<string, ApplyChain>,
    chat: [] as ChatItem[],
    agentStatus: "idle" as AgentStatus,
    agentStatusMessage: undefined as string | undefined,
    turnStart: null as number | null,
    locate: null as LocateRequest | null,
    reverseResult: null as WSReverseResult | null,
    chatSeed: null as ChatSeed | null,
    cursor: null as { path: string; line: number } | null,
    canvasView: "logical" as CanvasView,
    collapsedGroups: {} as Record<string, true>,
    fileError: null as string | null,
    deletedPaths: [] as string[],
  };
}

const projectPathContext = (state: Pick<AppState, "entry" | "projectDir">) => ({
  entry: state.entry,
  entryKey: state.entry,
  projectDir: state.projectDir,
});
const fileKey = (path: string, state: Pick<AppState, "entry" | "projectDir">): string =>
  projectFileKey(path, projectPathContext(state));

function normalizeCheckPaths(result: WSCheckResult, state: Pick<AppState, "entry" | "projectDir">): WSCheckResult {
  const pos = <T extends { path: string }>(value: T): T => ({ ...value, path: fileKey(value.path, state) });
  const record = <T extends { path: string }>(values: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, pos(value)]));
  return {
    ...result,
    findings: result.findings.map(pos),
    anchors: {
      tables: record(result.anchors.tables),
      fields: record(result.anchors.fields),
      refs: result.anchors.refs.map(pos),
      ranges: record(result.anchors.ranges),
    },
  };
}

export const useStore = create<AppState>()((set, get) => ({
  phase: "welcome",
  project: "",
  projectDir: "",
  entry: "",
  files: {},
  activePath: null,
  fileError: null,
  deletedPaths: [],

  projectList: [],
  projectListLoaded: false,
  projectError: null,
  pendingProject: null,
  catalog: null,
  manifest: null,
  manifestJustSaved: false,

  findings: [],
  findingsFilter: null,
  anchors: null,
  model: undefined,
  summary: {},
  states: {},
  checkOk: false,

  proposals: [],
  handledProposals: {},
  applyChain: {},

  chat: [],
  agentStatus: "idle",
  agentStatusMessage: undefined,
  turnStart: null,

  modelOptions: [],
  selectedModel: null,

  connected: false,
  locate: null,
  cursor: null,
  canvasView: "logical",
  collapsedGroups: {},

  newProjectOpen: false,
  settingsOpen: false,
  pasteOpen: false,
  reverseOpen: false,
  reverseResult: null,
  reverseError: null,
  chatSeed: null,
  editorFocusSeq: 0,

  setActivePath: (path) => set((s) => {
    const key = fileKey(path, s);
    return { activePath: s.files[key] !== undefined ? key : path };
  }),

  setDraft: (path, text) =>
    set((s) => {
      const key = fileKey(path, s);
      const prev = s.files[key];
      return {
        files: {
          ...s.files,
          [key]: { text, savedText: prev ? prev.savedText : "" },
        },
      };
    }),

  markSaved: (path) =>
    set((s) => {
      const key = fileKey(path, s);
      const buf = s.files[key];
      if (!buf) return {};
      return { files: { ...s.files, [key]: { text: buf.text, savedText: buf.text } } };
    }),

  createFile: (path, text) =>
    set((s) => {
      const key = fileKey(path, s);
      if (s.files[key] !== undefined) return {};
      return {
        files: { ...s.files, [key]: { text: text ?? newDbmlFileText(key), savedText: "" } },
        activePath: key,
        deletedPaths: s.deletedPaths.filter((p) => !sameDbmlPath(p, key)),
        fileError: null,
      };
    }),

  applyFileDeletion: (rawPath, updates) =>
    set((s) => {
      const path = fileKey(rawPath, s);
      const files = { ...s.files };
      const removedKeys = Object.keys(files).filter((key) => sameDbmlPath(key, path));
      for (const key of removedKeys) delete files[key];
      const chains = { ...s.applyChain };
      for (const key of Object.keys(chains)) if (sameDbmlPath(key, path)) delete chains[key];
      for (const update of updates) {
        const updatePath = fileKey(update.path, s);
        const key = Object.keys(files).find((candidate) => sameDbmlPath(candidate, updatePath));
        if (key === undefined) continue;
        const buf = files[key]!;
        const clean = buf.text === buf.savedText;
        files[key] = {
          text: clean ? update.text : removeUseToFile(buf.text, key, path),
          savedText: update.text,
        };
        delete chains[key];
      }
      const activeRemoved = s.activePath !== null && sameDbmlPath(s.activePath, path);
      const activePath = activeRemoved
        ? (s.files[s.entry] !== undefined && !sameDbmlPath(s.entry, path) ? s.entry : (Object.keys(files).sort()[0] ?? null))
        : s.activePath;
      const handledProposals = { ...s.handledProposals };
      for (const proposal of s.proposals) {
        if (sameDbmlPath(proposal.path, path) && handledProposals[proposal.id] === undefined) {
          handledProposals[proposal.id] = "discarded";
        }
      }
      return {
        files,
        activePath,
        applyChain: chains,
        handledProposals,
        deletedPaths: [...s.deletedPaths.filter((p) => !sameDbmlPath(p, path)), path],
        locate: s.locate && sameDbmlPath(s.locate.path, path) ? null : s.locate,
        cursor: s.cursor && sameDbmlPath(s.cursor.path, path) ? null : s.cursor,
        fileError: null,
      };
    }),

  setFileError: (fileError) => set({ fileError }),

  insertTableTemplate: () => {
    const s = get();
    const target = s.entry !== "" && s.files[s.entry] !== undefined ? s.entry : s.activePath;
    if (target === null) return null;
    const buf = s.files[target];
    if (!buf) return null;

    const existing = new Set<string>(Object.keys(s.anchors?.tables ?? {}));
    for (const schema of s.model?.schemas ?? []) {
      for (const t of schema.tables ?? []) existing.add(t.name);
    }
    let name = "new_table";
    let i = 2;
    while (existing.has(name)) {
      name = `new_table_${i}`;
      i++;
    }
    const sep = buf.text.endsWith("\n\n") ? "" : buf.text.endsWith("\n") ? "\n" : "\n\n";
    s.setDraft(target, buf.text + sep + tableTemplate(name));
    s.setActivePath(target);
    return name;
  },

  ingestReady: (msg) => {
    const prev = get();
    const entry = projectFileKey(msg.entry, { entry: msg.entry, entryKey: msg.entry, projectDir: msg.projectDir });
    const incomingContext = { entry: msg.entry, entryKey: entry, projectDir: msg.projectDir };
    const incomingPath = (path: string): string => projectFileKey(path, incomingContext);
    const ready = {
      ...msg,
      entry,
      files: msg.files.map((file) => ({ ...file, path: incomingPath(file.path) })),
      manifestFindings: msg.manifestFindings.map((finding) => ({ ...finding, path: incomingPath(finding.path) })),
      ...(msg.manifest ? { manifest: { ...msg.manifest, path: incomingPath(msg.manifest.path) } } : {}),
      ...(msg.deletedPaths ? { deletedPaths: msg.deletedPaths.map(incomingPath) } : {}),
    };
    // ws 重连会再发一次 ready：同一工程走合并（保脏 buffer / 提案），不重建
    const merged = mergeReadyFiles(
      {
        project: prev.project,
        files: prev.files,
        proposals: prev.proposals,
        handledProposals: prev.handledProposals,
        manifest: prev.manifest,
        projectDir: prev.projectDir,
        entry: prev.entry,
        activePath: prev.activePath,
        deletedPaths: prev.deletedPaths,
      },
      ready
    );
    const files = merged.files;
    const manifest: ManifestBuffer | null = merged.manifest;
    const sameProject = isSameProject(prev, ready);
    const previousActive = prev.activePath !== null
      ? projectFileKey(prev.activePath, { entry: prev.entry, entryKey: entry, projectDir: msg.projectDir ?? prev.projectDir })
      : null;
    const activePath = sameProject && previousActive !== null && files[previousActive] !== undefined
      ? previousActive
      : (files[entry] ? entry : (Object.keys(files)[0] ?? null));
    const applyChain = sameProject
      ? Object.fromEntries(Object.entries(prev.applyChain).map(([path, chain]) => [
        projectFileKey(path, { entry: prev.entry, entryKey: entry, projectDir: msg.projectDir ?? prev.projectDir }), chain,
      ]))
      : {};
    set({
      ...resetProjectState(),
      phase: "studio",
      project: msg.project,
      projectDir: msg.projectDir ?? "",
      entry,
      files,
      proposals: merged.proposals,
      handledProposals: merged.handledProposals,
      // 同一工程重连：应用链跟 proposals 一起保留；换工程则全部清空。
      applyChain,
      activePath,
      deletedPaths: merged.deletedPaths,
      findings: ready.manifestFindings,
      pendingProject: null,
      projectError: null,
      catalog: msg.catalog ?? null,
      manifest,
      manifestJustSaved: false,
      fileError: merged.pathConflicts?.length
        ? `同一文件的旧草稿路径存在冲突：${merged.pathConflicts.join("；")}。已优先保留激活草稿，请核对内容。`
        : null,
      newProjectOpen: false,
      pasteOpen: false,
      reverseOpen: false,
      reverseResult: null,
      chat: foldHistory(msg.chatHistory ?? []),
      turnStart: null,
      ...(msg.model !== undefined ? { selectedModel: msg.model } : {}),
    });
  },

  applyCheckResult: (result) =>
    set((s) => {
      const normalized = normalizeCheckPaths(result, s);
      return {
        checkOk: normalized.ok,
        findings: normalized.findings,
        anchors: normalized.anchors,
        model: normalized.model,
        summary: normalized.summary,
        states: normalized.states,
      };
    }),

  requestLocate: (pos) =>
    set((s) => {
      const path = fileKey(pos.path, s);
      return {
        activePath: s.files[path] !== undefined ? path : s.activePath,
        locate: { path, line: pos.line, column: pos.column, seq: (s.locate?.seq ?? 0) + 1 },
      };
    }),

  addProposal: (p) =>
    set((s) => {
      const proposal = { ...p, path: fileKey(p.path, s) };
      return {
        proposals: s.proposals.some((x) => x.id === proposal.id) ? s.proposals : [...s.proposals, proposal],
        chat: [...s.chat, { kind: "proposal", proposal }],
      };
    }),

  discardProposal: (id) =>
    set((s) => ({ handledProposals: { ...s.handledProposals, [id]: "discarded" } })),

  clearChat: () =>
    set({
      chat: [],
      proposals: [],
      handledProposals: {},
      applyChain: {},
      agentStatus: "idle",
      agentStatusMessage: undefined,
      turnStart: null,
    }),

  applyProposal: (rawProposal) => {
    const s = get();
    const path = fileKey(rawProposal.path, s);
    const p = { ...rawProposal, path };
    const buf = s.files[path];
    if (buf === undefined) return `目标文件不在当前工程闭包内或已删除：${path}`;
    const prev = buf.text;
    const r = applyOneProposal(p, prev, s.applyChain[path] ?? []);
    if (!r.ok) return r.message;
    get().setDraft(path, r.text);
    const line = firstChangedLine(prev, r.text);
    get().requestLocate({ path, line, column: 1 });
    set((st) => ({
      handledProposals: { ...st.handledProposals, [p.id]: "applied" },
      applyChain: { ...st.applyChain, [path]: r.chain },
    }));
    return null;
  },

  applyProposals: (ids) => {
    const s = get();
    const wanted = new Set(ids);
    // 按到达序（proposals 数组序）执行，不按点击顺序 —— 重放顺序决定最终文本
    const batch = s.proposals.filter((p) => wanted.has(p.id) && s.handledProposals[p.id] === undefined);
    if (batch.length === 0) return [];

    const outcome = applyProposalBatch(
      batch,
      Object.fromEntries(Object.entries(s.files).map(([path, buf]) => [path, buf.text])),
      s.applyChain
    );

    const handled: Record<string, ProposalOutcome> = { ...s.handledProposals };
    for (const it of outcome.items) if (it.status === "applied") handled[it.id] = "applied";

    const files = { ...s.files };
    let firstLocated: { path: string; line: number } | null = null;
    for (const [path, text] of Object.entries(outcome.texts)) {
      const prev = files[path];
      if (prev === undefined) continue;
      files[path] = { text, savedText: prev.savedText };
      if (firstLocated === null) firstLocated = { path, line: firstChangedLine(prev.text, text) };
    }

    set((st) => ({
      files,
      handledProposals: handled,
      applyChain: { ...st.applyChain, ...outcome.chains },
    }));
    // 只切一次 tab / 只定位一次（逐条调 applyProposal 会连续跳 N 次编辑器）
    if (firstLocated !== null) get().requestLocate({ ...firstLocated, column: 1 });
    return outcome.items;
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

  appendThinkingDelta: (content) =>
    set((s) => {
      const chat = [...s.chat];
      const last = chat[chat.length - 1];
      if (last && last.kind === "thinking") {
        chat[chat.length - 1] = { ...last, text: last.text + content };
      } else {
        chat.push({ kind: "thinking", text: content });
      }
      return { chat };
    }),

  beginAssistant: () =>
    set((s) => {
      const last = s.chat[s.chat.length - 1];
      if (last && last.kind === "assistant") return {};
      return { chat: [...s.chat, { kind: "assistant", text: "" }] };
    }),

  finishTool: (toolName, toolCallId, success) =>
    set((s) => {
      const status: ToolStatus = success ? "success" : "failure";
      const chat = [...s.chat];
      // 优先按 toolCallId 精确匹配；旧消息无 id 时回退到最后一个同名 tool 行
      let idx = -1;
      if (toolCallId !== undefined) {
        for (let i = chat.length - 1; i >= 0; i--) {
          const it = chat[i];
          if (it && it.kind === "tool" && it.toolCallId === toolCallId) {
            idx = i;
            break;
          }
        }
      }
      if (idx < 0) {
        for (let i = chat.length - 1; i >= 0; i--) {
          const it = chat[i];
          if (it && it.kind === "tool" && it.name === toolName) {
            idx = i;
            break;
          }
        }
      }
      if (idx < 0) return {};
      const item = chat[idx];
      if (!item || item.kind !== "tool") return {};
      chat[idx] = { ...item, status };
      return { chat };
    }),

  setAgentStatus: (status, message) =>
    set({ agentStatus: status, agentStatusMessage: message }),

  beginTurn: () =>
    set((s) => ({
      agentStatus: "running",
      agentStatusMessage: undefined,
      // 从当前 chat 末尾起算：本轮之后 push 的项都属于这一轮
      turnStart: s.chat.length,
    })),

  endTurn: (aborted) =>
    set((s) => ({
      agentStatus: "idle",
      agentStatusMessage: undefined,
      chat: s.turnStart === null ? s.chat : endTurn(s.chat, s.turnStart, aborted),
      turnStart: null,
    })),

  setModelOptions: (options) => set({ modelOptions: options }),
  setSelectedModel: (selectedModel) => set({ selectedModel }),

  setConnected: (connected) =>
    set((s) => {
      if (connected) return { connected: true };
      if (s.phase === "studio")
        return { connected: false, phase: "welcome", pendingProject: null };
      if (s.phase === "loading")
        return {
          connected: false,
          phase: s.pendingProject?.from ?? "welcome",
          pendingProject: null,
        };
      return { connected: false };
    }),

  setProjectList: (projects) => set({ projectList: projects, projectListLoaded: true }),

  enterWelcome: () => set({ phase: "welcome", pendingProject: null }),

  beginProject: (kind, label) =>
    set((s) => ({
      phase: "loading",
      // 显式 create / open = 换工程：清掉旧身份，重连合并绝不把旧 draft 带进新工程
      project: "",
      projectDir: "",
      pendingProject: {
        kind,
        label,
        from: s.phase === "loading" ? (s.pendingProject?.from ?? "welcome") : s.phase,
      },
      projectError: null,
    })),

  failProject: (err) =>
    set((s) => ({
      phase: s.pendingProject?.from ?? s.phase,
      pendingProject: null,
      projectError: err,
    })),

  clearProjectError: () => set({ projectError: null }),

  setNewProjectOpen: (open) => set({ newProjectOpen: open, projectError: null }),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setPasteOpen: (open) => set({ pasteOpen: open }),
  setReverseOpen: (open) => set({ reverseOpen: open, reverseError: null, ...(open ? {} : { reverseResult: null }) }),
  setReverseResult: (result) =>
    set((s) => {
      if (result === null) return { reverseResult: null };
      const path = fileKey(result.path, s);
      return {
        reverseResult: { ...result, path, findings: result.findings.map((finding) => ({ ...finding, path: fileKey(finding.path, s) })) },
        reverseError: null,
      };
    }),
  setReverseError: (err) => set({ reverseError: err }),

  setCursor: (cursor) => set((s) => ({ cursor: cursor === null ? null : { ...cursor, path: fileKey(cursor.path, s) } })),
  setCanvasView: (view) => set({ canvasView: view }),
  toggleGroup: (key) =>
    set((s) => {
      const next = { ...s.collapsedGroups };
      if (next[key] !== undefined) delete next[key];
      else next[key] = true;
      return { collapsedGroups: next };
    }),

  toggleFindingsFilter: (sev) =>
    set((s) => ({ findingsFilter: s.findingsFilter === sev ? null : sev })),
  setFindingsFilter: (sev) => set({ findingsFilter: sev }),

  setManifestDraft: (text) =>
    set((s) => (s.manifest ? { manifest: { ...s.manifest, text }, manifestJustSaved: false } : {})),

  markManifestSaved: (path) =>
    set((s) => {
      const key = fileKey(path, s);
      return s.manifest && sameDbmlPath(s.manifest.path, key)
        ? { manifest: { ...s.manifest, savedText: s.manifest.text }, manifestJustSaved: true }
        : {};
    }),

  seedChat: (text) =>
    set((s) => ({ chatSeed: { text, seq: (s.chatSeed?.seq ?? 0) + 1 } })),

  focusEditor: (path) =>
    set((s) => {
      const key = path !== undefined ? fileKey(path, s) : undefined;
      return {
        activePath: key !== undefined && s.files[key] !== undefined ? key : s.activePath,
        editorFocusSeq: s.editorFocusSeq + 1,
      };
    }),
}));

/** 首个差异行（1-based）；相同则返回末行+1，供 Apply 后定位 */
function firstChangedLine(before: string, after: string): number {
  const a = normalizeEol(before).split("\n");
  const b = normalizeEol(after).split("\n");
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i + 1;
  return n + 1;
}

/** 脏文件 path 列表（TopBar Save 按钮 / useWs debounce check 消费） */
export function dirtyPaths(files: Record<string, FileBuffer>): string[] {
  return Object.keys(files).filter((p) => {
    const buf = files[p];
    return buf !== undefined && buf.text !== buf.savedText;
  });
}

/** 清单是否脏（设置面板 / 全部保存 / beforeunload 用） */
export function manifestDirty(manifest: ManifestBuffer | null): boolean {
  return manifest !== null && manifest.text !== manifest.savedText;
}

/** 是否存在任何未保存改动（DBML buffer 或 model.yaml） */
export function hasUnsavedChanges(
  files: Record<string, FileBuffer>,
  manifest: ManifestBuffer | null
): boolean {
  return dirtyPaths(files).length > 0 || manifestDirty(manifest);
}
