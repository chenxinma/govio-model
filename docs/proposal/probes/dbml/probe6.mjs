import { Parser, ModelExporter } from '@dbml/core';
const specs = ["use * from './sem.dbml'", "use * from './sem'", "use * from 'sem.dbml'", "use * from './sub/sem.dbml'"];
for (const first of specs) {
  const p = new Parser();
  p.setDbmlSource('/main.dbml', `${first}\nTable t {\n id int [pk]\n}\n`);
  p.setDbmlSource('/sem.dbml', `Table shared {\n id int [pk]\n}\n`);
  p.setDbmlSource('/sub/sem.dbml', `Table shared2 {\n id int [pk]\n}\n`);
  try {
    const db = p.parseDbmlProject('/main.dbml');
    const j = JSON.parse(ModelExporter.export(db, 'json', { isNormalized: false }));
    console.log('OK  ', first, '-> tables:', j.schemas[0].tables.map(t => t.name).join(','));
  } catch (e) { console.log('FAIL', first, JSON.stringify((e.diags||[]).map(d=>d.message)).slice(0,140)); }
}
