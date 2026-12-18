import { Parser } from '@dbml/core';
const parser = new Parser();
const cases = {
  minimal: 'Table t {\n  id int [pk]\n}\n',
  withGroup: 'TableGroup g {\n  tables: [t]\n}\nTable t {\n  id int [pk]\n}\n',
  customTable: 'Table t [layer: "vault", kind: "hub"] {\n  id int [pk]\n}\n',
  customCol: 'Table t {\n  id int [pk, bk: true]\n}\n',
  note: 'Table t {\n  id int [pk]\n\n  Note: \'hello\'\n}\n',
  metadata: "Metadata Column t.id {\n  metric_code: 'm_x'\n}\nTable t {\n  id int [pk]\n}\n",
  enumNote: "Enum s {\n  a\n  b [note: 'x']\n}\nTable t {\n  id int [pk]\n  s s\n}\n",
};
for (const [name, src] of Object.entries(cases)) {
  try {
    parser.parse(src, 'dbmlv2');
    console.log(`OK    ${name}`);
  } catch (e) {
    const diag = e?.diagnostics ? JSON.stringify(e.diagnostics).slice(0, 400) : '';
    console.log(`FAIL  ${name}: ${e?.constructor?.name} msg=${String(e?.message).slice(0,200)} ${diag}`);
  }
}
