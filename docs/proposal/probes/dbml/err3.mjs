import { Parser } from '@dbml/core';
const parser = new Parser();
try { parser.parse('Table t {\n  id int [pk]\n  name varchar( [not null]\n}\n', 'dbmlv2'); }
catch (e) {
  const d = e.diags;
  console.log('diags type:', Array.isArray(d) ? 'array len ' + d.length : typeof d);
  console.log(JSON.stringify(d, null, 1)?.slice(0, 1500));
  if (Array.isArray(d) && d[0]) console.log('first diag keys:', Object.keys(d[0]).join('|'), 'proto:', Object.getOwnPropertyNames(Object.getPrototypeOf(d[0])).join('|'));
}
