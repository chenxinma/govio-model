import { Parser, ModelExporter } from '@dbml/core';
const dbml = `Table hub_customer [layer: "vault", kind: "hub"] {
  customer_bk varchar(32) [bk: true, not null, note: '业务键']
  hub_customer_id bigint [pk, increment]

  Note: '客户 Hub'
}
Table sat [layer: "vault", scd: 2] {
  id bigint [pk]
  hub_customer_id bigint [ref: > hub_customer.hub_customer_id]
}`;
const p = new Parser();
const db = p.parse(dbml, 'dbmlv2');
const json = JSON.parse(ModelExporter.export(db, 'json', { isNormalized: false }));
console.log('TOP:', Object.keys(json));
const sch = json.schemas[0];
console.log('SCHEMA keys:', Object.keys(sch));
const t = sch.tables.find(x => x.name === 'hub_customer');
console.log('\nTABLE keys:', Object.keys(t));
console.log('TABLE minus fields:', JSON.stringify({ ...t, fields: undefined }, null, 1).slice(0, 1200));
console.log('\nFIELD customer_bk:', JSON.stringify(t.fields.find(f => f.name === 'customer_bk'), null, 1));
const sat = sch.tables.find(x => x.name === 'sat');
console.log('\nSAT ref field:', JSON.stringify(sat.fields.find(f => f.name === 'hub_customer_id'), null, 1).slice(0, 700));
console.log('\nREFS:', JSON.stringify(sch.refs || json.refs, null, 1)?.slice(0, 900));
console.log('\nNOTES(top):', JSON.stringify(json.notes)?.slice(0, 300));
