/**
 * M4 DDL emitter 契约测试（A2 + §11.2 F4）。
 *
 * 钉住三件事：
 *   1. **F4（M0 实测缺口）**：`definition` 必须进 `COMMENT`；原生 `note` 与 definition 两者都保留；
 *      且原生导出前的 note 回写**必须复位**（不能污染同一 database 的后续 json/其它方言导出）。
 *   2. **duckdb / trino 的 golden**（emit-from-model，D25）：不是「能跑就算」，而是逐字节钉住，
 *      方言差异（identity→SEQUENCE、enum→VARCHAR、PK/FK/UNIQUE/INDEX 不落地）才有回归网。
 *   3. **trino 黑名单**（A2）：无 PK/FK/UNIQUE/ENUM/INDEX/nextval，且**无 `WITH (`**（D32）。
 *
 * golden 更新：UPDATE_GOLDEN=1 node --test "tests/ddl/*.test.ts"
 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { collectSources, parseModel } from "../../src/dsl/parse.ts";
import type { ParsedModel } from "../../src/dsl/parse.ts";
import { normalizeTypes } from "../../src/dsl/normalize-types.ts";
import { emitAllDdl, emitDdl } from "../../src/ddl/index.ts";
import { trinoLogicalConstraints, renderTrinoLogicalConstraints } from "../../src/ddl/trino.ts";
import { lower } from "../../src/lowering/index.ts";
import { matchGolden } from "./golden.ts";

const CRM = "models/crm/source.dbml";
const FULL = "tests/ddl/model/golden-full.dbml";

function parse(entry: string): ParsedModel {
  const parsed = parseModel(collectSources(entry), entry);
  assert.equal(parsed.ok, true, parsed.findings.map((f) => `${f.code} ${f.message}`).join("\n"));
  if (parsed.database) normalizeTypes(parsed.database, parsed.json);
  return parsed;
}

/** trino 一期不允许出现的构造（A2 黑名单 + D32 的 WITH） */
const TRINO_BLACKLIST: readonly { re: RegExp; what: string }[] = [
  { re: /\bPRIMARY\s+KEY\b/i, what: "PRIMARY KEY" },
  { re: /\bFOREIGN\s+KEY\b/i, what: "FOREIGN KEY" },
  { re: /\bREFERENCES\b/i, what: "REFERENCES" },
  { re: /\bUNIQUE\b/i, what: "UNIQUE" },
  { re: /\bENUM\b/i, what: "ENUM" },
  { re: /\bCREATE\s+INDEX\b/i, what: "CREATE INDEX" },
  { re: /\bnextval\b/i, what: "nextval" },
  { re: /\bSEQUENCE\b/i, what: "SEQUENCE" },
  { re: /\bWITH\s*\(/i, what: "WITH (" },
];

describe("A2 · trino：降级为逻辑约束（无 PK/FK/UNIQUE/ENUM/INDEX/nextval/WITH）", () => {
  for (const entry of [CRM, FULL]) {
    it(`${entry} 不含任何非法构造`, () => {
      const text = emitDdl(parse(entry), "trino").text;
      for (const b of TRINO_BLACKLIST) assert.doesNotMatch(text, b.re, `${entry} 的 trino DDL 出现了 ${b.what}`);
    });
  }

  it("逻辑约束清单不丢构造：PK/FK/UNIQUE/ENUM 都在（金标语的每一类都覆盖到）", () => {
    const records = trinoLogicalConstraints(lower(parse(FULL).json!));
    const kinds = new Set(records.map((r) => r.kind));
    for (const k of ["primary_key", "foreign_key", "unique", "enum", "index", "identity"])
      assert.ok(kinds.has(k as never), `逻辑约束清单缺 ${k}（kinds=${[...kinds].sort().join(",")}）`);
    assert.match(renderTrinoLogicalConstraints(records), /目标连接器：memory/);
  });

  it("逻辑约束清单确定性（同输入双跑字节一致，A1）", () => {
    const a = renderTrinoLogicalConstraints(trinoLogicalConstraints(lower(parse(FULL).json!)));
    const b = renderTrinoLogicalConstraints(trinoLogicalConstraints(lower(parse(FULL).json!)));
    assert.equal(a, b);
  });
});

describe("A2 · duckdb：identity 改写 + 保留型约束", () => {
  const r = emitDdl(parse(FULL), "duckdb");

  it("increment → CREATE SEQUENCE + DEFAULT nextval()（无 SERIAL/IDENTITY）", () => {
    assert.match(r.text, /CREATE SEQUENCE "customer_id_seq" START 1;/);
    assert.match(r.text, /"id" BIGINT DEFAULT nextval\('customer_id_seq'\)/);
    assert.doesNotMatch(r.text, /SERIAL|IDENTITY|AUTO_INCREMENT/i);
  });

  it("PK/复合 PK/UNIQUE/INDEX/FK/ENUM/COMMENT 全部保留", () => {
    assert.match(r.text, /CREATE TYPE "order_status" AS ENUM \('created', 'paid', 'closed'\);/);
    assert.match(r.text, /"status" "order_status" DEFAULT 'created' NOT NULL/);
    assert.match(r.text, /PRIMARY KEY \("id"\)/);
    assert.match(r.text, /PRIMARY KEY \("customer_id", "seq_no"\)/);
    assert.match(r.text, /UNIQUE \("tenant_id", "code"\)/);
    assert.match(r.text, /CREATE INDEX "ix_status" ON "customer" \("status"\);/);
    assert.match(r.text, /FOREIGN KEY \("customer_id"\) REFERENCES "customer" \("id"\)/);
    assert.match(r.text, /COMMENT ON COLUMN "customer"\."code" IS '原生注释 \| 客户编码';/);
  });

  it("degraded 记录里 increment 是 rewritten（不是 dropped）", () => {
    const identity = r.degraded.filter((d) => d.kind === "identity");
    assert.deepEqual(identity.map((d) => `${d.table}.${d.columns.join(",")}:${d.action}`), ["customer.id:rewritten"]);
  });
});

describe("F4 · definition 必须进 COMMENT（§11.2）", () => {
  const parsed = parse(FULL);
  interface TableLike { name: string; note?: string | null; fields: { name: string; note?: string | null }[] }
  const tables = (): TableLike[] =>
    (parsed.database as unknown as { schemas: { tables: TableLike[] }[] }).schemas[0]!.tables;
  const table = () => tables().find((t) => t.name === "customer")!;
  const field = () => table().fields.find((f) => f.name === "code")!;

  for (const dialect of ["mysql", "oracle", "postgres"] as const) {
    it(`${dialect}：definition 进 COMMENT，原生 note 同时保留`, () => {
      const text = emitDdl(parsed, dialect).text;
      assert.match(text, /原生注释 \| 客户编码/, `${dialect} 的 COMMENT 丢了 note/definition`);
      assert.match(text, /客户代理主键（无业务含义）/, `${dialect} 的列注释丢了 definition`);
    });
  }

  it("note 回写会复位：同一 database 再导 json / 另一方言不受污染", () => {
    const before = JSON.stringify(parsed.json);
    emitDdl(parsed, "mysql");
    assert.equal(field().note, "原生注释", "导出后必须复位原生 note");
    const again = emitDdl(parsed, "mysql").text;
    assert.equal(again, emitDdl(parsed, "mysql").text, "回写+复位不改变同输入导出结果（幂等）");
    assert.equal(JSON.stringify(parsed.json), before, "模型 JSON 不得被 DDL 导出改写");
  });

  it("没有 definition 也没有 note 的列不出 COMMENT（不造空注释）", () => {
    const text = emitDdl(parsed, "mysql").text;
    assert.doesNotMatch(text, /`tenant_id`[^\n]*COMMENT/, "tenant_id 无 note/definition，不该有 COMMENT");
  });
});

describe("A1 · 五方言双跑字节一致（emit 侧）", () => {
  for (const entry of [CRM, FULL]) {
    it(`${entry} × 5 方言`, () => {
      const a = emitAllDdl(parse(entry)).map((r) => `${r.dialect}\0${r.text}`).join("\0");
      const b = emitAllDdl(parse(entry)).map((r) => `${r.dialect}\0${r.text}`).join("\0");
      assert.equal(a, b);
    });
  }
});

describe("lowering · 确定性 + 固定键序", () => {
  it("同一模型两次 lower 的 JSON 字节一致", () => {
    const model = parse(FULL).json!;
    assert.equal(JSON.stringify(lower(model)), JSON.stringify(lower(model)));
  });

  it("列/表/外键对象的键序固定（下游 JSON 比对可比）", () => {
    const physical = lower(parse(FULL).json!);
    assert.deepEqual(Object.keys(physical), ["tables", "enums", "foreignKeys"]);
    assert.deepEqual(Object.keys(physical.tables[0]!), ["schema", "name", "columns", "primaryKey", "uniques", "indexes", "comment"]);
    const COLUMN_KEY_ORDER = [
      "name", "typeName", "args", "declaredType", "notNull", "increment", "unique", "default", "enumValues", "comment",
    ];
    for (const c of physical.tables.flatMap((t) => t.columns)) {
      const keys = Object.keys(c);
      assert.deepEqual(keys, COLUMN_KEY_ORDER.filter((k) => keys.includes(k)), `列 ${c.name} 的键序不固定`);
    }
    assert.deepEqual(Object.keys(physical.foreignKeys[0]!), ["schema", "table", "columns", "refSchema", "refTable", "refColumns"]);
  });

  it("复合 PK 从 indexes 块读出（不在 field.pk 上，实测契约）", () => {
    const physical = lower(parse(FULL).json!);
    const item = physical.tables.find((t) => t.name === "order_item")!;
    assert.deepEqual(item.primaryKey, ["customer_id", "seq_no"]);
    assert.deepEqual(item.columns.filter((c) => c.unique).map((c) => c.name), [], "复合 PK 不映射成列级 unique");
  });

  it("F9：类型参数与基类型分开（varchar(32) → varchar + 32）", () => {
    const physical = lower(parse(FULL).json!);
    const code = physical.tables.find((t) => t.name === "customer")!.columns.find((c) => c.name === "code")!;
    assert.equal(code.typeName, "varchar");
    assert.equal(code.args, "32");
    assert.equal(code.declaredType, "varchar(32)");
  });

  it("枚举列的 enumValues 来自模型里的 Enum 声明（不是靠命名猜测）", () => {
    const physical = lower(parse(FULL).json!);
    const status = physical.tables.find((t) => t.name === "customer")!.columns.find((c) => c.name === "status")!;
    assert.deepEqual(status.enumValues, ["created", "paid", "closed"]);
  });
});

describe("golden（emit-from-model 的逐字节快照）", () => {
  it("crm · duckdb", () => {
    matchGolden("duckdb-crm.sql", emitDdl(parse(CRM), "duckdb").text);
  });
  it("crm · trino", () => {
    matchGolden("trino-crm.sql", emitDdl(parse(CRM), "trino").text);
  });
  it("golden-full · duckdb", () => {
    matchGolden("duckdb-golden-full.sql", emitDdl(parse(FULL), "duckdb").text);
  });
  it("golden-full · trino", () => {
    matchGolden("trino-golden-full.sql", emitDdl(parse(FULL), "trino").text);
  });
  it("golden-full · trino 逻辑约束清单", () => {
    matchGolden(
      "trino-logical-constraints.txt",
      renderTrinoLogicalConstraints(trinoLogicalConstraints(lower(parse(FULL).json!)))
    );
  });
});

describe("golden 文件本身可读（防止空文件混过比对）", () => {
  it("每份 golden 都非空且不含时间戳", () => {
    for (const name of ["duckdb-crm.sql", "trino-crm.sql", "duckdb-golden-full.sql", "trino-golden-full.sql"]) {
      const text = readFileSync(new URL(`./golden/${name}`, import.meta.url), "utf8");
      assert.ok(text.trim().length > 0, `${name} 为空`);
      assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, `${name} 含时间戳（A1 违规）`);
    }
  });
});
