import assert from "node:assert/strict";
import test from "node:test";
import { applyDslOp, type DslOp } from "../../src/dsl/render.ts";

test("applyDslOp：同一旧版本上的多个 upsert 提案依次应用不互相覆盖", () => {
  const base = "Table seed {\n  id int [pk]\n}\n";
  const p1: DslOp = { kind: "upsert_table", table: { name: "goods", fields: [{ name: "id", type: "int", pk: true }] } };
  const p2: DslOp = { kind: "upsert_table", table: { name: "maker", fields: [{ name: "id", type: "int", pk: true }] } };
  const r1 = applyDslOp(base, p1);
  assert.ok(r1.ok);
  const r2 = applyDslOp(r1.text, p2);
  assert.ok(r2.ok);
  assert.match(r2.text, /Table seed/);
  assert.match(r2.text, /Table goods/);
  assert.match(r2.text, /Table maker/);
});

test("applyDslOp：metadata 与删除作用于当前 buffer", () => {
  const base = "Table goods {\n  id int [pk]\n}\n\nTable maker {\n  id int [pk]\n}\n";
  const meta: DslOp = { kind: "set_metadata", target: "table", table: "goods", key: "definition", value: "商品" };
  const r1 = applyDslOp(base, meta);
  assert.ok(r1.ok);
  const del: DslOp = { kind: "remove_table", table: "maker" };
  const r2 = applyDslOp(r1.text, del);
  assert.ok(r2.ok);
  assert.match(r2.text, /definition: "商品"/);
  assert.doesNotMatch(r2.text, /Table maker/);
});

test("applyDslOp：删除不存在的表返回错误而不是改写文本", () => {
  const r = applyDslOp("Table a {\n  id int\n}\n", { kind: "remove_table", table: "missing" });
  assert.equal(r.ok, false);
});
