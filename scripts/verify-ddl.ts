/**
 * verify:ddl —— A2 的可执行判据（D25/D32/D34）。
 *
 * 每个模型按**它自己声明的目标方言**校验（model.yaml 的 `targets`，可多选）；
 * **未声明 → 全部支持方言**（DIALECTS 五方言，与加这个字段之前的行为一致）。
 * 夹具是单文件工程、没有清单，一律按未声明处理。
 *
 * 逐方言的判据：
 *   · **duckdb** —— 生成 DDL 并在**内存 DuckDB** 里执行，要求零报错（D34：不连业务库、不碰凭据）；
 *   · **trino** —— DDL 不得出现 PK/FK/REFERENCES/UNIQUE/ENUM/CREATE INDEX/nextval/SEQUENCE，
 *     且不得出现 `WITH (`；与 `tests/ddl/golden/` 逐字节比对（A2/D32）；
 *   · **postgres / mysql / oracle** —— 走 `@dbml/core` 原生导出，无引擎可执行，判据是
 *     「导出不抛错 + 双跑字节一致」；
 *   · 自研 emitter（duckdb/trino）另做双跑字节一致（A1）。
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
import { NATIVE_DIALECTS } from "../src/ddl/dialects.ts";
import type { Dialect } from "../src/ddl/dialects.ts";
import { lower } from "../src/lowering/index.ts";
import { renderTrinoLogicalConstraints, trinoLogicalConstraints } from "../src/ddl/trino.ts";
import { collectDbml, entryFiles, relPath, resolveTargets } from "./lib/entries.ts";
import type { TargetResolution } from "./lib/entries.ts";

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
interface Input {
  entry: string;
  closure: boolean;
  targets: TargetResolution;
}
const models = entryFiles("models");
const fixtures = collectDbml("tests/fixtures").map(relPath).sort();
const inputs: Input[] = [
  ...models.entries.map((entry) => ({ entry, closure: true, targets: resolveTargets(entry, true) })),
  ...fixtures.map((entry) => ({ entry, closure: false, targets: resolveTargets(entry, false) })),
];

function parseInput(entry: string, closure: boolean): ParsedModel {
  const parsed = parseModel(closure ? collectSources(entry) : [{ path: entry, text: readFileSync(entry, "utf8") }], entry);
  if (parsed.database) normalizeTypes(parsed.database, parsed.json);
  return parsed;
}

const wants = (i: Input, d: Dialect): boolean => i.targets.dialects.includes(d);
/** 声明了目标方言、因而被跳过的输入（只用于打印，让「没校验」看得见） */
const skippedFor = (d: Dialect): string[] => inputs.filter((i) => !wants(i, d)).map((i) => i.entry);

// ---- 0) 清单自身：targets 写错必须报出来，不能静默退回全部方言 ----
console.log("\n[0/4] 目标方言声明（model.yaml 的 targets）");
const brokenManifests = inputs.filter((i) => i.targets.manifestError !== undefined);
for (const i of brokenManifests)
  ok(false, `${i.targets.manifestPath} 有 error，无法确定目标方言（本次按全部方言校验）：${i.targets.manifestError}`);
const declared = inputs.filter((i) => i.targets.declared);
console.log(
  `  info | ${declared.length} 个入口显式声明了目标方言；其余 ${inputs.length - declared.length} 个按全部支持方言校验`
);
for (const i of declared) console.log(`  info | ${i.entry} → [${i.targets.dialects.join(", ")}]`);
ok(brokenManifests.length === 0, `工程清单无 error（${inputs.length - brokenManifests.length}/${inputs.length}）`);

