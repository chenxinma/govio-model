import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import type { ChatItem } from "../../web/src/chat-fold.ts";
import { useStore } from "../../web/src/store.ts";

const CHAT: ChatItem[] = [
  { kind: "user", text: "执行任务" },
  { kind: "thinking", text: "先检查文件" },
  { kind: "tool", name: "read", status: "success" },
  { kind: "assistant", text: "已读取" },
];

beforeEach(() => {
  useStore.setState({ chat: CHAT.map((item) => ({ ...item })), turnStart: 1, agentStatus: "running", agentStatusMessage: undefined });
});

test("连续两次 agent_end(aborted) 不改变已完成的折叠结果", () => {
  useStore.getState().endTurn(true);
  const once = useStore.getState().chat;
  assert.equal(useStore.getState().turnStart, null);
  useStore.getState().endTurn(true);
  assert.deepEqual(useStore.getState().chat, once);
  assert.equal(useStore.getState().chat.filter((item) => item.kind === "notice" && item.text === "已终止").length, 1);
  assert.equal(useStore.getState().agentStatus, "idle");
});
