// src/dsl/render.ts 单元测试 —— Agent 工具链写入半边的确定性判据。
//
// 核心契约：render → parse → model JSON 与规格语义一致（round-trip）；
// upsert/remove/patch 对文本的改写确定且可再 parse（diags 回喂的前提）。
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { parseSingle } from "../../src/dsl/parse.ts";
import {
  findTableBlock, patchFieldMetadata, patchTableMetadata, renderMetaValue, renderRefLine,
  renderTableBlock, removeTableBlock, tableFromJson, upsertRefLine, upsertTableBlock,
  type TableSpec,
} from "../../src/dsl/render.ts";

const SPEC: TableSpec = {
  name: "orders",
  metadata: {
    domain: "order",          // 故意乱序：渲染必须归一到规范键序
    kind: "entity",
    layer: "source",
    owner: "王五",
  },
  fields: [
    { name: "id", type: "bigint", pk: true, increment: true, metadata: { definition: "订单代理主键", term_id: "T_ORDER_ID" } },
    { name: "customer_id", type: "bigint", notNull: true, metadata: { definition: "下单客户", term_id: "T_CUST_CODE" } },
    { name: "amount", type: "decimal(18,2)", metadata: { definition: "订单金额" } },
    { name: "plain_col", type: "int" },
  ],
  note: "订单主表（贴源 3NF）",
};

describe("renderTableBlock：确定性渲染", () => {
  it("metadata 键序 = 治理规范序（domain/kind/layer/owner 按 META_ORDER，不按输入序）", () => {
    const block = renderTableBlock(SPEC);
    const iDomain = block.indexOf("domain:");
    const iKind = block.indexOf("kind:");
    const iLayer = block.indexOf("layer:");
    const iOwner = block.indexOf("owner:");
    // META_ORDER = layer → kind → domain → …（与样例工程书写习惯一致）
    assert.ok(iLayer < iKind && iKind < iDomain && iDomain < iOwner, `键序错乱：${block}`);
  });

  it("同输入两次渲染字节一致（A1）", () => {
    assert.equal(renderTableBlock(SPEC), renderTableBlock(SPEC));
  });

  it("结构键序固定：pk → increment → not null → unique → metadata 字母序", () => {
    const block = renderTableBlock(SPEC);
    const idLine = block.split("\n").find((l) => l.includes("id bigint"))!;
    assert.match(idLine, /\[pk, increment, definition: "订单代理主键", term_id: "T_ORDER_ID"\]/);
    const amountLine = block.split("\n").find((l) => l.includes("amount"))!;
    assert.match(amountLine, /decimal\(18,2\) \[definition: "订单金额"\]/);
    const plainLine = block.split("\n").find((l) => l.includes("plain_col"))!;
    assert.equal(plainLine.trim(), "plain_col int", "无 metadata 字段不带空括号");
  });

  it("字符串值转义：双引号与反斜杠", () => {
    assert.equal(renderMetaValue('a"b\\c'), '"a\\"b\\\\c"');
    assert.equal(renderMetaValue(3), "3");
    assert.equal(renderMetaValue(true), "true");
  });
});

