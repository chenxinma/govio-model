/**
 * mergeReadyFiles：ws 重连后 ready 与当前 buffer 的合并规则。
 * 覆盖：同工程保留脏 draft（DBML + model.yaml）、非脏采用磁盘、不同工程丢弃旧 buffer、
 * proposals 保留；工程身份以 projectDir 优先（name 仅旧服务端回退）。
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { WSProposal } from "../../shared/ws-protocol.ts";
import { mergeReadyFiles, type ReadyMergePrev } from "../../web/src/store-merge.ts";

/** ready 消息构造器：只填本测试关心的字段，其余按契约给空值 */
function ready(
  project: string,
  files: Record<string, string>,
  opts: { projectDir?: string; manifest?: { path: string; text: string } } = {}
) {
  return {
    type: "ready" as const,
    project,
    ...(opts.projectDir !== undefined ? { projectDir: opts.projectDir } : {}),
    entry: "main.dbml",
    files: Object.keys(files).map((path) => ({ path, text: files[path]! })),
    manifestFindings: [],
    ...(opts.manifest !== undefined ? { manifest: opts.manifest } : {}),
  };
}

/** prev 构造器：新字段有默认值，用例只写关心的部分 */
function prevOf(partial: Partial<ReadyMergePrev>): ReadyMergePrev {
  return {
    project: "demo",
    projectDir: "models/demo",
    files: {},
    manifest: null,
    proposals: [],
    handledProposals: {},
    ...partial,
  };
}

/** 提案构造器（required 字段齐备，内容与合并规则无关） */
function proposal(id: string, path: string, baseText: string): WSProposal {
  return {
    id,
    tool: "add_table",
    path,
    baseHash: "sha256:test",
    baseText,
    newText: `${baseText}Table x {}\n`,
    block: "Table x {}",
    findings: [],
    summary: "新增表 x",
  };
}

test("mergeReady：同工程保留 dirty buffer，savedText 取磁盘新文本", () => {
  const prev = prevOf({ files: { "main.dbml": { text: "编辑中\n", savedText: "旧磁盘\n" } } });
  const merged = mergeReadyFiles(prev, ready("demo", { "main.dbml": "新磁盘\n" }, { projectDir: "models/demo" }));
  assert.deepEqual(merged.files["main.dbml"], { text: "编辑中\n", savedText: "新磁盘\n" });
  // 脏标记按新磁盘算：buffer 与新磁盘不同 → 仍然脏
  assert.notEqual(merged.files["main.dbml"]!.text, merged.files["main.dbml"]!.savedText);
  // 纯函数：不改写入参
  assert.equal(prev.files["main.dbml"]!.savedText, "旧磁盘\n");
});

test("mergeReady：同工程非 dirty 用磁盘文本覆盖 buffer", () => {
  const prev = prevOf({ files: { "main.dbml": { text: "旧磁盘\n", savedText: "旧磁盘\n" } } });
  const merged = mergeReadyFiles(prev, ready("demo", { "main.dbml": "新磁盘\n" }, { projectDir: "models/demo" }));
  assert.deepEqual(merged.files["main.dbml"], { text: "新磁盘\n", savedText: "新磁盘\n" });
});

test("mergeReady：同工程保留磁盘上没有的脏文件（新建未保存）", () => {
  const prev = prevOf({
    files: {
      "main.dbml": { text: "磁盘\n", savedText: "磁盘\n" },
      "new.dbml": { text: "草稿\n", savedText: "" },
    },
  });
  const merged = mergeReadyFiles(prev, ready("demo", { "main.dbml": "磁盘\n" }, { projectDir: "models/demo" }));
  assert.deepEqual(merged.files["new.dbml"], { text: "草稿\n", savedText: "" });
  assert.deepEqual(Object.keys(merged.files).sort(), ["main.dbml", "new.dbml"]);
});

test("mergeReady：不同工程不保留 dirty buffer，全量用磁盘", () => {
  const prev = prevOf({
    project: "old",
    projectDir: "models/old",
    files: {
      "main.dbml": { text: "旧工程编辑中\n", savedText: "旧工程磁盘\n" },
      "new.dbml": { text: "旧工程草稿\n", savedText: "" },
    },
  });
  const merged = mergeReadyFiles(prev, ready("next", { "other.dbml": "新工程磁盘\n" }, { projectDir: "models/next" }));
  assert.deepEqual(merged.files, { "other.dbml": { text: "新工程磁盘\n", savedText: "新工程磁盘\n" } });
});

