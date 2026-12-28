/**
 * ws 连接生命周期 + 消息分发到 store + 脏文件 300ms debounce check。
 * App 挂载一次即可。
 *
 * 欢迎态判定：连接后服务端「有工程」会立即发 ready；无工程时**不发 ready**。
 * 所以连接建立后等一小段时间，仍未进入 studio 就切欢迎态并主动拉 project_list
 * （不另立 welcome 消息，见 shared/ws-protocol.ts）。
 */
import { useEffect } from "react";
import type { WSServerMessage } from "../../../shared/ws-protocol.ts";
import { dirtyPaths, useStore } from "../store.ts";
import { connect, onMessage, onStatus, send } from "../ws.ts";
import type { FileBuffer } from "../types.ts";

/** 连接后等待服务端 ready 的宽限窗口（有工程时 ready 在握手后立刻到达） */
const READY_PROBE_MS = 250;
/** 本地记住的模型选择（服务端未指定时恢复） */
const MODEL_STORAGE_KEY = "govio-model.selectedModel";

export function readStoredModel(): { provider: string; modelId: string } | null {
  try {
    const raw = localStorage.getItem(MODEL_STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { provider?: unknown; modelId?: unknown };
    if (typeof v.provider === "string" && typeof v.modelId === "string") return { provider: v.provider, modelId: v.modelId };
  } catch {
    // localStorage 不可用/数据损坏 → 当作未记忆
  }
  return null;
}

export function storeModel(model: { provider: string; modelId: string }): void {
  try {
    localStorage.setItem(MODEL_STORAGE_KEY, JSON.stringify(model));
  } catch {
    // 忽略存储失败
  }
}

/** 触发浏览器下载单个文本文件 */
function downloadText(fileName: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function dirtyDrafts(files: Record<string, FileBuffer>): Record<string, string> {
  const drafts: Record<string, string> = {};
  for (const p of dirtyPaths(files)) {
    const buf = files[p];
    if (buf) drafts[p] = buf.text;
  }
  return drafts;
}

function dispatch(msg: WSServerMessage): void {
  const store = useStore.getState();
  switch (msg.type) {
    case "ready":
      store.ingestReady(msg);
      // 初始渲染：无脏文件也要拿到 model/anchors —— 发空 overrides 的 check（纯磁盘态）
      send({ type: "check", drafts: {} });
      send({ type: "get_available_models" });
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
      // 删除可能让 dirty 集变空，仍必须重算 model/anchors，不能走 debounce 的空集短路。
      send({ type: "check", drafts: dirtyDrafts(useStore.getState().files) });
      break;
    }
    case "file_delete_error":
      if (msg.projectDir !== undefined && store.projectDir !== "" && msg.projectDir !== store.projectDir) break;
      store.setFileError(msg.message);
      break;
    case "error":
      store.pushChat({ kind: "assistant", text: `error: ${msg.message}` });
      store.setAgentStatus("error", msg.message);
      // 若逆向弹窗正打开，把服务端错误写进弹窗并解除「逆向中…」卡死态
      if (store.reverseOpen) store.setReverseError(msg.message);
      break;
    case "agent_start":
      // 记本轮起点：运行中的过程项逐条展示，agent_end 时折叠
      store.beginTurn();
      break;
    case "agent_end":
      // 一轮结束（含中止）：折叠本轮 thinking/tool；中止时轮末多一行「已终止」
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
        storeModel(msg.current);
      } else {
        // 服务端尚无选择：恢复本地记忆（需在可选列表内）
        const saved = readStoredModel();
        if (saved && msg.models.some((m) => m.provider === saved.provider && m.modelId === saved.modelId)) {
          send({ type: "set_model", provider: saved.provider, modelId: saved.modelId });
        }
      }
      break;
    }
    case "model_set":
      store.setSelectedModel({ provider: msg.provider, modelId: msg.modelId });
      storeModel({ provider: msg.provider, modelId: msg.modelId });
      break;
    case "report_exported": {
      const safe = msg.model.replace(/[^\w.-]+/g, "_") || "model";
      if (msg.kind === "scorecard") downloadText(`${safe}-scorecard.json`, msg.text, "application/json");
      else downloadText(`${safe}-design-doc.md`, msg.text, "text/markdown");
      break;
    }
    case "reverse_result":
      store.setReverseResult(msg.result);
      break;
    // 其余消息类型（message_end）本期不渲染：容忍未知
    default:
      break;
  }
}

export function useWs(): void {
  // 连接 + 消息分发
  useEffect(() => {
    let probeTimer: number | undefined;
    const offMessage = onMessage(dispatch);
    const offStatus = onStatus((connected) => {
      window.clearTimeout(probeTimer);
      if (!connected) {
        useStore.getState().setConnected(false);
        return;
      }
      useStore.getState().setConnected(true);
      probeTimer = window.setTimeout(() => {
        const state = useStore.getState();
        if (state.phase === "studio") return;
        state.enterWelcome();
        send({ type: "project_list" });
      }, READY_PROBE_MS);
    });
    connect();
    return () => {
      offMessage();
      offStatus();
      window.clearTimeout(probeTimer);
    };
  }, []);

  // 脏文件变化 → 300ms debounce → check（只带脏文件文本）；欢迎态不自动 check
  useEffect(() => {
    let timer: number | undefined;
    const unsub = useStore.subscribe((state, prev) => {
      if (state.files === prev.files) return;
      window.clearTimeout(timer);
      if (state.phase !== "studio") return;
      const drafts = dirtyDrafts(state.files);
      if (Object.keys(drafts).length === 0) return;
      timer = window.setTimeout(() => {
        if (useStore.getState().phase !== "studio") return;
        send({ type: "check", drafts });
      }, 300);
    });
    return () => {
      window.clearTimeout(timer);
      unsub();
    };
  }, []);
}