describe("round-trip：render → parse → model JSON 语义一致", () => {
  const text = `${renderTableBlock(SPEC)}\n`;
  const parsed = parseSingle("mem.dbml", text);

  it("parse 成功且零 findings", () => {
    assert.equal(parsed.ok, true, parsed.findings.map((f) => f.message).join("\n"));
  });

  it("表名 / 字段名 / 类型 / 结构键 / metadata / Note 全部还原", () => {
    const t = tableFromJson(parsed.json!, "orders");
    assert.ok(t);
    assert.equal(t!.metadata?.layer?.value, "source");
    assert.equal(t!.metadata?.domain?.value, "order");
    assert.equal(t!.metadata?.owner?.value, "王五");
    assert.equal(t!.note, "订单主表（贴源 3NF）");
    const fields = t!.fields ?? [];
    assert.deepEqual(fields.map((f) => f.name), ["id", "customer_id", "amount", "plain_col"]);
    assert.equal(fields[0]?.pk, true);
    assert.equal(fields[0]?.increment, true);
    assert.equal(fields[1]?.not_null, true);
    // 实测形状（A6）：type_name 含参数原文，args 单独存参数；baseType() 剔参数后再比对白名单
    assert.equal(fields[2]?.type?.type_name, "decimal(18,2)");
    assert.equal(fields[2]?.type?.args, "18,2");
    assert.equal(fields[0]?.metadata?.term_id?.value, "T_ORDER_ID");
    assert.equal(fields[0]?.metadata?.definition?.type, "string");
  });

  it("转义值 round-trip 无损", () => {
    const spec: TableSpec = { name: "esc", fields: [{ name: "a", type: "int", metadata: { definition: '含"引号"与\\反斜杠' } }] };
    const p = parseSingle("mem.dbml", `${renderTableBlock(spec)}\n`);
    assert.equal(p.ok, true);
    assert.equal(tableFromJson(p.json!, "esc")?.fields?.[0]?.metadata?.definition?.value, '含"引号"与\\反斜杠');
  });
});

describe("upsert / remove / patch：文本合并确定", () => {
  const base = [
    "use * from './crm.dbml'",
    "",
    "Table customer [",
    '  domain: "crm"',
    "] {",
    "  id bigint [pk]",
    "  name varchar(64) [definition: \"客户名\"]",
    "}",
    "",
    "Ref: customer.id < orders.customer_id",
    "",
  ].join("\n");

  it("upsert 已有表 = 整块替换（旧块消失，新块在位）", () => {
    const r1 = upsertTableBlock(base, SPEC);
    assert.equal(r1.created, true, "base 里没有 orders，应追加");
    const r2 = upsertTableBlock(r1.text, { ...SPEC, note: "订单主表（改）" });
    assert.equal(r2.created, false, "已存在应整块替换");
    assert.ok(r2.text.includes("订单主表（改）"), "新块应入位");
    assert.ok(!r2.text.includes("订单主表（贴源 3NF）"), "旧块应被替换掉");
    assert.equal(findTableBlock(r2.text, "orders") !== null, true);
    // 替换后仍可 parse（ref 指向的表存在）
    const p = parseSingle("mem.dbml", r2.text.replace("use * from './crm.dbml'", ""));
    assert.equal(p.ok, true, p.findings.map((f) => f.message).join("\n"));
  });

  it("upsert 新表 = 追加；再 upsert 同表 = 替换（幂等于两次渲染）", () => {
    const r1 = upsertTableBlock(base, SPEC);
    assert.equal(r1.created, true);
    const r2 = upsertTableBlock(r1.text, SPEC);
    assert.equal(r2.created, false);
    assert.equal(r2.text, r1.text, "二次 upsert 不应改变文本");
  });

  it("remove 删块并顺带删提及该表的 Ref 行", () => {
    const withOrders = upsertTableBlock(base, SPEC).text;
    const r = removeTableBlock(withOrders, "orders");
    assert.equal(r.removed, true);
    assert.equal(r.refsRemoved, 1, "Ref: customer.id < orders.customer_id 应被删");
    assert.ok(!r.text.includes("Ref:"));
    assert.equal(findTableBlock(r.text, "orders"), null);
  });

  it("remove 不存在的表 = removed:false，文本不变", () => {
    const r = removeTableBlock(base, "nope");
    assert.equal(r.removed, false);
    assert.equal(r.text, base);
  });

  it("patchTableMetadata：改值 + 新增键，键序仍规范", () => {
    const r = patchTableMetadata(base, "customer", "owner", "张三");
    assert.equal(r.ok, true);
    assert.ok(r.text.includes('owner: "张三"'));
    assert.ok(r.text.indexOf("domain:") < r.text.indexOf("owner:"));
    const p = parseSingle("mem.dbml", r.text.replace("use * from './crm.dbml'", "").replace("Ref: customer.id < orders.customer_id", ""));
    assert.equal(p.ok, true, p.findings.map((f) => f.message).join("\n"));
    assert.equal(tableFromJson(p.json!, "customer")?.metadata?.owner?.value, "张三");
  });

  it("patchFieldMetadata：改字段 metadata，结构键保留", () => {
    const r = patchFieldMetadata(base, "customer", "name", "term_id", "T_CUST_NAME");
    assert.equal(r.ok, true);
    assert.ok(r.text.includes('name varchar(64) [definition: "客户名", term_id: "T_CUST_NAME"]'));
    const p = parseSingle("mem.dbml", r.text.replace("use * from './crm.dbml'", "").replace("Ref: customer.id < orders.customer_id", ""));
    assert.equal(p.ok, true, p.findings.map((f) => f.message).join("\n"));
  });

  it("patch 不存在的表/字段 = ok:false + 可行动 error（不静默）", () => {
    const r1 = patchTableMetadata(base, "nope", "owner", "x");
    assert.equal(r1.ok, false);
    assert.match(r1.error ?? "", /不存在/);
    const r2 = patchFieldMetadata(base, "customer", "nope", "owner", "x");
    assert.equal(r2.ok, false);
    assert.match(r2.error ?? "", /不存在字段/);
  });

  it("upsertRefLine：同形已存在不重复追加；异形追加", () => {
    const spec = { from: { table: "customer", field: "id" }, to: { table: "orders", field: "customer_id" } };
    const r1 = upsertRefLine(base, spec);
    assert.equal(r1.created, false, "base 里已有同形 Ref");
    const r2 = upsertRefLine(base, { ...spec, relation: "-" });
    assert.equal(r2.created, true);
    assert.equal(renderRefLine(spec), "Ref: customer.id < orders.customer_id");
  });
});

