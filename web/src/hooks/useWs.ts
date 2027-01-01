/**
 * ws 连接生命周期 + 消息分发到 store + 脏文件 300ms debounce check。
 * App 挂载一次即可。
 *
 * 欢迎态判定：连接后服务端「有工程」会立即发 ready；无工程时**不发 ready**。
 * 所以连接建立后等一小段时间，仍未进入 studio 就切欢迎态并主动拉 project_list
 * （不另立 welcome 消息，见 shared/ws-protocol.ts）。
 */
import { useEffect } from "react";
import { dispatchServerMessage } from "../ws-dispatch.ts";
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

export function useWs(): void {
  // 连接 + 消息分发
  useEffect(() => {
    let probeTimer: number | undefined;
    const handlers = { send, readStoredModel, storeModel, downloadText };
    const offMessage = onMessage((msg) => dispatchServerMessage(msg, handlers));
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
