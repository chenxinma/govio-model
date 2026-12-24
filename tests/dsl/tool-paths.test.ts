import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { loadProject } from "../../server/project.ts";
import { canonicalFileKey } from "../../server/tools.ts";

test("canonicalFileKey：绝对/反斜杠/相对路径都归一到闭包 key（prod 形态）", () => {
  const project = loadProject("models/sample");
  const keys = Object.keys({});
  assert.equal(canonicalFileKey(project, resolve("models/sample/crm.dbml"), keys), "models/sample/crm.dbml");
  assert.equal(canonicalFileKey(project, "models\\sample\\crm.dbml", keys), "models/sample/crm.dbml");
});

test("canonicalFileKey：dev 形态（cwd=web/，闭包 key 为绝对路径）", () => {
  const base = loadProject("models/sample");
  const absEntry = resolve("models/sample/main.dbml").split("\\").join("/");
  const project = {
    ...base,
    entry: absEntry,
    manifest: { ...base.manifest, inputs: { ...base.manifest.inputs, entry: absEntry } },
  };
  const expectedKey = resolve("models/sample/crm.dbml").split("\\").join("/");
  // agent 按工具描述传仓库相对路径 → 必须映射到闭包的绝对 key
  assert.equal(canonicalFileKey(project, "models/sample/crm.dbml", []), expectedKey);
  // 缺省 file=project.entry（Windows 反斜杠）→ 同样映射
  assert.equal(canonicalFileKey(project, project.entry, []), absEntry);
});
