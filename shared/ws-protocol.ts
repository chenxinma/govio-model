/**
 * `/ws` 通道协议契约 —— 双端类型单一来源（server/ 与 web/ 都从这里导入）。
 *
 * 纪律（照 govio-map X2 收敛后的 govio-model 版）：
 *   · `type` 是唯一判别字段；客户端容忍未知服务端消息（switch 无 default 不崩），
 *     服务端拒绝未知/非法客户端消息（回 error，连接不断）。
 *   · 附加字段容忍：新增消息类型对旧端零破坏。
 *   · /ws 浏览器 upgrade 只接受本机 HTTP(S) Origin；非浏览器无 Origin 放行，外部 Origin 返回 403。
 *
 * draft 模型（三栏画布的核心裁决）：
 *   · 编辑器 buffer = draft；`check` 只带**脏文件**的文本，服务端用 overrides 覆盖磁盘
 *     （collectSources(entry, drafts)）——画布渲染的永远是 buffer，不是主档。
 *   · `save` 是文本编辑的唯一写盘路径；Agent 的修改走 `proposal` → 用户 Apply → draft → check，
 *     永远不直接落盘。`delete_file` 是用户确认后的显式文件操作例外，不走 text=""。
 *
 * 工程管理（studio 欢迎页/新建/切换）：
 *   · `ready` **只在有当前工程时发送**：带 `--project` 启动时连接即发；无参启动（无当前
 *     工程）时连接**不发 ready**（不另立 welcome 消息，客户端以「已连接但无 ready」进入
 *     欢迎态并主动发 `project_list`）。`project_create` / `project_open` 成功后服务端向
 *     所有连接广播新的 `ready`（含 catalog），客户端据此切工程。
 *   · `ProjectSummary.dir` 统一为**数据根相对 POSIX 路径**（形如 `models/<slug>`；数据根 =
 *     GOVIO_HOME ?? 启动 cwd）；
 *   · `ready.entry`、`ready.files` 和 DBML 文件交互键均为工程相对 POSIX（如 `main.dbml`）；
 *     磁盘 manifest.inputs.entry 与 ProjectSummary.entry 仍保留原样，兼容已有清单和工程列表。
 *     `project_open` 的 `dir` 接受数据根相对或绝对路径，但服务端只允许 `models/*` 下的
 *     直接子目录（resolve + realpath 前缀检查，防 `..` 与符号链接越界）。
 *   · `project_error` 的 code 约定：`PROJECT_NAME_INVALID` / `PROJECT_ENTRY_INVALID` /
 *     `PROJECT_SOURCE_INVALID` / `PROJECT_EXISTS` / `PROJECT_NOT_FOUND` /
 *     `PROJECT_OUT_OF_SCOPE` / `PROJECT_LOAD_FAILED` / `PROJECT_CREATE_FAILED` /
 *     `PROJECT_LIST_FAILED` / `PROJECT_NONE`（无当前工程）。
 */
import type { Finding } from "../src/dsl/types.ts";
import type { ModelJson } from "../src/dsl/parse.ts";
import type { DslOp } from "../src/dsl/render.ts";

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
  /** 变更类型：新增 / 修改 / 删除（缺省按 update 展示） */
  op?: "create" | "update" | "delete";
  /** 目标文件（工程相对路径） */
  path: string;
  /** 提案时目标文件文本的 sha256：Apply 前比对当前 buffer，过期则警示不盲覆盖 */
  baseHash: string;
  /** 提案前的目标文件全文（diff 预览基底；旧服务端可缺省） */
  baseText?: string;
  /** 应用后的目标文件全文 */
  newText: string;
  /** 结构化变更：Apply 时在当前 buffer 上重放，避免多个提案互相覆盖（旧服务端可缺省） */
  change?: DslOp;
  /** 渲染出的块/行（卡片预览用，避免整文件 diff） */
  block: string;
  /** 校验该提案文本时命中的 error/warn findings（≤10 条） */
  findings: { code: string; severity: string; message: string; line?: number }[];
  /** 卡片一句话结论 */
  summary: string;
}

/** 新建向导第一步的模型来源：本期仅空白 / 粘贴 DBML（不支持 SQL DDL，§9 裁决 #2） */
export type NewProjectSource =
  | { kind: "blank" }
  | { kind: "dbml"; text: string };

/** 工程列表项（`listProjects()` 扫描 `models/<slug>/model.yaml` 产出，按 name 排序） */
export interface ProjectSummary {
  /** manifest `name` 原样 */
  name: string;
  /** 数据根相对 POSIX 路径：`models/<slug>` */
  dir: string;
  /** manifest.inputs.entry 原样；工程列表展示用，区别于 ready.entry 的工程相对文件键 */
  entry: string;
}

