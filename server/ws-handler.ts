/**
 * `/ws` 通道（协议契约见 shared/ws-protocol.ts）。
 *
 * draft 模型的服务端半边：
 *   · `check` 只带脏文件文本 → collectSources(entry, drafts) 覆盖磁盘 → 画布渲染 buffer；
 *   · `save` 是**唯一写盘路径**（resolveInProject 守卫防穿越）；
 *   · Agent 事件（流式文本 / tool 行 / proposal）广播给所有连接；
 *   · 未知/非法客户端消息回 error、连接不断（契约的容忍规则）。
 *
 * 工程管理（studio 欢迎页 / 新建 / 切换）：
 *   · 当前工程是可变状态（启动时 `--project` 可空）；无当前工程时连接**不发 ready**，
 *     客户端以「已连接但无 ready」进入欢迎态并拉 `project_list`；不另立 welcome 消息；
 *   · `project_create` / `project_open` 成功后切当前工程、清空 lastDrafts、重置 agent 会话，
 *     并广播新的 `ready`（含 `catalog`）；
 *   · 无工程时 check/save/prompt 回 `project_error`（code=PROJECT_NONE），工具闭包读当前工程。
 */
import type { IncomingMessage, Server } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import type { AgentSession, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { phase1Keys } from "../src/dsl/metadata.ts";
import { loadNamingPack } from "../src/semantics/naming-pack.ts";
import {
  createProject, listProjects, manifestClientPath, openProject, projectSources, resolveInProject,
  ProjectError, REPO_ROOT,
} from "./project.ts";
import type { Project } from "./project.ts";
import { runCheck } from "./check-bridge.ts";
import { checkProject } from "../src/semantics/engine.ts";
import { renderDesignDoc } from "../src/docs/design-doc.ts";
import { evaluateScoreGate, renderScorecardJson } from "../src/scorecard/scorecard.ts";
import { buildGovioTools } from "./tools.ts";
import { runnerFromEnv } from "../src/reverse/cli.ts";
import type { CliRunner } from "../src/reverse/cli.ts";
import { reverseSource } from "../src/reverse/pipeline.ts";
import type { ReverseDialect } from "../src/reverse/pipeline.ts";
import {
  archiveProjectHistory, currentSessionModel, getOrCreateSession, getSession, listAvailableModels,
  loadProjectHistory, resetSession, setSessionModel,
} from "./agent.ts";
import type {
  DslCatalog, NewProjectSource, WSClientMessage, WSServerMessage,
} from "../shared/ws-protocol.ts";

export interface SetupWebSocketOptions {
  /**
   * 非 /ws 的 upgrade 请求是否 destroy。
   * 生产单端口：没有别的 ws 服务，销毁合理；
   * **dev 形态 vite 的 HMR websocket 共用同一个 httpServer（pathname `/`）**，
   * 销毁它 = HMR 断连 → vite client 重连后整页刷新 → 死循环（实测踩过）。
   */
  destroyForeignUpgrades?: boolean;
  /** 逆向用的 govio-cli 通道（逆向 modal 与 Agent 工具共用；缺省 runnerFromEnv） */
  reverseRunner?: () => CliRunner;
}

/** 单色会话状态：当前工程 + 最近一次 check 的 drafts（工具提案以它为基底） */
interface StudioState {
  project: Project | null;
  lastDrafts: Record<string, string>;
  /** 用户指定的模型（跨会话/工程保留；下次创建会话时应用） */
  selectedModel?: { provider: string; modelId: string };
}

/** 配置包缺失时的类型补全兜底（确定性静态列表；正常路径读 config/naming.default.yaml） */
const FALLBACK_TYPE_HINTS = [
  "int", "bigint", "varchar", "decimal", "text", "date", "timestamp", "boolean", "uuid", "jsonb",
];

/** DSL 目录：metadataKeys 只下发一期键（phase1Keys；hint=doc），typeHints 来自默认规范包 types.allowed */
function buildCatalog(): DslCatalog {
  const metadataKeys = phase1Keys().map((d) => ({
    key: d.key,
    targets: [...d.targets],
    valueType: d.valueType,
    ...(d.doc ? { hint: d.doc } : {}),
  }));
  const pack = loadNamingPack(join(REPO_ROOT, "config", "naming.default.yaml"));
  const typeHints = pack.types.allowed.length > 0 ? [...pack.types.allowed] : [...FALLBACK_TYPE_HINTS];
  return { metadataKeys, typeHints };
}

export function setupWebSocket(server: Server, project: Project | null, opts: SetupWebSocketOptions = {}): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  const sockets = new Set<WebSocket>();
  const state: StudioState = { project, lastDrafts: {} };
  let catalogCache: DslCatalog | null = null;
  const getCatalog = (): DslCatalog => (catalogCache ??= buildCatalog());
  const currentModel = (): { provider: string; modelId: string } | undefined =>
    currentSessionModel() ?? state.selectedModel;

  let subscribedFor: AgentSession | null = null;
  let unsubscribeSession: (() => void) | null = null;

  const send = (ws: WebSocket, msg: WSServerMessage): void => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  const broadcast = (msg: WSServerMessage): void => {
    for (const ws of sockets) send(ws, msg);
  };

  const manifestForClient = (p: Project): { path: string; text: string } | null => {
    try {
      return { path: manifestClientPath(p.manifestPath), text: readFileSync(p.manifestPath, "utf8") };
    } catch {
      return null;
    }
  };

  const readyMessage = (p: Project): WSServerMessage => {
    const manifest = manifestForClient(p);
    const model = currentModel();
    return {
      type: "ready",
      project: p.manifest.name,
      entry: p.entry,
      files: projectSources(p).map((s) => ({ path: s.path, text: s.text })),
      manifestFindings: p.manifestFindings,
      catalog: getCatalog(),
      chatHistory: loadProjectHistory(p),
      ...(manifest !== null ? { manifest } : {}),
      ...(model !== undefined ? { model } : {}),
    };
  };

  const sendProjectError = (ws: WebSocket, e: unknown, fallbackCode: string): void => {
    if (e instanceof ProjectError) {
      send(ws, { type: "project_error", code: e.code, message: e.message });
      return;
    }
    send(ws, {
      type: "project_error",
      code: fallbackCode,
      message: e instanceof Error ? e.message : String(e),
    });
  };

  /** 切换/新建成功：停旧会话 → 改当前工程 → 清 drafts → 重置 agent 会话 → 广播 ready */
  const switchProject = (next: Project): void => {
    // 旧会话若仍在 streaming，先 abort：避免它继续向新工程推 proposal
    const old = getSession();
    if (old?.isStreaming) void old.abort().catch(() => undefined);
    state.project = next;
    state.lastDrafts = {};
    resetSession();
    unsubscribeSession?.();
    unsubscribeSession = null;
    subscribedFor = null;
    broadcast(readyMessage(next));
  };

  const tools: ToolDefinition[] = buildGovioTools({
    getProject: () => state.project,
    getDrafts: () => state.lastDrafts,
    runCheck: (drafts) => {
      const p = state.project;
      if (!p) throw new Error("当前没有打开的工程");
      return runCheck(p, drafts);
    },
    pushProposal: (proposal) => broadcast({ type: "proposal", proposal }),
    ...(opts.reverseRunner ? { reverseRunner: opts.reverseRunner } : {}),
  });

  /** 会话事件 → 广播；会话每次重建（切换工程）重新订阅，旧会话先退订 */
  async function ensureSession(): Promise<AgentSession> {
    const p = state.project;
    if (!p) throw new Error("当前没有打开的工程");
    const s = await getOrCreateSession(tools, p, state.selectedModel);
    if (subscribedFor !== s) {
      unsubscribeSession?.();
      subscribedFor = s;
      unsubscribeSession = s.subscribe((event) => {
        switch (event.type) {
          case "agent_start":
            broadcast({ type: "agent_start" });
            break;
          case "message_update":
            if (event.assistantMessageEvent.type === "text_delta")
              broadcast({ type: "text_delta", content: event.assistantMessageEvent.delta });
            else if (event.assistantMessageEvent.type === "thinking_delta")
              broadcast({ type: "thinking_delta", content: event.assistantMessageEvent.delta });
            break;
          case "tool_execution_start":
            broadcast({ type: "tool_start", toolName: event.toolName, toolCallId: event.toolCallId, args: event.args });
            break;
          case "tool_execution_end":
            broadcast({ type: "tool_end", toolName: event.toolName, toolCallId: event.toolCallId, success: !event.isError });
            break;
          case "message_start":
            if (event.message.role === "assistant") broadcast({ type: "message_start" });
            break;
          case "message_end":
            if (event.message.role === "assistant") broadcast({ type: "message_end" });
            break;
          case "agent_end":
            broadcast({ type: "agent_end" });
            broadcast({ type: "chat_status", status: "idle" });
            break;
        }
      });
    }
    return s;
  }

  server.on("upgrade", (req: IncomingMessage, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") {
      // 别人的 upgrade（dev 下 vite HMR 走 `/`）：不管、不销毁
      if (opts.destroyForeignUpgrades !== false) socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (ws: WebSocket) => {
    sockets.add(ws);
    // 有当前工程才发 ready；无工程（无参启动）不发 → 客户端进欢迎态（见协议注释）
    if (state.project) send(ws, readyMessage(state.project));

    ws.on("message", (data: Buffer | string) => {
      let msg: WSClientMessage;
      try {
        msg = JSON.parse(String(data)) as WSClientMessage;
      } catch {
        send(ws, { type: "error", message: "ws 消息不是合法 JSON" });
        return;
      }
      if (msg === null || typeof msg !== "object" || typeof (msg as { type?: unknown }).type !== "string") {
        send(ws, { type: "error", message: "ws 消息缺 type" });
        return;
      }
      handle(msg);
    });
    ws.on("close", () => sockets.delete(ws));

    function handle(msg: WSClientMessage): void {
      switch (msg.type) {
        case "hello":
          break; // 有工程时 ready 已在连接时发过；无工程不发 ready（客户端走 project_list）
        case "project_list": {
          try {
            send(ws, { type: "project_list_result", projects: listProjects() });
          } catch (e) {
            sendProjectError(ws, e, "PROJECT_LIST_FAILED");
          }
          break;
        }
        case "project_create": {
          try {
            const next = createProject({
              name: msg.name,
              entry: msg.entry,
              source: msg.source as NewProjectSource,
            });
            switchProject(next);
          } catch (e) {
            sendProjectError(ws, e, "PROJECT_CREATE_FAILED");
          }
          break;
        }
        case "project_open": {
          try {
            const next = openProject(msg.dir);
            switchProject(next);
          } catch (e) {
            sendProjectError(ws, e, "PROJECT_LOAD_FAILED");
          }
          break;
        }
        case "check": {
          const p = state.project;
          if (!p) {
            send(ws, { type: "project_error", code: "PROJECT_NONE", message: "当前没有打开的工程" });
            break;
          }
          if (process.env.GOVIIO_DEBUG)
            console.error(`[ws] check drafts keys=${JSON.stringify(Object.keys(msg.drafts))}`);
          state.lastDrafts = { ...msg.drafts };
          try {
            send(ws, { type: "check_result", result: runCheck(p, msg.drafts) });
          } catch (e) {
            send(ws, { type: "error", message: `check 失败：${e instanceof Error ? e.message : String(e)}` });
          }
          break;
        }
        case "save": {
          const p = state.project;
          if (!p) {
            send(ws, { type: "project_error", code: "PROJECT_NONE", message: "当前没有打开的工程" });
            break;
          }
          const abs = resolveInProject(p, msg.path);
          if (!abs) {
            send(ws, { type: "error", message: `save 拒绝：${msg.path} 越出工程目录` });
            break;
          }
          writeFileSync(abs, msg.text, "utf8");
          send(ws, { type: "saved", path: msg.path });
          break;
        }
        case "prompt": {
          const p = state.project;
          if (!p) {
            send(ws, { type: "project_error", code: "PROJECT_NONE", message: "当前没有打开的工程" });
            break;
          }
          void (async () => {
            try {
              const s = await ensureSession();
              send(ws, { type: "chat_status", status: "running" });
              // 项目上下文一行随 prompt 入上下文（audit 留痕在 transcript 里，不另立机制）
              const context = `[govio-model · project ${p.manifest.name} · entry ${p.entry}] ${msg.text}`;
              if (s.isStreaming) await s.steer(context);
              else await s.prompt(context);
            } catch (e) {
              send(ws, { type: "chat_status", status: "error", message: e instanceof Error ? e.message : String(e) });
            }
          })();
          break;
        }
        case "abort": {
          // 不为了 abort 懒建会话（无工程/未用过 chat 时无会话可中止）
          const s = getSession();
          if (s) void s.abort().catch(() => undefined);
          break;
        }
        case "clear": {
          const p = state.project;
          if (!p) {
            sendProjectError(ws, new ProjectError("PROJECT_NONE", "当前没有打开的工程"), "PROJECT_NONE");
            break;
          }
          // 清空当前会话上下文：中止在跑会话 → 丢弃单例 → 归档旧会话文件 → 广播清屏
          const old = getSession();
          if (old?.isStreaming) void old.abort().catch(() => undefined);
          resetSession();
          unsubscribeSession?.();
          unsubscribeSession = null;
          subscribedFor = null;
          archiveProjectHistory(p);
          state.lastDrafts = {};
          broadcast({ type: "chat_cleared" });
          broadcast({ type: "chat_status", status: "idle" });
          break;
        }
        case "get_available_models": {
          void listAvailableModels()
            .then((models) => {
              const cm = currentModel();
              send(ws, { type: "available_models", models, ...(cm !== undefined ? { current: cm } : {}) });
            })
            .catch((e: unknown) => {
              send(ws, {
                type: "error",
                message: `读取可用模型失败：${e instanceof Error ? e.message : String(e)}`,
              });
            });
          break;
        }
        case "set_model": {
          const p = state.project;
          if (!p) {
            sendProjectError(ws, new ProjectError("PROJECT_NONE", "当前没有打开的工程"), "PROJECT_NONE");
            break;
          }
          const { provider, modelId } = msg;
          if (typeof provider !== "string" || typeof modelId !== "string" || provider === "" || modelId === "") {
            send(ws, { type: "error", message: "set_model 需要 provider 与 modelId" });
            break;
          }
          void (async () => {
            try {
              state.selectedModel = { provider, modelId };
              // 会话未创建时只记住选择（下次建会话应用），避免仅切换模型就加载 pi 运行时
              if (getSession()) await setSessionModel(provider, modelId);
              broadcast({ type: "model_set", provider, modelId });
            } catch (e) {
              send(ws, {
                type: "error",
                message: `切换模型失败：${e instanceof Error ? e.message : String(e)}`,
              });
            }
          })();
          break;
        }
        case "reverse_source": {
          const p = state.project;
          if (!p) {
            sendProjectError(ws, new ProjectError("PROJECT_NONE", "当前没有打开的工程"), "PROJECT_NONE");
            break;
          }
          const datasource = typeof msg.datasource === "string" ? msg.datasource.trim() : "";
          if (datasource === "") {
            send(ws, { type: "error", message: "reverse_source 需要 datasource" });
            break;
          }
          const dialectValues: readonly ReverseDialect[] = ["postgres", "mysql", "oracle", "snowflake"];
          const dialect = dialectValues.find((d) => d === msg.dialect);
          const schema = typeof msg.schema === "string" && msg.schema.trim() !== "" ? msg.schema.trim() : undefined;
          const tables = Array.isArray(msg.tables)
            ? msg.tables.filter((t): t is string => typeof t === "string" && t.trim() !== "").map((t) => t.trim())
            : [];
          try {
            const rel = relative(REPO_ROOT, p.dir).split("\\").join("/");
            const relDir = rel === "" || rel.startsWith("..") ? "" : rel + "/";
            const result = reverseSource({
              runner: opts.reverseRunner ? opts.reverseRunner() : runnerFromEnv(),
              datasource,
              ...(schema !== undefined ? { schema } : {}),
              tables,
              ...(dialect !== undefined ? { dialect } : {}),
              proposalPath: `${relDir}reverse-${datasource}.dbml`,
            });
            send(ws, {
              type: "reverse_result",
              result: {
                ok: result.ok,
                datasource: result.datasource,
                schema: result.schema,
                path: result.path,
                ...(result.ok ? { dsl: result.dsl } : {}),
                tables: result.tables.map((t) => t.name),
                evidence: result.evidence.map((e) => ({
                  kind: e.kind,
                  subject: e.subject,
                  confidence: e.confidence,
                })),
                proposals: result.proposals.map((x) => ({
                  id: x.id,
                  kind: x.kind,
                  subject: x.subject,
                  evidence: x.evidence,
                  confidence: x.confidence,
                })),
                rewrites: result.rewrites.map((w) => ({
                  table: w.table,
                  field: w.field,
                  before: w.before,
                  after: w.after,
                })),
                findings: result.findings,
              },
            });
          } catch (e) {
            send(ws, {
              type: "error",
              message: `逆向失败：${e instanceof Error ? e.message : String(e)}`,
            });
          }
          break;
        }
        case "export_report": {
          const p = state.project;
          if (!p) {
            sendProjectError(ws, new ProjectError("PROJECT_NONE", "当前没有打开的工程"), "PROJECT_NONE");
            break;
          }
          try {
            const report = checkProject({
              manifestPath: p.manifestPath,
              manifest: p.manifest,
              drafts: msg.drafts ?? {},
            });
            if (!report.ok || !report.manifest || !report.parsed?.json) {
              const codes = [...new Set(report.findings.slice(0, 5).map((f) => f.code))].join(", ");
              send(ws, { type: "error", message: `导出报告失败：工程存在解析/清单错误${codes ? `（${codes}）` : ""}` });
              break;
            }
            if (msg.kind === "scorecard") {
              send(ws, {
                type: "report_exported",
                kind: "scorecard",
                model: report.manifest.name,
                text: renderScorecardJson(report.scorecard),
              });
            } else {
              const gate = evaluateScoreGate({
                manifest: report.manifest,
                findings: report.findings,
                scorecard: report.scorecard,
              });
              const doc = renderDesignDoc({
                manifest: report.manifest,
                model: report.parsed.json,
                sources: report.dslSources,
                findings: report.findings,
                rules: report.rules,
                scorecard: report.scorecard,
                gate,
                checks: report.checks,
                typeRewrites: report.typeRewrites,
                namingPack: report.namingPack,
              });
              send(ws, { type: "report_exported", kind: "design-doc", model: report.manifest.name, text: doc });
            }
          } catch (e) {
            send(ws, {
              type: "error",
              message: `导出报告失败：${e instanceof Error ? e.message : String(e)}`,
            });
          }
          break;
        }
        default:
          send(ws, { type: "error", message: `未知消息类型：${(msg as { type: string }).type}` });
      }
    }
  });
}
