/**
 * 目标方言（model.yaml 的 `targets`）：入口 → 要校验哪些数据库。
 *
 * 口径（用户定的）：声明了就只校验声明的；**未声明 → 全部支持方言**。
 * 夹具是单文件工程、没有清单，一律按未声明处理 —— 与加这个字段之前的行为一致。
 */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIALECTS } from "../../src/ddl/dialects.ts";
import { resolveTargets } from "../../scripts/lib/entries.ts";

const root = mkdtempSync(join(tmpdir(), "govio-targets-"));
after(() => rmSync(root, { recursive: true, force: true }));

const DBML = ["Table customer {", "  id bigint [pk]", "}", ""].join("\n");

/** 建一个工程：<root>/models/<slug>/{model.yaml,main.dbml} */
function project(slug: string, manifest: string | null): string {
  const dir = join(root, "models", slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.dbml"), DBML, "utf8");
  if (manifest !== null) writeFileSync(join(dir, "model.yaml"), manifest, "utf8");
  return join(dir, "main.dbml");
}

const manifestWith = (targets: string): string =>
  [
    "name: t",
    'version: "1.0.0"',
    "paradigm: 3nf",
    "lifecycle_state: draft",
    ...(targets === "" ? [] : [targets]),
    "inputs:",
    "  entry: main.dbml",
    "  materials: []",
    "  tds_source: null",
    "checks: default",
    "gate:",
    "  mode: strict",
    "  block_on: [error]",
    "  scorecard_thresholds: null",
    "",
  ].join("\n");

test("未声明 targets → 全部支持方言（与加字段之前行为一致）", () => {
  const entry = project("unset", manifestWith(""));
  const r = resolveTargets(entry, true);
  assert.equal(r.declared, false);
  assert.deepEqual(r.dialects, [...DIALECTS]);
  assert.equal(r.manifestError, undefined);
  assert.ok(r.manifestPath?.endsWith("model.yaml"));
});

test("声明 targets: [duckdb] → 只校验 duckdb", () => {
  const entry = project("only-duckdb", manifestWith("targets: [duckdb]"));
  const r = resolveTargets(entry, true);
  assert.equal(r.declared, true);
  assert.deepEqual(r.dialects, ["duckdb"]);
});

test("可多选，且按 DIALECTS 固定顺序去重", () => {
  const entry = project("multi", manifestWith("targets: [trino, postgres, trino]"));
  const r = resolveTargets(entry, true);
  assert.equal(r.declared, true);
  assert.deepEqual(r.dialects, ["postgres", "trino"], "顺序按 DIALECTS，重复项只算一次");
});

test("夹具（单文件工程，无清单）→ 未声明 = 全部支持方言", () => {
  const r = resolveTargets("tests/fixtures/N3/N3-008/good.dbml", false);
  assert.equal(r.declared, false);
  assert.deepEqual(r.dialects, [...DIALECTS]);
  assert.equal(r.manifestPath, undefined);
});

test("工程目录没有 model.yaml → 未声明 = 全部支持方言", () => {
  const entry = project("no-manifest", null);
  const r = resolveTargets(entry, true);
  assert.equal(r.declared, false);
  assert.deepEqual(r.dialects, [...DIALECTS]);
});

test("targets 写错（未知方言）→ 清单报 error，退回全部方言但必须带 manifestError", () => {
  const entry = project("bad-dialect", manifestWith("targets: [postgre]"));
  const r = resolveTargets(entry, true);
  assert.equal(r.manifestError !== undefined, true, "必须给出原因，不能静默退回");
  assert.match(r.manifestError!, /CFG-045/);
  assert.match(r.manifestError!, /postgre/);
  assert.deepEqual(r.dialects, [...DIALECTS], "退回全部方言，避免「写错方言名」伪装成校验失败");
});

test("targets 形状非法（不是数组）→ 同样报 CFG-044", () => {
  const entry = project("bad-shape", manifestWith("targets: duckdb"));
  const r = resolveTargets(entry, true);
  assert.match(r.manifestError!, /CFG-044/);
});
