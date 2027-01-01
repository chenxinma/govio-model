import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { dispatchServerMessage, type ServerMessageHandlers } from "../../web/src/ws-dispatch.ts";
import { useStore } from "../../web/src/store.ts";

const handlers: ServerMessageHandlers = {
  send: () => undefined,
  readStoredModel: () => null,
  storeModel: () => undefined,
  downloadText: () => undefined,
};

beforeEach(() => {
  useStore.setState({
    entry: "main.dbml",
    projectDir: "models/demo",
    reverseOpen: true,
    reverseResult: null,
    reverseError: null,
    agentStatus: "idle",
    agentStatusMessage: undefined,
    chat: [],
  });
});

test("逆向失败 reverse_result(ok:false) 被现有客户端直接接收，并归一路径", () => {
  dispatchServerMessage({
    type: "reverse_result",
    result: {
      ok: false,
      datasource: "broken",
      schema: "public",
      path: "models/demo/reverse-broken.dbml",
      tables: [],
      evidence: [],
      proposals: [],
      rewrites: [],
      findings: [{
        code: "CFG-070", severity: "error", path: "models/demo/reverse-broken.dbml", line: 1, column: 1,
        message: "逆向失败：fixture", source: "rule",
      }],
    },
  }, handlers);
  const state = useStore.getState();
  assert.equal(state.reverseResult?.ok, false);
  assert.equal(state.reverseResult?.path, "reverse-broken.dbml");
  assert.equal(state.reverseResult?.findings[0]?.path, "reverse-broken.dbml");
  assert.equal(state.reverseResult?.findings[0]?.message, "逆向失败：fixture");
  assert.equal(state.reverseError, null, "结构化失败不应再走聊天 error 分支");
});

test("旧服务端 error 消息仍写入逆向弹窗，保留兼容处理", () => {
  dispatchServerMessage({ type: "error", message: "旧服务端逆向失败" }, handlers);
  const state = useStore.getState();
  assert.equal(state.reverseError, "旧服务端逆向失败");
  assert.equal(state.agentStatus, "error");
  assert.ok(state.chat.some((item) => item.kind === "assistant" && item.text.includes("旧服务端逆向失败")));
});