/**
 * DSL 编辑器补全/悬停用的目录（`ready.catalog` 下发；服务端从 META_KEYS 与
 * `config/naming.default.yaml` 映射，前端不直接 import src/）。可选字段：旧前端忽略不破协议。
 */
export interface DslCatalog {
  metadataKeys: { key: string; targets: string[]; valueType: string; hint?: string }[];
  typeHints: string[];
}

/** 可用模型选项（ModelRuntime.getAvailable 过滤后的有效凭证模型） */
export interface WSModelOption {
  provider: string;
  modelId: string;
  name: string;
}

/** 会话历史回放（打开工程时从该工程 session 文件恢复 chat 流） */
export type WSChatHistoryItem =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string }
  /** 模型思考（thinking 块）：回放后与运行态一样默认折叠，可展开 */
  | { kind: "thinking"; text: string }
  | { kind: "tool"; name: string; status?: "success" | "failure"; args?: unknown };

/** 逆向数据源 modal（TopBar「从数据源逆向…」）的提议区结果；不写盘 */
export interface WSReverseResult {
  ok: boolean;
  datasource: string;
  schema: string;
  /** 提议区文件路径（工程相对）；放入编辑器时作为未保存 draft 的 key */
  path: string;
  /** 提议区 DBML（ok 时） */
  dsl?: string;
  tables: string[];
  evidence: { kind: string; subject: string; confidence: number }[];
  proposals: { id: string; kind: string; subject: string; evidence: string; confidence: number }[];
  rewrites: { table: string; field: string; before: string; after: string }[];
  findings: Finding[];
}

export type WSClientMessage =
  | { type: "hello" }
  | { type: "check"; drafts: Record<string, string> }
  | { type: "save"; path: string; text: string }
  | { type: "delete_file"; path: string; drafts?: Record<string, string>; projectDir?: string }
  | { type: "prompt"; text: string; clientMsgId?: string }
  | { type: "abort" }
  | { type: "clear" }
  | { type: "get_available_models" }
  | { type: "set_model"; provider: string; modelId: string }
  | { type: "export_report"; kind: "design-doc" | "scorecard"; drafts?: Record<string, string> }
  | { type: "project_list" }
  | { type: "project_create"; name: string; entry: string; source: NewProjectSource }
  | { type: "project_open"; dir: string }
  | { type: "reverse_source"; datasource: string; schema?: string; tables?: string[]; dialect?: string };

export type WSServerMessage =
  | {
      type: "ready";
      project: string;
      /** 工程身份（数据根相对 POSIX 目录，如 models/sample）：重连合并靠它判同一工程，
       *  比 name 稳定（同名工程 / 改 name 不会错并或误拆）。旧服务端缺省。 */
      projectDir?: string;
      /** 工程相对入口键；与 files、findings、anchors 和 proposal.path 同一键空间 */
      entry: string;
      files: { path: string; text: string }[];
      manifestFindings: Finding[];
      /** DSL 补全目录（旧前端忽略不破协议） */
      catalog?: DslCatalog;
      /** 工程清单原文；工程内 path 统一为 model.yaml（旧前端忽略不破协议） */
      manifest?: { path: string; text: string };
      /** 该工程的 agent 会话历史（打开/切换工程时回放 chat 栏） */
      chatHistory?: WSChatHistoryItem[];
      /** 当前选用的模型（用户指定或会话恢复） */
      model?: { provider: string; modelId: string };
      /** 本会话已确认删除的文件 key；重连合并不得让旧草稿复活 */
      deletedPaths?: string[];
    }
  | { type: "project_list_result"; projects: ProjectSummary[] }
  | { type: "project_error"; message: string; code: string }
  | { type: "check_result"; result: WSCheckResult }
  | { type: "saved"; path: string }
  | { type: "file_deleted"; path: string; projectDir?: string; updates: { path: string; text: string }[] }
  | { type: "file_delete_error"; path: string; projectDir?: string; message: string }
  | { type: "error"; message: string }
  | { type: "agent_start" }
  /** aborted=true：这一轮是被用户中止的（客户端据此在轮末显示「已终止」，折叠规则不变） */
  | { type: "agent_end"; aborted?: boolean }
  | { type: "text_delta"; content: string }
  | { type: "thinking_delta"; content: string }
  | { type: "message_start" }
  | { type: "message_end" }
  | { type: "tool_start"; toolName: string; toolCallId?: string; args?: unknown }
  | { type: "tool_end"; toolName: string; toolCallId?: string; success: boolean }
  | { type: "proposal"; proposal: WSProposal }
  | { type: "chat_status"; status: "idle" | "running" | "error"; message?: string }
  | { type: "chat_cleared" }
  | { type: "available_models"; models: WSModelOption[]; current?: { provider: string; modelId: string } }
  | { type: "model_set"; provider: string; modelId: string }
  | { type: "report_exported"; kind: "design-doc" | "scorecard"; model: string; text: string }
  | { type: "reverse_result"; result: WSReverseResult };