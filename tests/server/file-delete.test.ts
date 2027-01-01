import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deleteProjectDbml, removeDeletedUseFromDrafts } from "../../server/file-delete.ts";
import type { Project } from "../../server/project.ts";

function fixture(entry = "main.dbml"): { root: string; project: Project } {
  const root = mkdtempSync(join(tmpdir(), "govio-file-delete-"));
  const dir = join(root, "model");
  mkdirSync(dir);
  const files: Record<string, string> = {
    "main.dbml": "use * from './child.dbml'\n// use * from './child.dbml'\nTable keep {\n  id bigint\n}\n",
    "child.dbml": "Table child {\n  id bigint\n}\n",
    "keep.dbml": "Table other {\n  id bigint\n}\n",
    [entry]: entry === "main.dbml" ? "use * from './child.dbml'\n// use * from './child.dbml'\nTable keep {\n  id bigint\n}\n" : "use * from './child.dbml'\nTable entry {\n  id bigint\n}\n",
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, "utf8");
  const project: Project = {
    dir,
    manifestPath: join(dir, "model.yaml"),
    entry,
    manifest: {
      name: "p",
      version: "1",
      paradigm: "3nf",
      lifecycle_state: "draft",
      governance: {},
      inputs: { entry, materials: [], tds_source: null },
      checks: { mode: "default" },
      gate: { mode: "strict", block_on: ["error"], scorecard_thresholds: null },
      raw: {},
    },
    manifestFindings: [],
  };
  return { root, project };
}

test("立即删除磁盘 DBML 并移除其他文件的实际 use，注释保留", () => {
  const f = fixture();
  try {
    const result = deleteProjectDbml(f.project, "child.dbml");
    assert.equal(existsSync(join(f.project.dir, "child.dbml")), false);
    const main = readFileSync(join(f.project.dir, "main.dbml"), "utf8");
    assert.doesNotMatch(main, /^use \* from '\.\/child\.dbml'$/m);
    assert.match(main, /^\/\/ use \* from '\.\/child\.dbml'$/m);
    assert.match(main, /Table keep/);
    assert.equal(result.updates.length, 1);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("main.dbml 与实际工程入口不可删除，拒绝后文件仍在", () => {
  const f = fixture("entry.dbml");
  try {
    assert.throws(() => deleteProjectDbml(f.project, "main.dbml"), /不可删除/);
    assert.throws(() => deleteProjectDbml(f.project, "entry.dbml"), /不可删除/);
    assert.equal(existsSync(join(f.project.dir, "main.dbml")), true);
    assert.equal(existsSync(join(f.project.dir, "entry.dbml")), true);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("删除扫描跳过 node_modules 和 .git，不修改其中的 DBML 文件", () => {
  const f = fixture();
  try {
    const ignoredText = "use * from '../../child.dbml'\n\nTable ignored_record {\n  id bigint [pk]\n}\n";
    const nodeModulesDir = join(f.project.dir, "node_modules", "pkg");
    const gitDir = join(f.project.dir, ".git", "objects");
    mkdirSync(nodeModulesDir, { recursive: true });
    mkdirSync(gitDir, { recursive: true });
    const ignoredFiles = [join(nodeModulesDir, "ignored.dbml"), join(gitDir, "ignored.dbml")];
    for (const file of ignoredFiles) writeFileSync(file, ignoredText);

    const result = deleteProjectDbml(f.project, "child.dbml");
    assert.deepEqual(result.updates.map((update) => update.abs), [join(f.project.dir, "main.dbml")]);
    for (const file of ignoredFiles) assert.equal(readFileSync(file, "utf8"), ignoredText);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("删除请求清理草稿中的目标文件和 use，其他编辑保留", () => {
  const f = fixture();
  try {
    const drafts = {
      "main.dbml": "use * from './child.dbml'\nTable keep {\n  id bigint\n  edited varchar(10)\n}\n",
      "child.dbml": "Table child {\n  draft bigint\n}\n",
    };
    const out = removeDeletedUseFromDrafts(drafts, join(f.project.dir, "child.dbml"), (path) => join(f.project.dir, path));
    assert.equal(out["child.dbml"], undefined);
    assert.doesNotMatch(out["main.dbml"]!, /use \* from/);
    assert.match(out["main.dbml"]!, /edited varchar\(10\)/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