test("mergeReady：同名不同目录（projectDir 不同）不串 draft", () => {
  const prev = prevOf({
    project: "same-name",
    projectDir: "models/a",
    files: { "main.dbml": { text: "A 的草稿\n", savedText: "磁盘\n" } },
  });
  const merged = mergeReadyFiles(prev, ready("same-name", { "main.dbml": "磁盘\n" }, { projectDir: "models/b" }));
  assert.deepEqual(merged.files["main.dbml"], { text: "磁盘\n", savedText: "磁盘\n" });
});

test("mergeReady：改 name 但 projectDir 不变 → 仍是同一工程，draft 保留", () => {
  const prev = prevOf({
    project: "old-name",
    projectDir: "models/demo",
    files: { "main.dbml": { text: "编辑中\n", savedText: "磁盘\n" } },
  });
  const merged = mergeReadyFiles(prev, ready("new-name", { "main.dbml": "磁盘\n" }, { projectDir: "models/demo" }));
  assert.deepEqual(merged.files["main.dbml"], { text: "编辑中\n", savedText: "磁盘\n" });
});

test("mergeReady：旧服务端缺 projectDir 时回退比 name", () => {
  const prev = prevOf({ project: "demo", projectDir: "", files: { "main.dbml": { text: "编辑中\n", savedText: "磁盘\n" } } });
  const merged = mergeReadyFiles(prev, ready("demo", { "main.dbml": "磁盘\n" }));
  assert.deepEqual(merged.files["main.dbml"], { text: "编辑中\n", savedText: "磁盘\n" });
});

test("mergeReady：同工程保留脏 model.yaml（savedText 换成磁盘文本）", () => {
  const prev = prevOf({
    files: { "main.dbml": { text: "磁盘\n", savedText: "磁盘\n" } },
    manifest: { path: "models/demo/model.yaml", text: "改过的清单\n", savedText: "旧清单\n" },
  });
  const merged = mergeReadyFiles(prev, ready("demo", { "main.dbml": "磁盘\n" }, {
    projectDir: "models/demo",
    manifest: { path: "models/demo/model.yaml", text: "磁盘清单\n" },
  }));
  assert.deepEqual(merged.manifest, {
    path: "models/demo/model.yaml",
    text: "改过的清单\n",
    savedText: "磁盘清单\n",
  });
});

test("mergeReady：同工程非脏 model.yaml 用磁盘文本", () => {
  const prev = prevOf({
    manifest: { path: "models/demo/model.yaml", text: "旧清单\n", savedText: "旧清单\n" },
  });
  const merged = mergeReadyFiles(prev, ready("demo", {}, {
    projectDir: "models/demo",
    manifest: { path: "models/demo/model.yaml", text: "磁盘清单\n" },
  }));
  assert.deepEqual(merged.manifest, {
    path: "models/demo/model.yaml",
    text: "磁盘清单\n",
    savedText: "磁盘清单\n",
  });
});

test("mergeReady：不同工程 model.yaml 一律用磁盘、不保留旧草稿", () => {
  const prev = prevOf({
    project: "old",
    projectDir: "models/old",
    manifest: { path: "models/old/model.yaml", text: "旧工程草稿\n", savedText: "旧工程磁盘\n" },
  });
  const merged = mergeReadyFiles(prev, ready("next", {}, {
    projectDir: "models/next",
    manifest: { path: "models/next/model.yaml", text: "新工程磁盘\n" },
  }));
  assert.deepEqual(merged.manifest, {
    path: "models/next/model.yaml",
    text: "新工程磁盘\n",
    savedText: "新工程磁盘\n",
  });
});

test("mergeReady：同工程保留 proposals 与 handledProposals", () => {
  const p1 = proposal("p1", "main.dbml", "旧磁盘\n");
  const prev = prevOf({
    files: { "main.dbml": { text: "旧磁盘\n", savedText: "旧磁盘\n" } },
    proposals: [p1],
    handledProposals: { p0: "applied" },
  });
  const merged = mergeReadyFiles(prev, ready("demo", { "main.dbml": "旧磁盘\n" }, { projectDir: "models/demo" }));
  assert.deepEqual(merged.proposals, [p1]);
  assert.deepEqual(merged.handledProposals, { p0: "applied" });
});

test("mergeReady：不同工程清空 proposals 与 handledProposals", () => {
  const prev = prevOf({
    project: "old",
    projectDir: "models/old",
    proposals: [proposal("p1", "main.dbml", "")],
    handledProposals: { p0: "discarded" },
  });
  const merged = mergeReadyFiles(prev, ready("next", {}, { projectDir: "models/next" }));
  assert.deepEqual(merged.proposals, []);
  assert.deepEqual(merged.handledProposals, {});
});
