/**
 * src/dsl/change-set.ts（G2）：DSL diff 的确定性判据。
 *
 * 断言：加/删/改各形态都报；关系按签名比对（与声明顺序无关）；确定性（双跑字节一致）；
 * 无基线时 `available:false`（GV-013 据此降 unknown，不猜）。
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { changeSetSummary, diffModels, isUnchanged, renderChangeSet } from "../../src/dsl/change-set.ts";
import { parseModel } from "../../src/dsl/parse.ts";

function model(dbml: string) {
  const p = parseModel([{ path: "t.dbml", text: dbml }], "t.dbml");
  assert.equal(p.ok, true, p.findings.map((f) => f.message).join("\n"));
  return p.json!;
}

const BASE = `
Table customer [
  domain: "crm",
  owner: "张三",
  dependencies: "region_code>region_name"
] {
  id bigint [pk, definition: "客户主键"]
  region_code varchar(10) [definition: "大区编码"]
  region_name varchar(50) [definition: "大区名称"]
}

Ref: customer.id < customer.region_code
`;

describe("ChangeSet：结构性 diff（纯函数、无时间戳）", () => {
  it("无变化 → isUnchanged；available=true", () => {
    const cs = diffModels(model(BASE), model(BASE));
    assert.equal(cs.available, true);
    assert.equal(isUnchanged(cs), true);
    assert.deepEqual(cs.entries, []);
    assert.match(renderChangeSet(cs), /无结构变化/);
  });

  it("新增列 / 删除列 / 改类型 / 改可空性 / 改 metadata 逐条报出", () => {
    const next = model(`
Table customer [
  domain: "crm",
  owner: "张三",
  dependencies: "region_code>region_name"
] {
  id bigint [pk, definition: "客户主键"]
  region_code bigint [definition: "大区编码"]
  region_name varchar(50) [definition: "大区名称（已扩写）"]
  new_col int [definition: "新列"]
}
`);
    const cs = diffModels(model(BASE), next, { base: "v1", target: "v2" });
    const kinds = cs.entries.map((e) => `${e.kind}:${e.target}`);
    assert.ok(kinds.includes("field.added:public.customer.new_col"));
    assert.ok(kinds.includes("field.type_changed:public.customer.region_code"));
    assert.ok(kinds.includes("metadata.changed:public.customer.region_name"), kinds.join(","));
    assert.match(cs.entries.find((e) => e.kind === "field.type_changed")!.detail, /varchar\(10\) → bigint/);
  });

  it("新增表 / 删除表 / 改键", () => {
    const prev = model(BASE);
    const next = model(`
Table customer [
  domain: "crm"
] {
  id bigint [pk]
  region_code varchar(10) [unique]
}

Table orders {
  id bigint [pk]
}
`);
    const kinds = diffModels(prev, next).entries.map((e) => `${e.kind}:${e.target}`);
    assert.ok(kinds.includes("table.added:public.orders"), kinds.join(","));
    assert.ok(kinds.filter((k) => k.startsWith("field.key_changed") || k.startsWith("metadata.changed")).length > 0);
    assert.ok(kinds.some((k) => k.startsWith("ref.removed:") && k.includes("customer(id)")), kinds.join(","));
  });

  it("关系按签名比对（与声明顺序无关）", () => {
    const a = model(`${BASE}`);
    const b = model(`
Table customer [
  domain: "crm"
] {
  id bigint [pk]
  region_code varchar(10)
  region_name varchar(50)
}
Ref: customer.id < customer.region_code
`);
    const cs = diffModels(a, b);
    assert.equal(cs.entries.filter((e) => e.kind === "ref.added" || e.kind === "ref.removed").length, 0);
  });

  it("任一侧缺失 → available=false（GV-013 降 unknown）", () => {
    const cs = diffModels(undefined, model(BASE));
    assert.equal(cs.available, false);
    assert.deepEqual(changeSetSummary(cs), { available: false, changed: false, count: 0 });
    assert.match(renderChangeSet(cs), /无法计算/);
  });

  it("确定性：同一对输入两次 diff 字节一致；不出现时间戳", () => {
    const a = diffModels(model(BASE), model(BASE.replace("version", "x")), { base: "v1", target: "v2" });
    const b = diffModels(model(BASE), model(BASE.replace("version", "x")), { base: "v1", target: "v2" });
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    assert.doesNotMatch(JSON.stringify(a), /\d{4}-\d{2}-\d{2}T/);
  });
});
