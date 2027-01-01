/** 协议消息 → store 的分发；浏览器连接、存储和下载由调用方注入，便于协议回归。 */
import type { WSClientMessage, WSServerMessage } from "../../shared/ws-protocol.ts";
import { useStore } from "./store.ts";

export interface ServerMessageHandlers {
  send(message: WSClientMessage): void;
  readStoredModel(): { provider: string; modelId: string } | null;
  storeModel(model: { provider: string; modelId: string }): void;
  downloadText(fileName: string, text: string, mime: string): void;
}

export function dispatchServerMessage(msg: WSServerMessage, handlers: ServerMessageHandlers): void {
  const store = useStore.getState();
  switch (msg.type) {
    case "ready":
      store.ingestReady(msg);
      handlers.send({ type: "check", drafts: {} });
      handlers.send({ type: "get_available_models" });
      break;
    case "project_list_result":
      store.setProjectList(msg.projects);
      break;
    case "project_error":
      store.failProject({ message: msg.message, code: msg.code });
      break;
    case "check_result":
      store.applyCheckResult(msg.result);
      break;
    case "saved":
      store.markSaved(msg.path);
      store.markManifestSaved(msg.path);
      break;
    case "file_deleted": {
      if (msg.projectDir !== undefined && store.projectDir !== "" && msg.projectDir !== store.projectDir) break;
      store.applyFileDeletion(msg.path, msg.updates);
      const drafts: Record<string, string> = {};
      for (const [path, buf] of Object.entries(useStore.getState().files)) {
        if (buf.text !== buf.savedText) drafts[path] = buf.text;
      }
      handlers.send({ type: "check", drafts });
      break;
    }
    case "file_delete_error":
      if (msg.projectDir !== undefined && store.projectDir !== "" && msg.projectDir !== store.projectDir) break;
      store.setFileError(msg.message);
      break;
    case "error":
      store.pushChat({ kind: "assistant", text: `error: ${msg.message}` });
      store.setAgentStatus("error", msg.message);
      if (store.reverseOpen) store.setReverseError(msg.message);
      break;
    case "agent_start":
      store.beginTurn();
      break;
    case "agent_end":
      store.endTurn(msg.aborted === true);
      break;
    case "message_start":
      store.beginAssistant();
      break;
    case "text_delta":
      store.appendAssistantDelta(msg.content);
      break;
    case "thinking_delta":
      store.appendThinkingDelta(msg.content);
      break;
    case "tool_start":
      store.pushChat({
        kind: "tool",
        name: msg.toolName,
        ...(msg.toolCallId !== undefined ? { toolCallId: msg.toolCallId } : {}),
        status: "running",
        ...(msg.args !== undefined ? { args: msg.args } : {}),
      });
      break;
    case "tool_end":
      store.finishTool(msg.toolName, msg.toolCallId, msg.success);
      break;
    case "proposal":
      store.addProposal(msg.proposal);
      break;
    case "chat_status":
      store.setAgentStatus(msg.status, msg.message);
      break;
    case "chat_cleared":
      store.clearChat();
      break;
    case "available_models": {
      store.setModelOptions(msg.models);
      if (msg.current) {
        store.setSelectedModel(msg.current);
        handlers.storeModel(msg.current);
      } else {
        const saved = handlers.readStoredModel();
        if (saved && msg.models.some((model) => model.provider === saved.provider && model.modelId === saved.modelId)) {
          handlers.send({ type: "set_model", provider: saved.provider, modelId: saved.modelId });
        }
      }
      break;
    }
    case "model_set":
      store.setSelectedModel({ provider: msg.provider, modelId: msg.modelId });
      handlers.storeModel({ provider: msg.provider, modelId: msg.modelId });
      break;
    case "report_exported": {
      const safe = msg.model.replace(/[^\w.-]+/g, "_") || "model";
      if (msg.kind === "scorecard") handlers.downloadText(`${safe}-scorecard.json`, msg.text, "application/json");
      else handlers.downloadText(`${safe}-design-doc.md`, msg.text, "text/markdown");
      break;
    }
    case "reverse_result":
      store.setReverseResult(msg.result);
      break;
    default:
      break;
  }
}
