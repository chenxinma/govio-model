/**
 * verify:ddl —— A2 的可执行判据（D25/D32/D34）。
 *
 * 三段：
 *   1. **duckdb 内存自检**（D34）：对 models/ 的全部入口 + tests/fixtures 下的全部夹具生成
 *      duckdb DDL，在**内存 DuckDB** 里执行，要求零报错（不连业务库、不碰凭据）。
 *   2. **trino 黑名单 + golden**（A2/D32）：DDL 里不得出现 PK/FK/REFERENCES/UNIQUE/ENUM/
 *      CREATE INDEX/nextval/SEQUENCE，且**不得出现 `WITH (`**；与 `tests/ddl/golden/` 逐字节比对。
 *   3. **emit 侧确定性**：同一输入两次 emit 字节一致（五方言在 verify:determinism 里整轮跑，
 *      这里只守 duckdb/trino 这两个自研 emitter）。
 *
 * 为什么用 `@duckdb/node-api` 而不是 wasm（D34 二选一）：node-api 直接给原生引擎，
 * 与 DuckDB 官方版本同步（本机参考实现 v1.5.x 同源），执行语义不会因为 wasm 打包而漂移；
 * wasm 多一层 emscripten 文件系统与初始化，CI 上首跑成本更高。二者都免凭据、纯内存。
 *
 * 用法：node scripts/verify-ddl.ts
 */
import { readFileSync } from "node:fs";
import { DuckDBInstance } from "@duckdb/node-api";
import { collectSources, parseModel } from "../src/dsl/parse.ts";
import type { ParsedModel } from "../src/dsl/parse.ts";
import { normalizeTypes } from "../src/dsl/normalize-types.ts";
import { emitDdl } from "../src/ddl/index.ts";
import { lower } from "../src/lowering/index.ts";
import { renderTrinoLogicalConstraints, trinoLogicalConstraints } from "../src/ddl/trino.ts";
import { collectDbml, entryFiles, relPath } from "./lib/entries.ts";

let fail = 0;
const failed: string[] = [];
const ok = (cond: boolean, message: string): void => {
  if (cond) console.log(`  ok   | ${message}`);
  else {
    fail += 1;
    failed.push(message);
    console.log(`  FAIL | ${message}`);
  }
};

const lf = (s: string): string => s.replace(/\r\n/g, "\n");
const golden = (name: string): string => lf(readFileSync(`tests/ddl/golden/${name}`, "utf8"));

// ---- 输入清单：models 的入口（闭包挂载）+ 夹具的每个文件（夹具是单文件工程）----
const models = entryFiles("models");
const fixtures = collectDbml("tests/fixtures").map(relPath).sort();
const inputs: { entry: string; closure: boolean }[] = [
  ...models.entries.map((entry) => ({ entry, closure: true })),
  ...fixtures.map((entry) => ({ entry, closure: false })),
];

function parseInput(entry: string, closure: boolean): ParsedModel {
  const parsed = parseModel(closure ? collectSources(entry) : [{ path: entry, text: readFileSync(entry, "utf8") }], entry);
  if (parsed.database) normalizeTypes(parsed.database, parsed.json);
  return parsed;
}

