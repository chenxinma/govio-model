import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProject } from "../../server/project.ts";
import { loadProjectHistory, projectSessionDir, archiveProjectHistory } from "../../server/agent.ts";

test("按项目隔离 session 目录并回放历史", () => {
  const root = mkdtempSync(join(tmpdir(), "govio-session-"));
  const projDir = join(root, "demo");
  mkdirSync(projDir, { recursive: true });
  writeFileSync(
    join(projDir, "model.yaml"),
    ['name: demo', 'version: "1.0.0"', "paradigm: 3nf", "inputs:", "  entry: main.dbml", ""].join("\n"),
    "utf8"
  );
  writeFileSync(join(projDir, "main.dbml"), "", "utf8");

  const project = loadProject(projDir);
  const sessDir = projectSessionDir(project);
  mkdirSync(sessDir, { recursive: true });
  try {
    const lines = [
      { type: "session", version: 3, id: "s1", timestamp: "2026-12-24T00:00:00.000Z", cwd: "x" },
      { type: "message", id: "1", parentId: null, timestamp: "t", message: { role: "system", content: "" } },
      {
        type: "message", id: "2", parentId: "1", timestamp: "t",
        message: {
          role: "user",
          content: [{ type: "text", text: "[govio-model · project demo · entry main.dbml] 建一张客户表" }],
        },
      },
      {
        type: "message", id: "3", parentId: "2", timestamp: "t",
        message: {
          role: "assistant",
          content: [{ type: "thinking", thinking: "不该出现" }, { type: "text", text: "好的" }],
        },
      },
      {
        type: "message", id: "4", parentId: "3", timestamp: "t",
        message: { role: "toolResult", toolName: "govio_upsert_table", content: [{ type: "text", text: "ok" }] },
      },
      {
        type: "message", id: "5", parentId: "4", timestamp: "t",
        message: { role: "toolResult", toolName: "read", isError: true, content: [{ type: "text", text: "err" }] },
      },
    ];
    writeFileSync(join(sessDir, "a.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n", "utf8");

    assert.deepEqual(loadProjectHistory(project), [
      { kind: "user", text: "建一张客户表" },
      { kind: "assistant", text: "好的" },
      { kind: "tool", name: "govio_upsert_table", status: "success" },
      { kind: "tool", name: "read", status: "failure" },
    ]);

    // /clear：归档历史后回放为空，归档文件仍在 archive/ 留痕
    archiveProjectHistory(project);
    assert.deepEqual(loadProjectHistory(project), []);
    assert.ok(existsSync(join(sessDir, "archive", "a.jsonl")));
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(sessDir, { recursive: true, force: true });
  }
});

test("无 session 目录时历史为空", () => {
  const root = mkdtempSync(join(tmpdir(), "govio-session-empty-"));
  const projDir = join(root, "empty");
  mkdirSync(projDir, { recursive: true });
  writeFileSync(
    join(projDir, "model.yaml"),
    ['name: empty', 'version: "1.0.0"', "paradigm: 3nf", "inputs:", "  entry: main.dbml", ""].join("\n"),
    "utf8"
  );
  writeFileSync(join(projDir, "main.dbml"), "", "utf8");
  const project = loadProject(projDir);
  const sessDir = projectSessionDir(project);
  try {
    assert.deepEqual(loadProjectHistory(project), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(sessDir, { recursive: true, force: true });
  }
});
