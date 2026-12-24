import assert from "node:assert/strict";
import test from "node:test";
import { diffLines } from "../../web/src/diff.ts";

test("diff：新增行", () => {
  const rows = diffLines("a\nc\n", "a\nb\nc\n");
  assert.deepEqual(rows, [
    { kind: "ctx", text: "a" },
    { kind: "add", text: "b" },
    { kind: "ctx", text: "c" },
  ]);
});

test("diff：删除行", () => {
  const rows = diffLines("a\nb\nc\n", "a\nc\n");
  assert.deepEqual(rows, [
    { kind: "ctx", text: "a" },
    { kind: "del", text: "b" },
    { kind: "ctx", text: "c" },
  ]);
});

test("diff：修改行与远距离 gap", () => {
  const before = ["1", "2", "3", "4", "5", "6", "7", "8", "9"].join("\n");
  const after = ["1x", "2", "3", "4", "5", "6", "7", "8", "9x"].join("\n");
  const rows = diffLines(before, after, 1);
  assert.deepEqual(rows, [
    { kind: "del", text: "1" },
    { kind: "add", text: "1x" },
    { kind: "ctx", text: "2" },
    { kind: "gap", text: "…" },
    { kind: "ctx", text: "8" },
    { kind: "del", text: "9" },
    { kind: "add", text: "9x" },
  ]);
});

test("diff：相同文本无输出", () => {
  assert.deepEqual(diffLines("a\n", "a\n"), []);
});
