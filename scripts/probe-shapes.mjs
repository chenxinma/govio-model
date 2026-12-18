// M0 实测：抓取 @dbml/core 13.1.1 的确切形状，供 A6 契约测试写 golden。
// 一次性脚本，跑完即可删（结论固化进 tests/contracts/）。
import { Parser, ModelExporter, importer } from "@dbml/core";
import { readFileSync } from "node:fs";

const ver = JSON.parse(readFileSync("node_modules/@dbml/core/package.json", "utf8")).version;
console.log("@dbml/core version:", ver);

const p = new Parser();
const dbml = `Table customer [layer: "source", kind: "entity", domain: "crm", owner: "张三"] {
  id bigint [pk, increment]
  code varchar(32) [not null, unique, bk: true, note: '客户编码']
  name varchar(200)
  status varchar(20) [default: 'active']

  Note: '客户主数据'
}
Table orders [layer: "source", kind: "entity"] {
  order_id bigint [pk]
  customer_id bigint [ref: > customer.id, not null]
  amount decimal(18,2)
}
`;

// ---- 1) parse + JSON 形状 / metadata / token 位置 ----
const db = p.parse(dbml, "dbmlv2");
const json = JSON.parse(ModelExporter.export(db, "json", { isNormalized: false }));
console.log("\n[1] TOP keys:", Object.keys(json).join(","));
const sch = json.schemas[0];
console.log("[1] schema keys:", Object.keys(sch).join(","));
const t = sch.tables.find((x) => x.name === "customer");
console.log("[1] table keys:", Object.keys(t).join(","));
console.log("[1] table metadata-ish:", JSON.stringify({ ...t, fields: undefined, indexes: undefined }, null, 1).slice(0, 900));
const f = t.fields.find((x) => x.name === "code");
console.log("[1] field code:", JSON.stringify(f, null, 1).slice(0, 900));

// ---- 2) 三方言 DDL（DBML 原生；duckdb/trino 走自研 emitter，不在此测） ----
for (const d of ["postgres", "mysql", "oracle"]) {
  const sql = ModelExporter.export(db, d);
  console.log(`\n[2] --- ${d} (${sql.length} chars) ---\n${sql.slice(0, 420)}`);
}

// ---- 3) 逆向：SQL -> DBML，COMMENT -> Note ----
const pg = `CREATE TABLE crm.customer (
  customer_id BIGSERIAL PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(200)
);
COMMENT ON TABLE crm.customer IS '客户主数据';
COMMENT ON COLUMN crm.customer.code IS '客户编码';`;
const back = importer.import(pg, "postgres");
console.log("\n[3] --- import(pg) -> DBML ---\n" + back);

// ---- 4) round-trip 类型引号缺陷（R1） ----
const rt = ModelExporter.export(p.parse(back, "dbmlv2"), "postgres");
console.log("\n[4] --- round-trip postgres (前 400) ---\n" + rt.slice(0, 400));
console.log("[4] 含引号类型 \"VARCHAR:", rt.includes('"VARCHAR') || rt.includes('"varchar'));

// ---- 5) e.diags 形状 ----
try {
  p.parse("Table t {\n  id int [pk]\n  name varchar( [not null]\n}\n", "dbmlv2");
  console.log("\n[5] 未抛错（意外）");
} catch (e) {
  console.log("\n[5] e.constructor:", e?.constructor?.name);
  console.log("[5] e.message:", JSON.stringify(e?.message));
  console.log("[5] Array.isArray(e.diags):", Array.isArray(e.diags), "len:", e.diags?.length);
  console.log("[5] diags JSON:", JSON.stringify(e.diags, null, 1)?.slice(0, 900));
  if (Array.isArray(e.diags) && e.diags[0]) {
    const d0 = e.diags[0];
    console.log("[5] diag[0] own keys:", Object.keys(d0).join("|"));
    console.log("[5] diag[0] proto props:", Object.getOwnPropertyNames(Object.getPrototypeOf(d0)).join("|"));
    console.log("[5] diag[0] 取值:", JSON.stringify({ code: d0.code, message: d0.message, filepath: d0.filepath, line: d0.line, column: d0.column, start: d0.start, end: d0.end, type: d0.type, severity: d0.severity }));
  }
}

// ---- 6) 多文件 use * from ----
const mp = new Parser();
mp.setDbmlSource("/main.dbml", "use * from './sem.dbml'\nTable t {\n id int [pk]\n sid int [ref: > shared.id]\n}\n");
mp.setDbmlSource("/sem.dbml", "Table shared [domain: \"公共\"] {\n id int [pk]\n}\n");
try {
  const mdb = mp.parseDbmlProject("/main.dbml");
  const mj = JSON.parse(ModelExporter.export(mdb, "json", { isNormalized: false }));
  console.log("\n[6] 多文件 OK, tables:", mj.schemas[0].tables.map((x) => x.name).join(","));
  console.log("[6] refs:", JSON.stringify(mj.schemas[0].refs || mj.refs)?.slice(0, 300));
} catch (e) {
  console.log("\n[6] 多文件 FAIL:", JSON.stringify((e.diags || []).map((d) => d.message)).slice(0, 200));
}

// ---- 7) 确定性：同输入两次导出是否字节一致 ----
const a = ModelExporter.export(p.parse(dbml, "dbmlv2"), "postgres");
const b = ModelExporter.export(p.parse(dbml, "dbmlv2"), "postgres");
console.log("\n[7] 双跑字节一致:", a === b, "| json 一致:", ModelExporter.export(p.parse(dbml, "dbmlv2"), "json", { isNormalized: false }) === ModelExporter.export(p.parse(dbml, "dbmlv2"), "json", { isNormalized: false }));

// ---- 8) TableGroup 形式（R2）----
for (const g of ["TableGroup g {\n  customer\n  orders\n}\n", "TableGroup g {\n  tables: [customer]\n}\n"]) {
  try { p.parse(dbml + g, "dbmlv2"); console.log("[8] OK:", g.split("\n")[1].trim()); }
  catch (e) { console.log("[8] FAIL:", g.split("\n")[1].trim(), "->", JSON.stringify((e.diags || []).map((d) => d.message))?.slice(0, 120)); }
}
