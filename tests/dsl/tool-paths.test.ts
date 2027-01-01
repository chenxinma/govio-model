import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { loadProject } from "../../server/project.ts";
import { canonicalFileKey } from "../../server/tools.ts";

test("canonicalFileKey：绝对/反斜杠/相对路径都归一到工程相对键", () => {
  const project = loadProject("models/sample");
  assert.equal(canonicalFileKey(project, resolve("models/sample/crm.dbml"), []), "crm.dbml");
  assert.equal(canonicalFileKey(project, "models\\sample\\crm.dbml", []), "crm.dbml");
});

test("canonicalFileKey：绝对入口不改变 dev 形态的工程相对键", () => {
  const base = loadProject("models/sample");
  const absEntry = resolve("models/sample/main.dbml").split("\\").join("/");
  const project = {
    ...base,
    entry: absEntry,
    manifest: { ...base.manifest, inputs: { ...base.manifest.inputs, entry: absEntry } },
  };
  assert.equal(canonicalFileKey(project, "models/sample/crm.dbml", []), "crm.dbml");
  assert.equal(canonicalFileKey(project, project.entry, []), "main.dbml");
  assert.equal(canonicalFileKey(project, resolve("models/sample/crm.dbml"), [absEntry]), "crm.dbml");
});
