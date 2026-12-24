import assert from "node:assert/strict";
import test from "node:test";
import { formatDbml } from "../../web/src/dsl-lang/format.ts";

test("格式化：CRLF/行尾空白/块缩进/空行", () => {
  const src = "Table t{\r\nid int [pk]   \r\n\r\n\r\n  name varchar(32)\r\n  }\r\n";
  const got = formatDbml(src);
  assert.equal(got, "Table t {\n  id int [pk]\n\n  name varchar(32)\n}\n");
});

test("格式化：引号、行注释与 metadata 内容不被破坏", () => {
  const src = [
    "Table t {",
    "id int [pk, note: 'a  b { }  c'] // 行内  注释 保留",
    "name varchar(32) [definition: \"客户   名称\"]",
    "}",
  ].join("\n");
  const got = formatDbml(src);
  assert.equal(
    got,
    [
      "Table t {",
      "  id int [pk, note: 'a  b { }  c'] // 行内  注释 保留",
      "  name varchar(32) [definition: \"客户   名称\"]",
      "}",
      "",
    ].join("\n")
  );
});

test("格式化：多行 Note 原样保留", () => {
  const note = [
    "Table t {",
    "  id int",
    "  Note: '''",
    "    第一行   保留",
    "      { 不参与缩进 }",
    "  '''",
    "}",
  ].join("\n");
  const got = formatDbml(note);
  assert.equal(got, note + "\n");
});

test("格式化：跨行属性块缩进", () => {
  const src = [
    "Table t {",
    "id int [",
    "pk,",
    "note: 'x'",
    "]",
    "}",
  ].join("\n");
  assert.equal(
    formatDbml(src),
    ["Table t {", "  id int [", "    pk,", "    note: 'x'", "  ]", "}", ""].join("\n")
  );
});

test("格式化：幂等", () => {
  const src = [
    "// 契约注释",
    "use * from './a.dbml'",
    "",
    "Table a {",
    "  id int [pk]",
    "  Note: '单行'",
    "}",
    "",
    "Ref: a.id < b.a_id",
  ].join("\n");
  const once = formatDbml(src);
  assert.equal(formatDbml(once), once);
});

test("格式化：块注释内部原样保留", () => {
  const src = "/* 块注释\n   { 保留  } 缩进\n*/\nTable t {\nid int\n}\n";
  const got = formatDbml(src);
  assert.equal(got, "/* 块注释\n   { 保留  } 缩进\n*/\nTable t {\n  id int\n}\n");
});
