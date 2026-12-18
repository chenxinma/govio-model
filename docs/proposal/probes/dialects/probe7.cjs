const { Parser } = require('node-sql-parser');
const p = new Parser();
const ddl = `CREATE TABLE hub_customer (hub_customer_id BIGINT NOT NULL, customer_bk VARCHAR(32) NOT NULL, amount DECIMAL(18,2), load_dts TIMESTAMP, PRIMARY KEY (hub_customer_id))`;
for (const db of ['postgresql','mysql','trino','duckdb','sqlite','bigquery','snowflake','hive','athena','redshift','flinksql','transactsql','mariadb','db2']) {
  try {
    const ast = p.astify(ddl, { database: db });
    const back = p.sqlify(ast, { database: db });
    console.log(`OK   ${db}: ${back.slice(0, 120)}`);
  } catch (e) { console.log(`FAIL ${db}: ${String(e.message).slice(0, 100)}`); }
}
