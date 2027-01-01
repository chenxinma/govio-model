import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import type { WSCheckResult, WSProposal } from "../../shared/ws-protocol.ts";
import { useStore } from "../../web/src/store.ts";

const BASE = "Table customer {\n  id bigint [pk]\n}\n";
const MAIN = "use * from './domain.dbml'\n";

beforeEach(() => {
  useStore.setState({
    phase: "studio",
    project: "demo",
    projectDir: "models/demo",
    entry: "main.dbml",
    files: {
      "main.dbml": { text: MAIN, savedText: MAIN },
      "domain.dbml": { text: BASE, savedText: BASE },
    },
    activePath: "domain.dbml",
    manifest: null,
    manifestJustSaved: false,
    findings: [],
    anchors: null,
    applyChain: {},
    proposals: [],
    handledProposals: {},
    deletedPaths: [],
    fileError: null,
    locate: null,
  });
});

test("ready 接收边界把旧绝对入口、文件和清单都归一为工程相对键", () => {
  useStore.setState({ activePath: null, entry: "/work/models/demo/main.dbml" });
  useStore.getState().ingestReady({
    type: "ready",
    project: "demo",
    projectDir: "models/demo",
    entry: "/work/models/demo/main.dbml",
    files: [
      { path: "/work/models/demo/main.dbml", text: MAIN },
      { path: "/work/models/demo/domain.dbml", text: BASE },
    ],
    manifest: { path: "/work/models/demo/model.yaml", text: "name: demo\n" },
    manifestFindings: [{
      code: "CFG-060", severity: "error", path: "/work/models/demo/model.yaml", line: 1, column: 1, message: "fixture", source: "rule",
    }],
  });
  const state = useStore.getState();
  assert.equal(state.entry, "main.dbml");
  assert.equal(state.activePath, "main.dbml");
  assert.deepEqual(Object.keys(state.files).sort(), ["domain.dbml", "main.dbml"]);
  assert.equal(state.manifest?.path, "model.yaml");
  assert.equal(state.findings[0]?.path, "model.yaml");
});

test("重连迁移旧绝对草稿、提案和应用链，同时保留未保存内容", () => {
  useStore.setState({
    entry: "/work/models/demo/main.dbml",
    activePath: "/work/models/demo/domain.dbml",
    files: {
      "/work/models/demo/main.dbml": { text: MAIN, savedText: MAIN },
      "/work/models/demo/domain.dbml": { text: `${BASE}// dirty\n`, savedText: "old disk\n" },
    },
    applyChain: { "/work/models/demo/domain.dbml": [BASE] },
    proposals: [{
      id: "p1", tool: "govio_upsert_table", path: "/work/models/demo/domain.dbml", baseHash: "h", newText: BASE, block: "", findings: [], summary: "old",
    }],
  });
  useStore.getState().ingestReady({
    type: "ready", project: "demo", projectDir: "models/demo", entry: "main.dbml",
    files: [{ path: "main.dbml", text: MAIN }, { path: "domain.dbml", text: BASE }],
    manifestFindings: [],
  });
  const state = useStore.getState();
  assert.equal(state.activePath, "domain.dbml");
  assert.equal(state.files["domain.dbml"]?.text, `${BASE}// dirty\n`);
  assert.equal(state.files["domain.dbml"]?.savedText, BASE);
  assert.deepEqual(state.applyChain["domain.dbml"], [BASE]);
  assert.equal(state.proposals[0]?.path, "domain.dbml");
  assert.equal(state.fileError, null);
});

test("旧路径别名草稿冲突明确提示，并优先保留当前激活内容", () => {
  useStore.setState({
    activePath: "/work/models/demo/domain.dbml",
    entry: "/work/models/demo/main.dbml",
    files: {
      "domain.dbml": { text: "旧别名\n", savedText: BASE },
      "/work/models/demo/domain.dbml": { text: "激活内容\n", savedText: BASE },
    },
  });
  useStore.getState().ingestReady({
    type: "ready", project: "demo", projectDir: "models/demo", entry: "main.dbml",
    files: [{ path: "main.dbml", text: MAIN }, { path: "domain.dbml", text: BASE }], manifestFindings: [],
  });
  assert.match(useStore.getState().fileError ?? "", /冲突/);
  assert.equal(useStore.getState().files["domain.dbml"]?.text, "激活内容\n");
});

test("check 和定位接收绝对路径时统一到 files 的键", () => {
  useStore.setState({ entry: "/work/models/demo/main.dbml" });
  const result: WSCheckResult = {
    ok: true,
    findings: [{ code: "GL-002", severity: "warn", path: "/work/models/demo/domain.dbml", line: 2, column: 1, message: "fixture", source: "rule" }],
    states: {},
    anchors: {
      tables: { customer: { path: "/work/models/demo/domain.dbml", line: 1, column: 1 } },
      fields: { "customer.id": { path: "/work/models/demo/domain.dbml", line: 2, column: 3 } },
      refs: [{ path: "/work/models/demo/domain.dbml", line: 3, column: 1 }],
      ranges: { customer: { path: "/work/models/demo/domain.dbml", startLine: 1, endLine: 3 } },
    },
    summary: { error: 0, warn: 1, info: 0, unknown: 0 },
  };
  useStore.getState().applyCheckResult(result);
  useStore.getState().requestLocate({ path: "/work/models/demo/domain.dbml", line: 2, column: 3 });
  const state = useStore.getState();
  assert.equal(state.findings[0]?.path, "domain.dbml");
  assert.equal(state.anchors?.tables["customer"]?.path, "domain.dbml");
  assert.equal(state.anchors?.fields["customer.id"]?.path, "domain.dbml");
  assert.equal(state.anchors?.refs[0]?.path, "domain.dbml");
  assert.equal(state.anchors?.ranges["customer"]?.path, "domain.dbml");
  assert.equal(state.activePath, "domain.dbml");
  assert.equal(state.locate?.path, "domain.dbml");
});

test("Apply 和删除的旧绝对路径入参仍落到同一个工程相对文件", () => {
  useStore.setState({ entry: "/work/models/demo/main.dbml" });
  const proposal: WSProposal = {
    id: "p1", tool: "govio_upsert_table", path: "/work/models/demo/domain.dbml", baseHash: "h", baseText: BASE,
    newText: `${BASE}// applied\n`, block: "", findings: [], summary: "apply",
  };
  assert.equal(useStore.getState().applyProposal(proposal), null);
  assert.match(useStore.getState().files["domain.dbml"]!.text, /applied/);
  assert.ok(useStore.getState().applyChain["domain.dbml"]);
  useStore.getState().applyFileDeletion("/work/models/demo/domain.dbml", [{ path: "/work/models/demo/main.dbml", text: "Table main_record {\n  id bigint [pk]\n}\n" }]);
  assert.equal(useStore.getState().files["domain.dbml"], undefined);
  assert.equal(useStore.getState().activePath, "main.dbml");
  assert.ok(useStore.getState().files["main.dbml"]);
});
