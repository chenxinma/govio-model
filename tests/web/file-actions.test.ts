import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { isProtectedDbmlFile, removeUseToFile, resolveDbmlPath } from "../../web/src/path.ts";
import { mergeReadyFiles } from "../../web/src/store-merge.ts";
import { useStore } from "../../web/src/store.ts";

const MAIN = "main.dbml";
const CHILD = "child.dbml";
const ENTRY = "models/demo/main.dbml";

beforeEach(() => {
  useStore.setState({
    project: "demo",
    projectDir: "models/demo",
    entry: MAIN,
    files: {
      [MAIN]: { text: "use * from './child.dbml'\n", savedText: "use * from './child.dbml'\n" },
      [CHILD]: { text: "Table child {\n  id bigint\n}\n", savedText: "Table child {\n  id bigint\n}\n" },
    },
    activePath: CHILD,
    applyChain: { [CHILD]: ["旧链"] },
    handledProposals: {},
    proposals: [{
      id: "p1",
      tool: "govio_upsert_table",
      path: CHILD,
      baseHash: "x",
      baseText: "",
      newText: "",
      block: "",
      findings: [],
      summary: "old",
    }],
    locate: { path: CHILD, line: 1, column: 1, seq: 1 },
    cursor: { path: CHILD, line: 1 },
    deletedPaths: [],
    fileError: null,
  });
});

test("main.dbml 与实际工程入口在 UI 层禁用删除", () => {
  assert.equal(isProtectedDbmlFile("models/x/main.dbml", "models/x/main.dbml"), true);
  assert.equal(isProtectedDbmlFile("models/demo/custom.dbml", "models/demo/custom.dbml"), true);
  assert.equal(isProtectedDbmlFile("models/x/child.dbml", ENTRY), false);
});

test("use 路径解析与移除只命中目标文件", () => {
  assert.equal(resolveDbmlPath("models/x/main.dbml", "./child"), "models/x/child.dbml");
  const text = removeUseToFile("use * from './child.dbml'\nTable a {\n  id bigint\n}\n", "main.dbml", "child.dbml");
  assert.doesNotMatch(text, /use \* from/);
  assert.match(text, /Table a/);
});

test("确认删除后清理目标 buffer/链/定位，激活文件回退入口", () => {
  useStore.getState().applyFileDeletion(CHILD, [{ path: MAIN, text: "Table keep {\n  id bigint\n}\n" }]);
  const s = useStore.getState();
  assert.equal(s.files[CHILD], undefined);
  assert.equal(s.activePath, MAIN);
  assert.equal(s.applyChain[CHILD], undefined);
  assert.equal(s.locate, null);
  assert.equal(s.cursor, null);
  assert.equal(s.handledProposals["p1"], "discarded");
  assert.deepEqual(s.deletedPaths, [CHILD]);
  assert.doesNotMatch(s.files[MAIN]!.text, /use \* from/);
});

test("删除文件时其他文件的未保存编辑保留，savedText 更新为磁盘新文本", () => {
  useStore.setState({
    files: {
      [MAIN]: {
        text: "use * from './child.dbml'\nTable keep {\n  id bigint\n  edited int\n}\n",
        savedText: "旧磁盘\n",
      },
      [CHILD]: { text: "旧 child\n", savedText: "旧 child\n" },
    },
  });
  useStore.getState().applyFileDeletion(CHILD, [{ path: MAIN, text: "Table keep {\n  id bigint\n}\n" }]);
  const main = useStore.getState().files[MAIN]!;
  assert.match(main.text, /edited int/);
  assert.doesNotMatch(main.text, /use \* from/);
  assert.equal(main.savedText, "Table keep {\n  id bigint\n}\n");
  assert.notEqual(main.text, main.savedText);
});

test("同工程重连不复活已删除的 dirty 文件", () => {
  const merged = mergeReadyFiles({
    project: "demo",
    projectDir: "models/demo",
    files: { [CHILD]: { text: "未保存草稿", savedText: "旧磁盘" } },
    manifest: null,
    proposals: [],
    handledProposals: {},
    deletedPaths: [CHILD],
  }, {
    type: "ready",
    project: "demo",
    projectDir: "models/demo",
    entry: MAIN,
    files: [],
    manifestFindings: [],
    deletedPaths: [CHILD],
  });
  assert.deepEqual(merged.files, {});
  assert.deepEqual(merged.deletedPaths, [CHILD]);
});

test("服务端清除删除记录后，同路径的新文件可重新进入 ready", () => {
  const merged = mergeReadyFiles({
    project: "demo",
    projectDir: "models/demo",
    files: {},
    manifest: null,
    proposals: [],
    handledProposals: {},
    deletedPaths: [CHILD],
  }, {
    type: "ready",
    project: "demo",
    projectDir: "models/demo",
    entry: MAIN,
    files: [{ path: CHILD, text: "Table child {\n  id bigint\n}\n" }],
    manifestFindings: [],
    deletedPaths: [],
  });
  assert.ok(merged.files[CHILD]);
  assert.deepEqual(merged.deletedPaths, []);
});
