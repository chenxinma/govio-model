import { Parser, ModelExporter, importer } from '@dbml/core';

const dbml = `
TableGroup sales_domain {
  hub_customer
  lnk_order_customer
  sat_customer
  fct_sales
}

Enum customer_status {
  active
  churned [note: '超过 180 天无订单']
}

// Data Vault: Hub
Table hub_customer [layer: "vault", kind: "hub", source: "crm.customer"] {
  hub_customer_id bigint [pk, increment]
  customer_bk varchar(32) [bk: true, not null, note: '业务键']
  load_dts timestamp [sys: true, not null]
  load_src varchar(32) [sys: true]
  hashdiff char(32) [sys: true]

  Note: '客户 Hub，业务键来自 CRM'
}

Table sat_customer [layer: "vault", kind: "satellite", hub: "hub_customer", scd: 2] {
  sat_customer_id bigint [pk, increment]
  hub_customer_id bigint [ref: > hub_customer.hub_customer_id, not null]
  customer_name varchar(200)
  status customer_status
  valid_from timestamp [scd: "valid_from"]
  valid_to timestamp [scd: "valid_to"]
  is_current boolean
  hashdiff char(32)
}

Table lnk_order_customer [layer: "vault", kind: "link"] {
  lnk_id bigint [pk, increment]
  hub_customer_id bigint [ref: > hub_customer.hub_customer_id]
  hub_order_id bigint
}

// Star: fact with declared grain
Table fct_sales [layer: "mart", kind: "fact", grain: "one row per order line per day", fact_type: "transaction"] {
  fct_sales_id bigint [pk, increment]
  order_date_sk int [not null]
  customer_sk int [not null, role: "buyer"]
  amount decimal(18,2) [measure: true, additivity: "additive"]
  qty int [measure: true, additivity: "additive"]
  order_no varchar(32) [degenerate: true]

  indexes {
    (order_date_sk, customer_sk)
  }
}

Metadata Column fct_sales.amount {
  metric_code: 'm_sales_amount'
}
`;

function timeIt(label, fn) {
  const t0 = performance.now();
  const out = fn();
  const ms = performance.now() - t0;
  console.log(`[timing] ${label}: ${ms.toFixed(1)} ms`);
  return out;
}

const parser = new Parser();
let database;
try {
  database = timeIt('parse dbmlv2', () => parser.parse(dbml, 'dbmlv2'));
  console.log('PARSE OK');
} catch (e) {
  console.log('PARSE FAILED:', JSON.stringify(e.diags||e.message, null, 1)?.slice(0,1200));
  process.exit(1);
}

// 1) JSON export: do custom properties survive?
const json = timeIt('export json', () => ModelExporter.export(database, 'json', { isNormalized: false }));
const obj = typeof json === 'string' ? JSON.parse(json) : json;
const hub = (obj.tables || []).find(t => t.name === 'hub_customer');
const fct = (obj.tables || []).find(t => t.name === 'fct_sales');
console.log('\n--- hub_customer table keys ---');
console.log(Object.keys(hub || {}).join(', '));
console.log('hub settings/props:', JSON.stringify(hub?.settings ?? hub?.properties ?? hub?.customProperties ?? null)?.slice(0, 400));
console.log('\n--- hub_customer_id field ---');
console.log(JSON.stringify(hub?.fields?.[0], null, 1)?.slice(0, 500));
console.log('\n--- fct_sales table-level extras ---');
console.log(JSON.stringify(fct?.settings ?? fct?.properties ?? null)?.slice(0, 400));
console.log('fct amount field:', JSON.stringify(fct?.fields?.find(f => f.name === 'amount'), null, 1)?.slice(0, 600));
console.log('\n--- search raw JSON for our custom keys ---');
const raw = JSON.stringify(obj);
for (const k of ['"layer"', '"kind"', '"grain"', '"bk"', '"scd"', '"additivity"', '"degenerate"', '"metric_code"', 'vault', 'satellite']) {
  console.log(`  ${k}: ${raw.includes(k) ? 'FOUND' : 'missing'} (${raw.split(k).length - 1}x)`);
}
console.log('\ntop-level JSON keys:', Object.keys(obj).join(', '));
if (obj.enums) console.log('enums:', JSON.stringify(obj.enums)?.slice(0, 300));
if (obj.tableGroups) console.log('tableGroups:', JSON.stringify(obj.tableGroups)?.slice(0, 300));

// 2) DBML -> SQL for 4 dialects
for (const dialect of ['postgres', 'mysql', 'mssql', 'oracle']) {
  try {
    const sql = timeIt(`export ${dialect}`, () => ModelExporter.export(database, dialect));
    console.log(`\n--- ${dialect} DDL (first 700 chars) ---\n${sql.slice(0, 700)}`);
  } catch (e) {
    console.log(`\n${dialect} export FAILED: ${String(e.message).slice(0, 300)}`);
  }
}

// 3) SQL -> DBML (reverse engineering)
const pgSql = `CREATE TABLE crm.customer (
  customer_id BIGSERIAL PRIMARY KEY,
  customer_code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(200),
  status VARCHAR(20) DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT now()
);
CREATE TABLE crm.orders (
  order_id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES crm.customer(customer_id),
  amount NUMERIC(18,2),
  ordered_at TIMESTAMP
);
COMMENT ON TABLE crm.customer IS '客户主数据';`;
try {
  const back = timeIt('import postgres SQL -> DBML', () => importer.import(pgSql, 'postgres'));
  console.log('\n--- reverse: SQL -> DBML ---\n' + back.slice(0, 900));
  // round-trip: DBML -> SQL again
  const rt = ModelExporter.export(parser.parse(back, 'dbmlv2'), 'postgres');
  console.log('\n--- round-trip DBML -> postgres (first 400) ---\n' + rt.slice(0, 400));
} catch (e) {
  console.log('\nreverse import FAILED:', String(e.message).slice(0, 500));
}

// 4) error message quality (LLM self-correction)
try {
  parser.parse('Table t { id int [pk]\n  name varchar( [not null] }', 'dbmlv2');
} catch (e) {
  console.log('\n--- parse error diags ---\n' + JSON.stringify(e.diags, null, 1)?.slice(0, 600));
}
