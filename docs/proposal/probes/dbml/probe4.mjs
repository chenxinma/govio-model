import { importer, Parser, ModelExporter } from '@dbml/core';
// A) module system: use * from
const p = new Parser();
try {
  p.setDbmlSource('/main.dbml', `use * from '/sem'\nTable t {\n id int [pk]\n}\n`);
  p.setDbmlSource('/sem.dbml', `Metadata Column t.id {\n standard: "S_X"\n}\nTable shared {\n id int [pk]\n}\n`);
  const db = p.parseDbmlProject('/main.dbml');
  const j = JSON.parse(ModelExporter.export(db, 'json', { isNormalized: false }));
  console.log('OK use*/from: tables=', j.schemas[0].tables.map(t => t.name).join(','),
    '| t.id metadata=', JSON.stringify(j.schemas[0].tables.find(t=>t.name==='t').fields[0].metadata ? Object.keys(j.schemas[0].tables.find(t=>t.name==='t').fields[0].metadata) : null));
} catch (e) { console.log('FAIL use*/from:', JSON.stringify((e.diags||[]).map(d=>d.message+'@'+d.location?.start?.line)).slice(0,300)); }

// B) generateDbml with connector-shaped DatabaseSchema
const schema = {
  name: 'public',
  tables: [{
    name: 'customer', schema: 'public', note: { value: '客户主数据' },
    columns: [
      { name: 'customer_id', type: { type_name: 'bigint', schemaName: null }, dbdefault: null, not_null: true, increment: true, pk: true, unique: false, note: { value: '' } },
      { name: 'name', type: { type_name: 'varchar', args: '200', schemaName: null }, dbdefault: null, not_null: false, increment: false, pk: false, unique: false, note: { value: '客户名称' } },
    ],
    indexes: [], constraints: [],
  }],
  relationships: [], enums: [],
};
try { console.log('OK generateDbml:\n' + importer.generateDbml(schema).slice(0, 400)); }
catch (e) { console.log('FAIL generateDbml:', String(e.message).slice(0, 200)); }
