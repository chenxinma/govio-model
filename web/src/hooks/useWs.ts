/**
 * ws 连接生命周期 + 消息分发到 store + 脏文件 300ms debounce check。
 * App 挂载一次即可。
 */
import { useEffect } from "react";
import type { WSServerMessage } from "../../../shared/ws-protocol.ts";
import { dirtyPaths, useStore } from "../store.ts";
import { connect, onMessage, onStatus, send } from "../ws.ts";

function dispatch(msg: WSServerMessage): void {
  const store = useStore.getState();
  switch (msg.type) {
    case "ready":
      store.ingestReady(msg);
      // 初始渲染：无脏文件也要拿到 model/anchors —— 发空 overrides 的 check（纯磁盘态）
      send({ type: "check", drafts: {} });
      break;
    case "check_result":
      store.applyCheckResult(msg.result);
      break;
    case "saved":
      store.markSaved(msg.path);
      break;
    case "error":
      store.pushChat({ kind: "assistant", text: `error: ${msg.message}` });
      store.setAgentStatus("error", msg.message);
      break;
    case "agent_start":
      store.setAgentStatus("running");
      break;
    case "agent_end":
      store.setAgentStatus("idle");
      break;
    case "message_start":
      store.beginAssistant();
      break;
    case "text_delta":
      store.appendAssistantDelta(msg.content);
      break;
    case "tool_start":
      store.pushChat({ kind: "tool", name: msg.toolName });
      break;
    case "proposal":
      store.addProposal(msg.proposal);
      break;
    case "chat_status":
      store.setAgentStatus(msg.status, msg.message);
      break;
    // 其余消息类型（thinking_delta / tool_end / message_end）本期不渲染：容忍未知
    default:
      break;
  }
}

export function useWs(): void {
  // 连接 + 消息分发
  useEffect(() => {
    const offMessage = onMessage(dispatch);
    const offStatus = onStatus((connected) => useStore.getState().setConnected(connected));
    connect();
    return () => {
      offMessage();
      offStatus();
    };
  }, []);

  // 脏文件变化 → 300ms debounce → check（只带脏文件文本）
  useEffect(() => {
    let timer: number | undefined;
    const unsub = useStore.subscribe((state, prev) => {
      if (state.files === prev.files) return;
      window.clearTimeout(timer);
      const drafts: Record<string, string> = {};
      for (const p of dirtyPaths(state.files)) {
        const buf = state.files[p];
        if (buf) drafts[p] = buf.text;
      }
      if (Object.keys(drafts).length === 0) return;
      timer = window.setTimeout(() => send({ type: "check", drafts }), 300);
    });
    return () => {
      window.clearTimeout(timer);
      unsub();
    };
  }, []);
}