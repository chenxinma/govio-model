import { importer, Parser, ModelExporter } from '@dbml/core';
// A) multifile import syntax variants
const variants = {
  lower: ['import "sem.dbml"\nTable t {\n id int [pk]\n}\n', 'Metadata Column t.id {\n standard: "S_X"\n}\n'],
  upper: ['Import "sem.dbml"\nTable t {\n id int [pk]\n}\n', 'Metadata Column t.id {\n standard: "S_X"\n}\n'],
  braces: ['import {\n "sem.dbml"\n}\nTable t {\n id int [pk]\n}\n', 'Metadata Column t.id {\n standard: "S_X"\n}\n'],
  inlineMetadata: ['Table t {\n id int [pk]\n}\nMetadata Column t.id {\n standard: "S_X"\n}\n', null],
  projectWrap: ['Project p {\n}\nimport "sem.dbml"\nTable t {\n id int [pk]\n}\n', 'Metadata Column t.id {\n standard: "S_X"\n}\n'],
};
for (const [name, [main, sem]] of Object.entries(variants)) {
  const p = new Parser();
  try {
    if (sem) { p.setDbmlSource('/main.dbml', main); p.setDbmlSource('/sem.dbml', sem); var db = p.parseDbmlProject('/main.dbml'); }
    else { db = p.parse(main, 'dbmlv2'); }
    const j = JSON.parse(ModelExporter.export(db, 'json', { isNormalized: false }));
    const f = j.schemas?.[0]?.tables?.[0]?.fields?.[0];
    console.log(`OK    ${name}: metadata=${JSON.stringify(f?.metadata ? Object.keys(f.metadata) : null)}`);
  } catch (e) {
    const d = (e.diags || []).map(x => `${x.message}@${x.location?.start?.line}:${x.location?.start?.column}`).join(' | ');
    console.log(`FAIL  ${name}: ${String(d || e.message).slice(0, 220)}`);
  }
}
// B) generateDbml shape hunt
const shapes = {
  keyedTables: { name: 'crm', tables: { customer: { name: 'customer', columns: { customer_id: { name: 'customer_id', type: { type_name: 'bigint' } } } } }, relationships: {} },
  withSchemas: { schemas: { crm: { name: 'crm', tables: { customer: { name: 'customer', columns: { customer_id: { name: 'customer_id', type: { type_name: 'bigint' } } } } }, relationships: {} } } },
  connectorLike: { name: 'public', tables: [{ name: 'customer', columns: [{ name: 'customer_id', type: { type_name: 'bigint', args: null }, pk: true, not_null: true, unique: false, dbdefault: null }] }], relationships: [], enums: [] },
};
for (const [name, s] of Object.entries(shapes)) {
  try { console.log(`OK    generateDbml/${name}:\n${importer.generateDbml(s).slice(0, 260)}`); }
  catch (e) { console.log(`FAIL  generateDbml/${name}: ${String(e.message).slice(0, 160)}`); }
}
