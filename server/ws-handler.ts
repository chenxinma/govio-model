/**
 * `/ws` 通道（协议契约见 shared/ws-protocol.ts）。
 *
 * draft 模型的服务端半边：
 *   · `check` 只带脏文件文本 → collectSources(entry, drafts) 覆盖磁盘 → 画布渲染 buffer；
 *   · `save` 是**唯一写盘路径**（resolveInProject 守卫防穿越）；
 *   · Agent 事件（流式文本 / tool 行 / proposal）广播给所有连接；
 *   · 未知/非法客户端消息回 error、连接不断（契约的容忍规则）。
 */
import type { IncomingMessage, Server } from "node:http";
import { writeFileSync } from "node:fs";
import { WebSocketServer, WebSocket } from "ws";
import type { AgentSession, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { projectSources, resolveInProject } from "./project.ts";
import type { Project } from "./project.ts";
import { runCheck } from "./check-bridge.ts";
import { buildGovioTools } from "./tools.ts";
import { getOrCreateSession } from "./agent.ts";
import type { WSClientMessage, WSServerMessage } from "../shared/ws-protocol.ts";

export interface SetupWebSocketOptions {
  /**
   * 非 /ws 的 upgrade 请求是否 destroy。
   * 生产单端口：没有别的 ws 服务，销毁合理；
   * **dev 形态 vite 的 HMR websocket 共用同一个 httpServer（pathname `/`）**，
   * 销毁它 = HMR 断连 → vite client 重连后整页刷新 → 死循环（实测踩过）。
   */
  destroyForeignUpgrades?: boolean;
}

export function setupWebSocket(server: Server, project: Project, opts: SetupWebSocketOptions = {}): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  const sockets = new Set<WebSocket>();
  /** 最近一次 check 带来的 drafts：工具提案以它为基底（客户端 debounce 300ms 同步） */
  let lastDrafts: Record<string, string> = {};
  let subscribed = false;

  const send = (ws: WebSocket, msg: WSServerMessage): void => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  const broadcast = (msg: WSServerMessage): void => {
    for (const ws of sockets) send(ws, msg);
  };

  const tools: ToolDefinition[] = buildGovioTools({
    project,
    getDrafts: () => lastDrafts,
    runCheck: (drafts) => runCheck(project, drafts),
    pushProposal: (proposal) => broadcast({ type: "proposal", proposal }),
  });

  /** 会话事件 → 广播；只订阅一次（会话单例） */
  async function ensureSession(): Promise<AgentSession> {
    const s = await getOrCreateSession(tools);
    if (!subscribed) {
      subscribed = true;
      s.subscribe((event) => {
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
    send(ws, {
      type: "ready",
      project: project.manifest.name,
      entry: project.entry,
      files: projectSources(project).map((s) => ({ path: s.path, text: s.text })),
      manifestFindings: project.manifestFindings,
    });

    ws.on("message", (data: Buffer | string) => {
      let msg: WSClientMessage;
      try {
        msg = JSON.parse(String(data)) as WSClientMessage;
      } catch {
        send(ws, { type: "error", message: "ws 消息不是合法 JSON" });
        return;
      }
      if (typeof (msg as { type?: unknown }).type !== "string") {
        send(ws, { type: "error", message: "ws 消息缺 type" });
        return;
      }
      handle(msg);
    });
    ws.on("close", () => sockets.delete(ws));

    function handle(msg: WSClientMessage): void {
      switch (msg.type) {
        case "hello":
          break; // ready 已在连接时发过
        case "check": {
          if (process.env.GOVIIO_DEBUG)
            console.error(`[ws] check drafts keys=${JSON.stringify(Object.keys(msg.drafts))}`);
          lastDrafts = { ...msg.drafts };
          try {
            send(ws, { type: "check_result", result: runCheck(project, msg.drafts) });
          } catch (e) {
            send(ws, { type: "error", message: `check 失败：${e instanceof Error ? e.message : String(e)}` });
          }
          break;
        }
        case "save": {
          const abs = resolveInProject(project, msg.path);
          if (!abs) {
            send(ws, { type: "error", message: `save 拒绝：${msg.path} 越出工程目录` });
            break;
          }
          writeFileSync(abs, msg.text, "utf8");
          send(ws, { type: "saved", path: msg.path });
          break;
        }
        case "prompt": {
          void (async () => {
            try {
              const s = await ensureSession();
              send(ws, { type: "chat_status", status: "running" });
              // 项目上下文一行随 prompt 入上下文（audit 留痕在 transcript 里，不另立机制）
              const context = `[govio-model · project ${project.manifest.name} · entry ${project.entry}] ${msg.text}`;
              if (s.isStreaming) await s.steer(context);
              else await s.prompt(context);
            } catch (e) {
              send(ws, { type: "chat_status", status: "error", message: e instanceof Error ? e.message : String(e) });
            }
          })();
          break;
        }
        case "abort":
          void getOrCreateSession(tools).then((s) => s.abort()).catch(() => undefined);
          break;
        default:
          send(ws, { type: "error", message: `未知消息类型：${(msg as { type: string }).type}` });
      }
    }
  });
}