describe("复合键 Ref", () => {
  const spec = {
    from: { table: "bill_revenue_detail", fields: ["bill_period", "comp_no", "org_code", "dept_no"] },
    to: { table: "bill_revenue_header", fields: ["bill_period", "src", "comp_no", "org_code", "dept_no"] },
    relation: ">" as const,
  };

  it("左右端点都按原文渲染为多列括号", () => {
    assert.equal(
      renderRefLine(spec),
      "Ref: bill_revenue_detail.(bill_period, comp_no, org_code, dept_no) > bill_revenue_header.(bill_period, src, comp_no, org_code, dept_no)"
    );
  });

  it("逗号空格不同也视为同一 Ref，不重复追加", () => {
    const existing = "Ref: bill_revenue_detail.(bill_period,comp_no,org_code,dept_no) > bill_revenue_header.(bill_period,src,comp_no,org_code,dept_no)\n";
    assert.equal(upsertRefLine(existing, spec).created, false);
  });

  it("等列复合关系可解析，用户给出的四对五保留 DSL-5007 边界", () => {
    const tables = [
      "Table bill_revenue_detail {\n  bill_period varchar\n  comp_no varchar\n  org_code varchar\n  dept_no varchar\n}",
      "Table bill_revenue_header {\n  bill_period varchar\n  src varchar\n  comp_no varchar\n  org_code varchar\n  dept_no varchar\n}",
    ].join("\n\n");
    const unequal = parseSingle("composite.dbml", `${tables}\n${renderRefLine(spec)}\n`);
    assert.equal(unequal.ok, false);
    assert.ok(unequal.findings.some((f) => f.code === "DSL-5007"));

    const equalSpec = { ...spec, to: { table: "bill_revenue_header", fields: ["bill_period", "comp_no", "org_code", "dept_no"] } };
    const equal = parseSingle("composite.dbml", `${tables}\n${renderRefLine(equalSpec)}\n`);
    assert.equal(equal.ok, true, equal.findings.map((f) => f.message).join("\n"));
    const ref = equal.json?.schemas?.flatMap((s) => s.refs ?? [])[0];
    assert.deepEqual(ref?.endpoints?.map((e) => e.fieldNames), [
      ["bill_period", "comp_no", "org_code", "dept_no"],
      ["bill_period", "comp_no", "org_code", "dept_no"],
    ]);
  });
});