/**
 * 一轮对话的过程折叠（chat-fold.ts）与历史回放折叠。
 * 用户口径：保留所有正文只剥过程；历史重连也要折叠；中止轮末尾显示「已终止」、折叠规则不变。
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { WSChatHistoryItem, WSProposal } from "../../shared/ws-protocol.ts";
import { endTurn, foldHistory, foldTurn, type ChatItem } from "../../web/src/chat-fold.ts";

const PROPOSAL: WSProposal = {
  id: "p1",
  tool: "govio_upsert_table",
  path: "models/sample/main.dbml",
  baseHash: "h",
  newText: "",
  block: "",
  findings: [],
  summary: "",
};

const user = (text: string): ChatItem => ({ kind: "user", text });
const say = (text: string): ChatItem => ({ kind: "assistant", text });
const think = (text: string): ChatItem => ({ kind: "thinking", text });
const tool = (name: string, args?: unknown): ChatItem => ({ kind: "tool", name, status: "success", ...(args !== undefined ? { args } : {}) });

test("foldTurn：一轮的 thinking/tool 收成一条 process，插在本轮首个过程项位置", () => {
  const turn = [think("先看看文件"), say("我先读一下"), tool("read", { path: "a.dbml" }), say("读完了")];
  const out = foldTurn(turn);
  assert.deepEqual(out.map((i) => i.kind), ["process", "assistant", "assistant"], "过程组在最前，正文全留");
  const proc = out[0]!;
  assert.ok(proc.kind === "process");
  assert.deepEqual(proc.thinking, ["先看看文件"]);
  assert.equal(proc.tools.length, 1);
  assert.equal(proc.tools[0]!.name, "read");
  assert.deepEqual(proc.tools[0]!.args, { path: "a.dbml" }, "入参带进折叠组（可展开查看）");
});

test("foldTurn：正文全保留，只剥过程（用户口径：不是「只留最后一段正文」）", () => {
  const out = foldTurn([say("第一段"), tool("read"), say("第二段"), tool("read"), say("第三段")]);
  assert.deepEqual(
    out.filter((i) => i.kind === "assistant").map((i) => (i as { text: string }).text),
    ["第一段", "第二段", "第三段"]
  );
  assert.equal(out.filter((i) => i.kind === "process").length, 1, "一轮只有一条 process");
});

test("foldTurn：proposal 卡片永不折叠（带 Apply 按钮）", () => {
  const proposal: ChatItem = { kind: "proposal", proposal: PROPOSAL };
  const out = foldTurn([say("改好了"), tool("govio_upsert_table"), proposal]);
  assert.ok(out.some((i) => i.kind === "proposal"), "提案卡片原位保留");
});

test("foldTurn：没有过程项时不凭空造 process", () => {
  const out = foldTurn([say("直接回答")]);
  assert.deepEqual(out.map((i) => i.kind), ["assistant"]);
});

test("endTurn：只折本轮，之前轮次不动", () => {
  const chat = [user("第一轮"), say("答一"), user("第二轮"), think("想想"), tool("read"), say("答二")];
  const out = endTurn(chat, 3, false);
  assert.deepEqual(out.map((i) => i.kind), ["user", "assistant", "user", "process", "assistant"]);
});

test("endTurn(aborted=true)：折叠规则不变，只在末尾多一行「已终止」", () => {
  const chat = [user("跑一下"), think("想想"), tool("read"), say("跑了一半")];
  const out = endTurn(chat, 1, true);
  assert.deepEqual(out.map((i) => i.kind), ["user", "process", "assistant", "notice"]);
  assert.deepEqual(out[out.length - 1], { kind: "notice", text: "已终止" });
  const normal = endTurn(chat, 1, false);
  assert.deepEqual(
    out.slice(0, -1).map((i) => i.kind),
    normal.map((i) => i.kind),
    "中止轮与正常轮折叠形态一致"
  );
});

test("endTurn(aborted=true)：同一轮重复 agent_end 幂等，不重复「已终止」", () => {
  const chat = [user("停止"), think("想想"), tool("read"), say("停止前的内容")];
  const once = endTurn(chat, 1, true);
  const twice = endTurn(once, 1, true);
  assert.deepEqual(twice, once);
  assert.equal(twice.filter((item) => item.kind === "notice" && item.text === "已终止").length, 1);
});

test("foldHistory：以 user 消息为轮边界，逐轮折叠（重连后与运行态一致）", () => {
  const history: WSChatHistoryItem[] = [
    { kind: "user", text: "建张表" },
    { kind: "thinking", text: "先读文件" },
    { kind: "tool", name: "read", status: "success", args: { path: "main.dbml" } },
    { kind: "assistant", text: "建好了" },
    { kind: "user", text: "再改改" },
    { kind: "tool", name: "govio_upsert_table", status: "failure" },
    { kind: "assistant", text: "改不了" },
  ];
  const out = foldHistory(history);
  assert.deepEqual(out.map((i) => i.kind), ["user", "process", "assistant", "user", "process", "assistant"]);
  const first = out[1]!;
  assert.ok(first.kind === "process");
  assert.deepEqual(first.thinking, ["先读文件"]);
  assert.equal(first.tools[0]!.name, "read");
  assert.deepEqual(first.tools[0]!.args, { path: "main.dbml" }, "历史里的工具入参也带回来");
});

test("foldHistory：空历史 / 只有用户消息 → 不凭空造过程组", () => {
  assert.deepEqual(foldHistory([]), []);
  assert.deepEqual(foldHistory([{ kind: "user", text: "在吗" }]).map((i) => i.kind), ["user"]);
});
