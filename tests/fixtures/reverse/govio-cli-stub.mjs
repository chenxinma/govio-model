#!/usr/bin/env node
/**
 * govio-cli 的 **stub**（CI 用；不连数据库、不读凭据、不联网）。
 *
 * 为什么要有它：A3 的整条链（observe info → 元数据 → import → 归一 → 出节点）必须能在 CI 跑，
 * 而真实链路需要数据源凭据（D2：凭据只在 CLI 侧）。stub 复刻的是**实测输出形状**
 * （M6 探针，见 roadmap §19）：
 *   · `observe info --datasource`      → `["shop", …]`
 *   · `observe load --name X …`       → `{success, name, rows, columns, column_info[{name,dtype}]}`
 *   · `observe info --name X --rows N` → `{success, name, rows, columns, schema[{column,dtype}], sample[…]}`（sample 保留源列名，模拟 MySQL 全大写）
 *   · `observe explore --dataframes a b` → `{success, foreign_keys[], column_similarities[…]}`（需要先 load）
 *   · `query -c …`                    → 一行 `Result output: … rows: N` + JSON 数组
 *
 * DataFrame 是**有状态**的（真实 CLI 也是 load 之后 info 才看得到）：`load` 按 SQL 里的
 * `table_schema = '…'` / `table_name IN (…)` 过滤 fixture 行并存入进程内 store。
 *
 * 数据源：`GOVIO_CLI_STUB_DATA`（JSON 路径），缺省用同目录 `data/shop.json`。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const dataPath = process.env.GOVIO_CLI_STUB_DATA ?? join(HERE, "data", "shop.json");

/**
 * 已加载的 DataFrame。真实 CLI 的 ObserveStore **跨进程持久**（实测：load 与 info 是两次
 * 独立调用，info 仍能读到），所以 stub 也落盘到一个 store 文件（缺省放 tmpdir，可按
 * `GOVIO_CLI_STUB_STORE` 覆盖）。
 * 默认文件名带父进程 PID：同一测试/服务进程派生的 stub 调用共享 store，而并行测试文件
 * 或并发 CI 进程不会互相覆盖（曾导致 `schema 不存在 → CFG-073` 偶发变成 CFG-072）。
 */
const storeFile = process.env.GOVIO_CLI_STUB_STORE ?? join(tmpdir(), `govio-cli-stub-${basename(dataPath)}-${process.ppid}.store.json`);
const store = new Map(Object.entries(readStore()));
function readStore() {
  try {
    return JSON.parse(readFileSync(storeFile, "utf8"));
  } catch {
    return {};
  }
}
function persist() {
  writeFileSync(storeFile, JSON.stringify(Object.fromEntries(store)));
}

function fail(message, code = 2) {
  process.stderr.write(`stub: ${message}\n`);
  process.exit(code);
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function argList(argv, name) {
  const i = argv.indexOf(name);
  if (i < 0) return [];
  const out = [];
  for (let j = i + 1; j < argv.length && !argv[j].startsWith("--"); j++) out.push(argv[j]);
  return out;
}

/** 按 SQL 里的 schema / 表名过滤（复刻 information_schema 的 WHERE 语义；不解析完整 SQL） */
function filterBySql(rows, sql) {
  const schema = /table_schema = '([^']*)'/.exec(sql)?.[1];
  const inList = /table_name IN \(([^)]*)\)/.exec(sql)?.[1];
  const tables =
    inList === undefined
      ? undefined
      : inList.split(",").map((s) => s.trim().replace(/^'+|'+$/g, "").replace(/''/g, "'"));
  return rows.filter((r) => {
    const s = r.TABLE_SCHEMA ?? r.table_schema;
    const t = r.TABLE_NAME ?? r.table_name;
    return (schema === undefined || String(s) === schema) && (tables === undefined || tables.includes(String(t)));
  });
}

const schemaOf = (rows) =>
  rows.length === 0 ? [] : Object.keys(rows[0]).map((column) => ({ column, dtype: "object" }));
const columnInfoOf = (rows) =>
  rows.length === 0 ? [] : Object.keys(rows[0]).map((name) => ({ name, dtype: "object" }));

const argv = process.argv.slice(2);
let data;
try {
  data = JSON.parse(readFileSync(dataPath, "utf8"));
} catch (e) {
  fail(`读不到 stub 数据 ${dataPath}（${e.message}）`, 3);
}

const command = argv[0];
const sub = argv[1];

if (command === "observe" && sub === "load") {
  const name = arg(argv, "--name");
  const datasource = arg(argv, "--datasource");
  const sql = arg(argv, "--sql");
  if (!name || !datasource || !sql) fail("observe load 需要 --name/--datasource/--sql");
  if (!(data.datasources ?? []).includes(datasource)) fail(`未登记的数据源: ${datasource}`);
  const base = data.dataframes?.[name];
  if (!base) fail(`unknown dataframe: ${name}`);
  store.set(name, filterBySql(base, sql));
  persist();
  const rows = store.get(name);
  process.stdout.write(
    JSON.stringify(
      {
        success: true,
        name,
        rows: rows.length,
        columns: rows.length === 0 ? 0 : Object.keys(rows[0]).length,
        column_info: columnInfoOf(rows),
      },
      null,
      2
    ) + "\n"
  );
  process.exit(0);
}

if (command === "observe" && sub === "info") {
  if (argv.includes("--datasource")) {
    process.stdout.write(JSON.stringify(data.datasources ?? [], null, 2) + "\n");
    process.exit(0);
  }
  const name = arg(argv, "--name");
  if (!name) fail("observe info 需要 --datasource 或 --name");
  if (!store.has(name)) fail(`dataframe 未加载: ${name}（先 observe load）`);
  const rows = store.get(name);
  const limit = Number(arg(argv, "--rows") ?? "10") || 10;
  process.stdout.write(
    JSON.stringify(
      {
        success: true,
        name,
        rows: rows.length,
        columns: rows.length === 0 ? 0 : Object.keys(rows[0]).length,
        schema: schemaOf(rows),
        sample: rows.slice(0, limit),
      },
      null,
      2
    ) + "\n"
  );
  process.exit(0);
}

if (command === "observe" && sub === "explore") {
  const names = argList(argv, "--dataframes");
  const missing = names.filter((n) => !store.has(n));
  if (missing.length > 0) fail(`dataframe 未加载: ${missing.join(",")}（先 observe load）`);
  process.stdout.write(
    JSON.stringify(
      { success: true, foreign_keys: data.explore?.foreign_keys ?? [], column_similarities: data.explore?.column_similarities ?? [] },
      null,
      2
    ) + "\n"
  );
  process.exit(0);
}

if (command === "query") {
  const out = data.graph ?? [];
  process.stdout.write(`Result output: <stub> rows: ${out.length} columns: ["n"]\n`);
  process.stdout.write(JSON.stringify(out) + "\n");
  process.exit(0);
}

fail(`未支持的 stub 命令: ${argv.join(" ")}`);
