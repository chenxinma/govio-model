import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { after } from "node:test";
import type { Project } from "../../server/project.ts";

const home = mkdtempSync(join(tmpdir(), "govio-project-path-"));
process.env.GOVIO_HOME = home;
const { runCheck } = await import("../../server/check-bridge.ts");
const { checkProject } = await import("../../src/semantics/engine.ts");
const {
  createProject, loadProject, normalizeProjectDrafts, projectEntryKey,
  projectFindingPath, projectSources, ProjectError, resolveInProject,
} = await import("../../server/project.ts");
const { projectFiles } = await import("../../server/model-targets.ts");

after(() => rmSync(home, { recursive: true, force: true }));

const MAIN = "use * from './domain.dbml'\n\nTable main_record {\n  id bigint [pk, definition: \"主键\"]\n}\n";
const DOMAIN = "Table customer {\n  id bigint [pk, definition: \"主键\"]\n  code varchar(20)\n}\n";

function fixture(name: string): { project: Project; absoluteProject: Project; entryAbs: string; domainAbs: string } {
  const project = createProject({ name, entry: "main.dbml", source: { kind: "blank" } });
  writeFileSync(join(project.dir, "main.dbml"), MAIN);
  writeFileSync(join(project.dir, "domain.dbml"), DOMAIN);
  const entryAbs = resolve(project.dir, "main.dbml").split("\\").join("/");
  const domainAbs = resolve(project.dir, "domain.dbml").split("\\").join("/");
  return {
    project: {
      ...project,
      entry: "main.dbml",
      manifest: { ...project.manifest, inputs: { ...project.manifest.inputs, entry: "main.dbml" } },
    },
    entryAbs,
    domainAbs,
    absoluteProject: {
      ...project,
      entry: entryAbs,
      manifest: { ...project.manifest, inputs: { ...project.manifest.inputs, entry: entryAbs } },
    },
  };
}

test("数据根相对与绝对入口都产出相同的工程相对源、findings 和 anchors", () => {
  const f = fixture("Path Canonical Keys");
  for (const project of [f.project, f.absoluteProject]) {
    assert.equal(projectEntryKey(project), "main.dbml");
    assert.deepEqual(projectSources(project).map((s) => s.path), ["domain.dbml", "main.dbml"]);
    const result = runCheck(project, {});
    assert.equal(result.ok, true);
    const keys = new Set(projectFiles(project, {}).map((file) => file.file));
    assert.deepEqual([...keys].sort(), ["domain.dbml", "main.dbml"]);
    const dbmlFindings = result.findings.filter((finding) => finding.path.endsWith(".dbml"));
    assert.ok(dbmlFindings.some((finding) => finding.path === "domain.dbml"), "依赖文件的规则 finding 必须保留");
    for (const finding of dbmlFindings) assert.ok(keys.has(finding.path), finding.path);
    assert.equal(result.anchors.tables["main_record"]?.path, "main.dbml");
    assert.equal(result.anchors.tables["customer"]?.path, "domain.dbml");
    assert.equal(result.anchors.fields["customer.code"]?.path, "domain.dbml");
    assert.equal(result.anchors.ranges["customer"]?.path, "domain.dbml");
  }
});

test("checkProject 的显式 projectDir 支持工程相对入口，不依赖启动 cwd", () => {
  const f = fixture("Path Explicit Root");
  const result = checkProject({
    manifestPath: f.project.manifestPath,
    manifest: { ...f.project.manifest, inputs: { ...f.project.manifest.inputs, entry: "main.dbml" } },
    projectDir: f.project.dir,
    available: ["dsl", "config"],
  });
  assert.equal(result.ok, true, JSON.stringify(result.findings));
  assert.deepEqual(result.dslSources.map((s) => s.path), ["domain.dbml", "main.dbml"]);
  assert.equal(result.parsed?.entry, "main.dbml");
});

test("绝对入口从磁盘加载后，Studio 校验仍能定位子文件", () => {
  const f = fixture("Path Absolute Disk Entry");
  const manifestText = [
    `name: ${f.project.manifest.name}`,
    'version: "1.0.0"',
    "paradigm: 3nf",
    "lifecycle_state: draft",
    "inputs:",
    `  entry: ${f.entryAbs}`,
    "  materials: []",
    "  tds_source: null",
    "checks: default",
    "gate:",
    "  mode: strict",
    "  block_on: [error]",
    "  scorecard_thresholds: null",
    "",
  ].join("\n");
  writeFileSync(f.project.manifestPath, manifestText);
  const project = loadProject(f.project.dir);
  assert.equal(project.entry, f.entryAbs);
  assert.equal(projectEntryKey(project), "main.dbml");
  const result = runCheck(project, {});
  assert.equal(result.ok, true);
  assert.ok(result.findings.some((finding) => finding.path === "domain.dbml"));
  assert.equal(result.anchors.tables["customer"]?.path, "domain.dbml");
});

test("绝对/相对草稿别名归一；内容冲突明确拒绝，不静默覆盖", () => {
  const f = fixture("Path Draft Aliases");
  const draftMain = `${MAIN}\nTable draft_record {\n  id bigint [pk, definition: "主键"]\n}\n`;
  const drafts = { [f.domainAbs]: DOMAIN, "domain.dbml": DOMAIN, [f.entryAbs]: draftMain };
  assert.deepEqual(normalizeProjectDrafts(f.absoluteProject, drafts), {
    "domain.dbml": DOMAIN,
    "main.dbml": draftMain,
  });
  assert.throws(
    () => normalizeProjectDrafts(f.absoluteProject, { "domain.dbml": DOMAIN, [f.domainAbs]: `${DOMAIN}// conflicting\n` }),
    (error: unknown) => error instanceof ProjectError && error.code === "PROJECT_PATH_CONFLICT"
  );
  const result = runCheck(f.absoluteProject, drafts);
  assert.equal(result.ok, true);
  assert.ok(result.model?.schemas?.some((schema) => schema.tables?.some((table) => table.name === "draft_record")));
});

test("保存、删除和提案共用工程相对键，越界守卫仍生效", () => {
  const f = fixture("Path File Identity");
  const files = projectFiles(f.absoluteProject, { [f.domainAbs]: DOMAIN });
  assert.deepEqual(files.map((file) => file.file), ["domain.dbml", "main.dbml"]);
  const keys = new Set(files.map((file) => file.file));
  assert.equal(projectFindingPath(f.absoluteProject, f.domainAbs, keys), "domain.dbml");
  assert.equal(projectFindingPath(f.absoluteProject, f.project.manifestPath, keys), "model.yaml");
  assert.equal(projectFindingPath(f.project, "config/naming.default.yaml", keys), "config/naming.default.yaml");
  const outside = resolve(home, "outside.dbml");
  assert.equal(resolveInProject(f.project, outside), null);
  assert.throws(
    () => normalizeProjectDrafts(f.project, { [outside]: "Table t {\n  id int\n}\n" }),
    (error: unknown) => error instanceof ProjectError && error.code === "PROJECT_OUT_OF_SCOPE"
  );
});
