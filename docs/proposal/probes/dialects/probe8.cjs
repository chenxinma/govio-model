const { Parser } = require('node-sql-parser');
const p = new Parser();
const stmts = [
  `CREATE TABLE hub (id BIGINT NOT NULL, bk VARCHAR(32) NOT NULL, amt DECIMAL(18,2), PRIMARY KEY (id))`,
  `CREATE TABLE sat (id BIGINT PRIMARY KEY, hub_id BIGINT NOT NULL REFERENCES hub(id), valid_from TIMESTAMP)`,
  `CREATE TYPE st AS ENUM ('a','b')`,
  `COMMENT ON TABLE hub IS '客户 Hub'`,
  `CREATE INDEX idx ON sat(hub_id)`,
  `CREATE TABLE t2 (id BIGINT DEFAULT nextval('seq_x') NOT NULL, s VARCHAR(20) DEFAULT 'x')`,
];
for (const s of stmts) {
  for (const db of ['trino']) {
    try {
      const ast = p.astify(s, { database: 'postgresql' });
      console.log(`[${db}] OK  -> ${p.sqlify(ast, { database: db })}`);
    } catch (e) { console.log(`[${db}] FAIL(${s.slice(0,40)}...) ${String(e.message).slice(0,120)}`); }
  }
}
// also: can it parse trino-native DDL with COMMENT on column and WITH properties?
const trinoNative = `CREATE TABLE iceberg.cat.fct (id BIGINT NOT NULL, amt DECIMAL(18,2) COMMENT '金额') COMMENT '事实表' WITH (format = 'PARQUET', partitioning = ARRAY['day(ts)'])`;
try { console.log('trino-native parse OK ->', p.sqlify(p.astify(trinoNative, { database: 'trino' }), { database: 'trino' })); }
catch (e) { console.log('trino-native parse FAIL:', String(e.message).slice(0, 200)); }