// ---- 1) duckdb 内存自检 ----
console.log(`\n[1/3] duckdb 内存自检：${inputs.length} 个模型（models 入口 ${models.entries.length} + 夹具 ${fixtures.length}）`);
let executed = 0;
for (const { entry, closure } of inputs) {
  const parsed = parseInput(entry, closure);
  if (!parsed.ok || !parsed.json) {
    ok(false, `${entry} 解析失败：${parsed.findings.map((f) => `${f.code} ${f.message}`).join(" / ")}`);
    continue;
  }
  const ddl = emitDdl(parsed, "duckdb").text;
  const again = emitDdl(parseInput(entry, closure), "duckdb").text;
  if (ddl !== again) ok(false, `${entry} 的 duckdb DDL 两次生成不一致（A1）`);
  const instance = await DuckDBInstance.create(":memory:");
  const conn = await instance.connect();
  try {
    await conn.run(ddl);
    executed += 1;
  } catch (e) {
    ok(false, `${entry} 的 duckdb DDL 执行报错：${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
  } finally {
    conn.closeSync();
    instance.closeSync();
  }
}
ok(executed === inputs.length, `duckdb 内存执行零报错（${executed}/${inputs.length}）`);

// ---- 2) trino 黑名单 + golden ----
console.log("\n[2/3] trino：黑名单 + golden");
const BLACKLIST: readonly { re: RegExp; what: string }[] = [
  { re: /\bPRIMARY\s+KEY\b/i, what: "PRIMARY KEY" },
  { re: /\bFOREIGN\s+KEY\b/i, what: "FOREIGN KEY" },
  { re: /\bREFERENCES\b/i, what: "REFERENCES" },
  { re: /\bUNIQUE\b/i, what: "UNIQUE" },
  { re: /\bENUM\b/i, what: "ENUM" },
  { re: /\bCREATE\s+INDEX\b/i, what: "CREATE INDEX" },
  { re: /\bnextval\b/i, what: "nextval" },
  { re: /\bSEQUENCE\b/i, what: "SEQUENCE" },
  { re: /\bWITH\s*\(/i, what: "WITH (" },
];
let trinoChecked = 0;
for (const { entry, closure } of inputs) {
  const parsed = parseInput(entry, closure);
  if (!parsed.ok || !parsed.json) continue;
  const text = emitDdl(parsed, "trino").text;
  const bad = BLACKLIST.filter((b) => b.re.test(text));
  if (bad.length > 0) {
    ok(false, `${entry} 的 trino DDL 出现非法构造：${bad.map((b) => b.what).join(", ")}`);
    continue;
  }
  trinoChecked += 1;
}
ok(trinoChecked === inputs.length, `trino 黑名单零命中（${trinoChecked}/${inputs.length}）`);

// golden：crm（真实样例）+ tests/ddl/model/golden-full（构造覆盖语料）
const GOLDEN_INPUTS: readonly { entry: string; duckdb: string; trino: string }[] = [
  { entry: "models/crm/source.dbml", duckdb: "duckdb-crm.sql", trino: "trino-crm.sql" },
  { entry: "tests/ddl/model/golden-full.dbml", duckdb: "duckdb-golden-full.sql", trino: "trino-golden-full.sql" },
];
for (const g of GOLDEN_INPUTS) {
  const parsed = parseInput(g.entry, true);
  ok(lf(emitDdl(parsed, "duckdb").text) === golden(g.duckdb), `${g.entry} 的 duckdb DDL 与 golden 一致`);
  ok(lf(emitDdl(parsed, "trino").text) === golden(g.trino), `${g.entry} 的 trino DDL 与 golden 一致`);
}
const physical = lower(parseInput("tests/ddl/model/golden-full.dbml", true).json!);
ok(
  renderTrinoLogicalConstraints(trinoLogicalConstraints(physical)) === golden("trino-logical-constraints.txt"),
  "trino 逻辑约束清单与 golden 一致"
);

// ---- 3) emit 侧确定性（五方言整轮在 verify:determinism）----
console.log("\n[3/3] 自研 emitter 双跑字节一致");
let stable = 0;
for (const { entry, closure } of inputs) {
  const a = parseInput(entry, closure);
  if (!a.json) continue;
  for (const dialect of ["duckdb", "trino"] as const) {
    const once = emitDdl(a, dialect).text;
    const twice = emitDdl(parseInput(entry, closure), dialect).text;
    if (once !== twice) {
      ok(false, `${entry} [${dialect}] 双跑字节不一致（A1）`);
      continue;
    }
    stable += 1;
  }
}
ok(stable === inputs.length * 2, `duckdb/trino 双跑字节一致（${stable}/${inputs.length * 2}）`);

console.log(
  fail === 0
    ? `\n✓ verify:ddl 全部通过：A2 = duckdb 内存零报错（${executed}）+ trino 黑名单/ golden + emit 确定性（D25/D32/D34）`
    : `\n✗ verify:ddl 失败 ${fail} 项：\n` + failed.map((f) => `  - ${f}`).join("\n")
);
if (fail > 0) process.exit(1);