// ---- 1) duckdb 内存自检 ----
const duckdbInputs = inputs.filter((i) => wants(i, "duckdb"));
console.log(
  `\n[1/4] duckdb 内存自检：${duckdbInputs.length}/${inputs.length} 个模型（models 入口 ${models.entries.length} + 夹具 ${fixtures.length}）`
);
const duckdbSkipped = skippedFor("duckdb");
if (duckdbSkipped.length > 0) console.log(`  info | 目标方言未含 duckdb，跳过 ${duckdbSkipped.length} 个：${duckdbSkipped.join(", ")}`);
let executed = 0;
for (const { entry, closure } of duckdbInputs) {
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
ok(executed === duckdbInputs.length, `duckdb 内存执行零报错（${executed}/${duckdbInputs.length}）`);

// ---- 2) trino 黑名单 + golden ----
console.log("\n[2/4] trino：黑名单 + golden");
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
const trinoInputs = inputs.filter((i) => wants(i, "trino"));
const trinoSkipped = skippedFor("trino");
if (trinoSkipped.length > 0) console.log(`  info | 目标方言未含 trino，跳过 ${trinoSkipped.length} 个：${trinoSkipped.join(", ")}`);
let trinoChecked = 0;
for (const { entry, closure } of trinoInputs) {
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
ok(trinoChecked === trinoInputs.length, `trino 黑名单零命中（${trinoChecked}/${trinoInputs.length}）`);

// golden：crm（真实样例）+ tests/ddl/model/golden-full（构造覆盖语料）。
// 同样受 targets 约束 —— 声明了目标方言的模型，只校验它声明的那几种。
const GOLDEN_INPUTS: readonly { entry: string; duckdb: string; trino: string }[] = [
  { entry: "models/crm/source.dbml", duckdb: "duckdb-crm.sql", trino: "trino-crm.sql" },
  { entry: "tests/ddl/model/golden-full.dbml", duckdb: "duckdb-golden-full.sql", trino: "trino-golden-full.sql" },
];
for (const g of GOLDEN_INPUTS) {
  const t = resolveTargets(g.entry, true).dialects;
  const parsed = parseInput(g.entry, true);
  if (t.includes("duckdb")) ok(lf(emitDdl(parsed, "duckdb").text) === golden(g.duckdb), `${g.entry} 的 duckdb DDL 与 golden 一致`);
  if (t.includes("trino")) ok(lf(emitDdl(parsed, "trino").text) === golden(g.trino), `${g.entry} 的 trino DDL 与 golden 一致`);
}
const goldenFullTargets = resolveTargets("tests/ddl/model/golden-full.dbml", true).dialects;
if (goldenFullTargets.includes("trino")) {
  const physical = lower(parseInput("tests/ddl/model/golden-full.dbml", true).json!);
  ok(
    renderTrinoLogicalConstraints(trinoLogicalConstraints(physical)) === golden("trino-logical-constraints.txt"),
    "trino 逻辑约束清单与 golden 一致"
  );
} else {
  console.log("  info | golden-full 的目标方言未含 trino，跳过逻辑约束清单 golden");
}

// ---- 3) 原生方言（postgres / mysql / oracle）：导出不抛错 + 双跑字节一致 ----
console.log("\n[3/4] 原生方言（postgres / mysql / oracle）：导出 + 双跑一致");
let nativeChecked = 0;
let nativeExpected = 0;
for (const d of NATIVE_DIALECTS) {
  const picked = inputs.filter((i) => wants(i, d));
  if (picked.length === 0) {
    console.log(`  info | 没有模型以 ${d} 为目标方言，跳过`);
    continue;
  }
  for (const { entry, closure } of picked) {
    nativeExpected += 1;
    const parsed = parseInput(entry, closure);
    if (!parsed.ok || !parsed.json) {
      ok(false, `${entry} 解析失败，无法生成 ${d} DDL`);
      continue;
    }
    let once: string;
    try {
      once = emitDdl(parsed, d).text;
    } catch (e) {
      ok(false, `${entry} 的 ${d} DDL 导出报错：${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      continue;
    }
    const twice = emitDdl(parseInput(entry, closure), d).text;
    if (once !== twice) {
      ok(false, `${entry} [${d}] 双跑字节不一致（A1）`);
      continue;
    }
    nativeChecked += 1;
  }
}
ok(nativeChecked === nativeExpected, `原生方言导出零报错且双跑一致（${nativeChecked}/${nativeExpected}）`);

// ---- 4) 自研 emitter 双跑字节一致（五方言整轮在 verify:determinism）----
console.log("\n[4/4] 自研 emitter 双跑字节一致");
let stable = 0;
let stableExpected = 0;
for (const { entry, closure, targets } of inputs) {
  const a = parseInput(entry, closure);
  if (!a.json) continue;
  for (const dialect of ["duckdb", "trino"] as const) {
    if (!targets.dialects.includes(dialect)) continue;
    stableExpected += 1;
    const once = emitDdl(a, dialect).text;
    const twice = emitDdl(parseInput(entry, closure), dialect).text;
    if (once !== twice) {
      ok(false, `${entry} [${dialect}] 双跑字节不一致（A1）`);
      continue;
    }
    stable += 1;
  }
}
ok(stable === stableExpected, `duckdb/trino 双跑字节一致（${stable}/${stableExpected}）`);

console.log(
  fail === 0
    ? `\n✓ verify:ddl 全部通过：按各模型声明的目标方言校验（未声明 = 全部支持方言），duckdb 内存零报错（${executed}）+ trino 黑名单/ golden + 原生方言导出 + emit 确定性（D25/D32/D34）`
    : `\n✗ verify:ddl 失败 ${fail} 项：\n` + failed.map((f) => `  - ${f}`).join("\n")
);
if (fail > 0) process.exit(1);
