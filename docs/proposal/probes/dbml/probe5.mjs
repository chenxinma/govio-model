import { Parser, ModelExporter } from '@dbml/core';
const tries = [
  ['/main.dbml', `use * from '/sem.dbml'\nTable t {\n id int [pk]\n}\n`],
  ['/main.dbml', `use { shared } from '/sem.dbml'\nTable t {\n id int [pk]\n}\n`],
];
for (const [main, src] of tries) {
  const p = new Parser();
  p.setDbmlSource(main, src);
  p.setDbmlSource('/sem.dbml', `Table shared {\n id int [pk]\n  v varchar(20)\n}\n`);
  try {
    const db = p.parseDbmlProject(main);
    const j = JSON.parse(ModelExporter.export(db, 'json', { isNormalized: false }));
    console.log('OK  ', JSON.stringify(src.split('\n')[0]), '-> tables:', j.schemas[0].tables.map(t => t.name).join(','));
  } catch (e) { console.log('FAIL', JSON.stringify(src.split('\n')[0]), JSON.stringify((e.diags||[]).map(d=>d.message)).slice(0,200)); }
}
