import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { collectSources, createSourcePathContext, parseModel, sourcePathFromToken, toRelativePath } from "../../src/dsl/parse.ts";
import type { DslSource } from "../../src/dsl/types.ts";
import { normalizeTypes } from "../../src/dsl/normalize-types.ts";
import { buildPositions } from "../../src/dsl/positions.ts";

function projectSources(entry: string): DslSource[] {
  const dir = entry.slice(0, entry.lastIndexOf("/"));
  return [
    {
      path: entry,
      text: "use * from './domain.dbml'\n\nTable main_record {\n  id bigint [pk]\n}\n",
    },
    {
      path: `${dir}/domain.dbml`,
      text: "Table customer {\n  id INT [pk]\n  name VARCHAR(20)\n}\n",
    },
  ];
}

test("root=/ 必须由入口上下文区分 POSIX 绝对路径与相对挂载", () => {
  const filepath = { root: "/", segments: ["home", "work", "domain.dbml"] };
  assert.equal(
    sourcePathFromToken(filepath, "<unknown>", createSourcePathContext("/home/work/main.dbml")),
    "/home/work/domain.dbml"
  );
  assert.equal(
    sourcePathFromToken(filepath, "<unknown>", createSourcePathContext("home/work/main.dbml")),
    "home/work/domain.dbml"
  );
  assert.equal(toRelativePath(filepath, "/home/work/main.dbml"), "/home/work/domain.dbml");
});

test("Windows 盘符和反斜杠归一后仍保留绝对路径身份", () => {
  const context = createSourcePathContext("D:\\work\\main.dbml");
  assert.equal(context.entryPath, "D:/work/main.dbml");
  assert.equal(
    sourcePathFromToken({ root: "D:\\", segments: ["work", "domain.dbml"] }, "<unknown>", context),
    "D:/work/domain.dbml"
  );
});

for (const entry of ["/home/work/main.dbml", "models/demo/main.dbml"]) {
  test(`${entry.startsWith("/") ? "绝对" : "相对"}入口的位置与类型改写路径都命中源文件键`, () => {
    const sources = projectSources(entry);
    const parsed = parseModel(sources, entry);
    assert.equal(parsed.ok, true, JSON.stringify(parsed.findings));
    const positions = buildPositions(parsed.database, parsed.entry);
    for (const table of ["main_record", "customer"]) {
      const path = positions.table(table)?.path;
      assert.ok(parsed.sources.includes(path ?? ""), `${table} 的路径 ${path} 不在源文件列表中`);
    }
    const rewrites = normalizeTypes(parsed.database, parsed.json, { fallbackPath: parsed.entry }).rewrites;
    assert.ok(rewrites.length >= 2);
    for (const rewrite of rewrites) assert.ok(parsed.sources.includes(rewrite.path));
  });
}

test("解析入口和源文件混用绝对/相对键时明确报错，不猜路径", () => {
  const parsed = parseModel([{ path: "main.dbml", text: "Table t {\n  id int [pk]\n}\n" }], "/home/work/main.dbml");
  assert.equal(parsed.ok, false);
  assert.match(parsed.findings[0]!.message, /绝对|相对/);
});

test("显式 baseDir 让工程相对文件键在任意 cwd 下读取正确磁盘文件", () => {
  const root = mkdtempSync(join(tmpdir(), "govio-source-path-"));
  try {
    mkdirSync(join(root, "nested"));
    writeFileSync(join(root, "main.dbml"), "use * from './domain.dbml'\n\nTable main_record {\n  id bigint [pk]\n}\n");
    writeFileSync(join(root, "domain.dbml"), "Table customer {\n  id bigint [pk]\n}\n");
    const sources = collectSources("main.dbml", undefined, { baseDir: root });
    assert.deepEqual(sources.map((s) => s.path), ["domain.dbml", "main.dbml"]);
    const parsed = parseModel(sources, "main.dbml");
    assert.equal(parsed.ok, true);
    assert.equal(buildPositions(parsed.database, parsed.entry).table("customer")?.path, "domain.dbml");

    const overridden = collectSources("main.dbml", {
      "main.dbml": "use * from './nested/domain.dbml'\n\nTable main_record {\n  id bigint [pk]\n}\n",
      "nested/domain.dbml": "Table customer {\n  id bigint [pk]\n}\n",
    }, { baseDir: root });
    assert.deepEqual(overridden.map((s) => s.path), ["main.dbml", "nested/domain.dbml"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("真实临时工程的绝对入口及其依赖位置与 collectSources 一致", () => {
  const root = mkdtempSync(join(tmpdir(), "govio-absolute-source-"));
  try {
    const entry = resolve(root, "main.dbml").split("\\").join("/");
    writeFileSync(join(root, "main.dbml"), "use * from './domain.dbml'\n\nTable main_record {\n  id bigint [pk]\n}\n");
    writeFileSync(join(root, "domain.dbml"), "Table customer {\n  id bigint [pk]\n}\n");
    const sources = collectSources(entry);
    const parsed = parseModel(sources, entry);
    assert.equal(parsed.ok, true);
    const positions = buildPositions(parsed.database, parsed.entry);
    for (const table of ["main_record", "customer"]) {
      const path = positions.table(table)?.path;
      assert.ok(sources.some((source) => source.path === path), `${table} 的位置路径 ${path} 必须保留绝对入口身份`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
