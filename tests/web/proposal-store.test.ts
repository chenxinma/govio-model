/**
 * store 里的提案应用接线：applyProposal（单条）/ applyProposals（批量）。
 * 判定本身在 proposal-apply.ts（另有单测），这里只钉「接线没漏」：
 * 批量要一次提交 files + handledProposals + applyChain，且不能只应用第一条。
 */
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import type { WSProposal } from "../../shared/ws-protocol.ts";
import { useStore } from "../../web/src/store.ts";

const PATH = "models/sample/main.dbml";
const BASE = ["Table customer {", "  id bigint [pk]", "}", ""].join("\n");

function proposal(id: string, tableName: string, field: string): WSProposal {
  return {
    id,
    tool: "govio_upsert_table",
    op: "update",
    path: PATH,
    baseHash: "unused",
    baseText: BASE,
    newText: "整篇结果（不应被直接使用）\n",
    change: {
      kind: "upsert_table",
      table: {
        name: tableName,
        fields: [
          { name: "id", type: "bigint", pk: true },
          { name: field, type: "varchar(20)" },
        ],
      },
    },
    block: "",
    findings: [],
    summary: tableName,
  };
}

const P1 = proposal("p1", "customer", "email");
const P2 = proposal("p2", "orders", "code");
const P3 = proposal("p3", "product", "sku");

beforeEach(() => {
  useStore.setState({
    files: { [PATH]: { text: BASE, savedText: BASE } },
    proposals: [P1, P2, P3],
    handledProposals: {},
    applyChain: {},
    activePath: PATH,
    locate: null,
  });
});

test("applyProposal 单条：写 buffer、标 applied、记链", () => {
  assert.equal(useStore.getState().applyProposal(P1), null);
  const s = useStore.getState();
  assert.match(s.files[PATH]!.text, /email/);
  assert.equal(s.handledProposals["p1"], "applied");
  assert.equal(s.applyChain[PATH]!.length, 2, "链 = 起点 + 本次结果");
  assert.equal(s.files[PATH]!.savedText, BASE, "Apply 只写 draft，savedText 不动（仍脏）");
});

test("applyProposal 单条：同基底第二条不再被判过期（用户实测的回归）", () => {
  useStore.getState().applyProposal(P1);
  assert.equal(useStore.getState().applyProposal(P2), null);
  const text = useStore.getState().files[PATH]!.text;
  assert.match(text, /email/);
  assert.match(text, /Table orders \{/);
});

test("applyProposals 批量：三条一次全中，且只定位一次", () => {
  const items = useStore.getState().applyProposals(["p1", "p2", "p3"]);
  assert.deepEqual(items.map((i) => i.status), ["applied", "applied", "applied"]);
  const s = useStore.getState();
  assert.match(s.files[PATH]!.text, /email/);
  assert.match(s.files[PATH]!.text, /code/);
  assert.match(s.files[PATH]!.text, /sku/);
  assert.deepEqual(
    [s.handledProposals["p1"], s.handledProposals["p2"], s.handledProposals["p3"]],
    ["applied", "applied", "applied"]
  );
  assert.equal(s.applyChain[PATH]!.length, 4);
  assert.equal(s.locate?.seq, 1, "批量只发一次定位请求（逐条约会连续跳三次编辑器）");
});

test("applyProposals：已过期的条目不阻断其余，也不标 applied", () => {
  // 用户手改 buffer → 三条提案的基底都不在链上、也不等于当前文本 → 全部 stale
  useStore.setState({ files: { [PATH]: { text: `${BASE}// 手改\n`, savedText: BASE } } });
  const items = useStore.getState().applyProposals(["p1", "p2"]);
  assert.deepEqual(items.map((i) => i.status), ["stale", "stale"]);
  assert.deepEqual(useStore.getState().handledProposals, {});
  assert.match(useStore.getState().files[PATH]!.text, /手改/, "手改内容不得被覆盖");
});

test("applyProposals：已处理过的提案被跳过，不重复应用", () => {
  useStore.getState().applyProposal(P1);
  const items = useStore.getState().applyProposals(["p1", "p2"]);
  assert.deepEqual(items.map((i) => i.id), ["p2"], "p1 已 applied，不进批次");
  assert.equal(useStore.getState().applyChain[PATH]!.length, 3);
});

test("discardProposal 后不进批次", () => {
  useStore.getState().discardProposal("p2");
  const items = useStore.getState().applyProposals(["p1", "p2", "p3"]);
  assert.deepEqual(items.map((i) => i.id), ["p1", "p3"]);
});
