import { Parser } from '@dbml/core';
const parser = new Parser();
const cases = {
  groupAfter: 'Table t {\n  id int [pk]\n}\nTableGroup g {\n  tables: [t]\n}\n',
  groupList: 'Table t {\n  id int [pk]\n}\nTableGroup g {\n  t\n}\n',
  groupSchema: 'Table s.t {\n  id int [pk]\n}\nTableGroup g {\n  tables: [s.t]\n}\n',
  badSyntax: 'Table t {\n  id int [pk]\n  name varchar( [not null]\n}\n',
  unknownTableSetting: 'Table t [unknownThing] {\n  id int [pk]\n}\n',
  refNamed: 'Table a {\n  id int [pk]\n}\nTable b {\n  a_id int [ref: > a.id]\n}\n',
  compositePk: 'Table a {\n  x int\n  y int\n\n  indexes {\n    (x, y) [pk]\n  }\n}\n',
  uniqueComposite: 'Table a {\n  x int\n  y int\n\n  indexes {\n    (x, y) [unique]\n  }\n}\n',
};
for (const [name, src] of Object.entries(cases)) {
  try {
    parser.parse(src, 'dbmlv2');
    console.log(`OK    ${name}`);
  } catch (e) {
    console.log(`FAIL  ${name}: keys=${Object.keys(e||{}).join('|')} name=${e?.name} msg=${String(e?.message).slice(0,150)}`);
    if (e?.diagnostics) console.log('      diag:', JSON.stringify(e.diagnostics).slice(0, 500));
  }
}
