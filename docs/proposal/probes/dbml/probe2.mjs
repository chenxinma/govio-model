import { importer, Parser, ModelExporter } from '@dbml/core';

// A) reverse: does COMMENT survive as note? MySQL DDL import?
const pg = `CREATE TABLE crm.customer (customer_id BIGSERIAL PRIMARY KEY, name VARCHAR(200));
COMMENT ON TABLE crm.customer IS '客户主数据';
COMMENT ON COLUMN crm.customer.name IS '客户名称';`;
const dbml1 = importer.import(pg, 'postgres');
console.log('--- pg reverse (comment handling) ---\n' + dbml1);

const my = "CREATE TABLE `orders` (\n `id` bigint NOT NULL AUTO_INCREMENT,\n `amt` decimal(18,2) DEFAULT NULL,\n PRIMARY KEY (`id`),\n KEY `idx_amt` (`amt`)\n) ENGINE=InnoDB COMMENT='订单表';";
try { console.log('--- mysql reverse ---\n' + importer.import(my, 'mysql')); } catch (e) { console.log('mysql reverse FAIL', JSON.stringify(e.diags || e.message).slice(0,300)); }

// B) structured reverse: generateDbml from a DatabaseSchema object (the @dbml/connector shape)
const schemaJson = {
  name: 'crm',
  tables: [{
    name: 'customer',
    note: '客户主数据',
    columns: [
      { name: 'customer_id', type: { type_name: 'bigint', args: null }, pk: true, not_null: true, unique: false, dbdefault: null, comment: null },
      { name: 'name', type: { type_name: 'varchar', args: '200' }, pk: false, not_null: false, unique: false, dbdefault: null, comment: '客户名称' },
    ],
    indexes: [],
    constraints: [],
  }],
  relationships: [],
  enums: [],
};
try {
  const out = importer.generateDbml(schemaJson);
  console.log('--- generateDbml(schemaJson) ---\n' + out);
} catch (e) {
  console.log('generateDbml FAIL:', String(e.message).slice(0, 400));
}

// C) the type-quoting defect on round trip
const p = new Parser();
const rt = ModelExporter.export(p.parse(dbml1, 'dbmlv2'), 'postgres');
console.log('--- round-trip pg DDL ---\n' + rt);

// D) does DBML support a "partial"/injected metadata block for cross-file semantics?
try {
  p.setDbmlSource('/main.dbml', 'import "sem.dbml"\nTable t {\n id int [pk]\n}\n');
  p.setDbmlSource('/sem.dbml', 'Metadata Column t.id {\n standard: "S_CUSTOMER_ID"\n}\n');
  const db = p.parseDbmlProject('/main.dbml');
  const j = JSON.parse(ModelExporter.export(db, 'json', { isNormalized: false }));
  console.log('--- multifile metadata injection ---');
  console.log(JSON.stringify(j.schemas[0].tables[0].fields[0].metadata, null, 1).slice(0, 400));
} catch (e) { console.log('multifile FAIL:', JSON.stringify(e.diags || e.message).slice(0, 300)); }
