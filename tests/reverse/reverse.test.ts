/**
 * 逆向流水线单测（A3 的单元层）：`observe info` → 元数据 → import → 归一 → 出节点。
 *
 * 全部跑 **stub govio-cli**（tests/fixtures/reverse/govio-cli-stub.mjs），不连数据库、不读凭据、不联网。
 * 夹具数据模拟 MySQL 风格（全大写列名、大写类型），因此这里同时钉住两条实测契约：
 *   · `information_schema` 的列名大小写随库而变 → 解析必须大小写不敏感（`lowerRow`）；
 *   · 源库报的大写类型必须归一（R1）并留前后值（RV-004）。
 */
import { strict as assert } from "node:assert";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { nodeScriptRunner, parseCliJson } from "../../src/reverse/cli.ts";
import {
  createTableSql, injectRefEvidence, parseForeignKeys, reverseSource, typeOf,
} from "../../src/reverse/pipeline.ts";
import type { ReverseResult } from "../../src/reverse/pipeline.ts";
import { buildPositions } from "../../src/dsl/positions.ts";
import { parseSingle } from "../../src/dsl/parse.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const STUB = join(ROOT, "tests/fixtures/reverse/govio-cli-stub.mjs");
const runner = nodeScriptRunner(STUB);

const run = (over: Partial<Parameters<typeof reverseSource>[0]> = {}): ReverseResult =>
  reverseSource({ runner, datasource: "shop", schema: "sales", tables: ["customers", "orders"], ...over });

describe("govio-cli 输出解析（实测形状，M6 探针）", () => {
  it("observe * 直接是 JSON；query 前面有一行 Result output 通知行", () => {
    assert.deepEqual(parseCliJson('["shop","finpt"]'), ["shop", "finpt"]);
    assert.deepEqual(
      parseCliJson('Result output: .govio/x.json rows: 2 columns: ["n"]\n[{"n":1},{"n":2}]'),
      [{ n: 1 }, { n: 2 }]
    );
    assert.equal(parseCliJson("not json at all"), undefined);
  });

  it("typeOf 保留类型参数（F9：参数是类型名的一部分）", () => {
    const varchar = typeOf({ data_type: "VARCHAR", character_maximum_length: "32", numeric_precision: null, numeric_scale: null });
    assert.equal(varchar, "VARCHAR(32)");
    const dec = typeOf({ data_type: "DECIMAL", character_maximum_length: null, numeric_precision: "18", numeric_scale: "2" });
    assert.equal(dec, "DECIMAL(18,2)");
    // bigint 不能被拼成 bigint(19,0)（那不是合法类型）
    assert.equal(typeOf({ data_type: "BIGINT", numeric_precision: "19", numeric_scale: "0" }), "BIGINT");
  });

  it("CREATE TABLE 拼装：复合 PK 走表级、FK 走无名表级约束（只有它会被导入器变成 Ref: 行）", () => {
    const sql = createTableSql(
      [{
        schema: "sales", name: "line",
        columns: [
          { name: "order_id", type: "bigint", rawType: "BIGINT", nullable: false, defaultValue: null, ordinal: 1 },
          { name: "no", type: "int", rawType: "INT", nullable: false, defaultValue: null, ordinal: 2 },
        ],
        primaryKey: ["order_id", "no"],
      }],
      [{ constraint: "fk_x", from: { schema: "sales", table: "line", columns: ["order_id"] }, to: { schema: "sales", table: "orders", columns: ["id"] } }]
    );
    assert.match(sql, /PRIMARY KEY \("order_id", "no"\)/);
    assert.match(sql, /FOREIGN KEY \("order_id"\) REFERENCES "sales"\."orders" \("id"\)/);
    assert.doesNotMatch(sql, /CONSTRAINT/i, "带 CONSTRAINT 名会让导入器输出 `Ref \"name\":…`，ref 级 metadata 注入失效");
  });

  it("FK 归组：同一 constraint 多行按 ordinal 配对", () => {
    const fks = parseForeignKeys([
      { constraint_name: "fk_c", table_schema: "s", table_name: "b", column_name: "a2", ref_schema: "s", ref_table: "a", ref_column: "x2", ordinal_position: "2" },
      { constraint_name: "fk_c", table_schema: "s", table_name: "b", column_name: "a1", ref_schema: "s", ref_table: "a", ref_column: "x1", ordinal_position: "1" },
    ]);
    assert.equal(fks.length, 1);
    assert.deepEqual(fks[0]!.from.columns, ["a1", "a2"]);
    assert.deepEqual(fks[0]!.to.columns, ["x1", "x2"]);
  });

  it("ref 证据注入只动 Ref: 行（表行不被波及）", () => {
    const text = 'Table "s"."a" {\n}\n\nRef:"s"."a"."id" ?<? "s"."b"."a_id"\n';
    const out = injectRefEvidence(text, [{ constraint: "fk_1", from: { schema: "s", table: "b", columns: ["a_id"] }, to: { schema: "s", table: "a", columns: ["id"] } }]);
    assert.match(out, /Ref:"s"\."a"\."id" \?<\? "s"\."b"\."a_id" \[cardinality: "unknown", evidence: "info_schema:fk:fk_1", confidence: 1\]/);
    assert.match(out, /^Table "s"\."a" \{/m);
  });
});

describe("逆向链路（stub govio-cli）：observe info → 元数据 → import → 归一 → 出节点", () => {
  const r = run();

  it("整链成功，无 error finding", () => {
    assert.equal(r.ok, true);
    assert.deepEqual(r.findings.filter((f) => f.severity === "error"), []);
    assert.deepEqual(r.tables.map((t) => `${t.schema}.${t.name}`), ["sales.customers", "sales.orders"]);
    assert.deepEqual(r.tables[0]!.primaryKey, ["id"]);
  });

  it("类型归一 pass 记录前后值（RV-004 的输入），且产物里类型已小写", () => {
    assert.ok(r.rewrites.length >= 4, `应记录改写，实际 ${r.rewrites.length}`);
    const code = r.rewrites.find((w) => w.table === "customers" && w.field === "code");
    assert.ok(code, "customers.code 的 VARCHAR(32) → varchar(32) 必须留痕");
    assert.equal(code!.before, "VARCHAR(32)");
    assert.equal(code!.after, "varchar(32)");
    assert.ok((code!.line ?? 0) >= 1 && (code!.column ?? 0) >= 1, "改写记录必须带最终文本的行列");
    assert.doesNotMatch(r.dsl, /VARCHAR|DECIMAL|BIGINT/, "提议区文本里不该再出现大写类型");
  });

  it("FK 基数一律 unknown（D8），证据可见（表级 + ref 级）", () => {
    assert.equal(r.foreignKeys.length, 1);
    const refs = r.model?.schemas?.flatMap((s) => s.refs ?? []) ?? [];
    assert.equal(refs.length, 1);
    const meta = refs[0]!.metadata ?? {};
    assert.equal(meta["cardinality"]?.value, "unknown");
    assert.equal(meta["evidence"]?.value, "info_schema:fk:fk_orders_customer");

    const customers = r.model?.schemas?.flatMap((s) => s.tables ?? []).find((t) => t.name === "customers");
    assert.equal(customers?.metadata?.["source"]?.value, "shop.sales.customers");
    assert.equal(customers?.metadata?.["evidence"]?.value, "info_schema:table");
  });

  it("证据台账与提议区：每个构件都是 pending 提议（R9：无证据不建构件，采纳需人确认）", () => {
    assert.deepEqual(
      r.evidence.map((e) => e.kind).sort(),
      ["info_schema:fk:fk_orders_customer", "info_schema:table", "info_schema:table"]
    );
    assert.equal(r.proposals.length, 3, "2 张表 + 1 条关系");
    assert.ok(r.proposals.every((p) => p.decision === "pending"));
    assert.ok(r.proposals.every((p) => p.id.startsWith("reverse:shop:")));
  });

  it("源表登记未查图谱 → registered: null（RV-005 据此降 unknown，不猜）", () => {
    assert.deepEqual(r.sources.map((s) => s.registered), [null, null]);
    assert.deepEqual(r.sources.map((s) => s.source), ["shop.sales.customers", "shop.sales.orders"]);
  });

  it("画布出节点：贤 line 定位到真实行（A5 的锚点由同一份 PositionIndex 提供）", () => {
    assert.ok(r.positions, "提议区文本必须能建位置索引");
    const lines = r.dsl.split("\n");
    for (const t of r.tables) {
      const pos = r.positions!.table(t.name);
      assert.ok(pos, `${t.name} 缺位置`);
      assert.match(lines[pos!.line - 1] ?? "", new RegExp(`Table "[^"]*"\\."${t.name}"`));
    }
  });

  it("确定性：同输入跑两遍，结果字节一致（A1）", () => {
    const a = run();
    const b = run();
    assert.equal(JSON.stringify({ ...a, positions: undefined }), JSON.stringify({ ...b, positions: undefined }));
  });
});

describe("降级契约（D28：失败不抛，返回可定位 finding）", () => {
  it("数据源未登记 → CFG-071", () => {
    const r = reverseSource({ runner, datasource: "nope", schema: "sales", tables: ["customers"] });
    assert.equal(r.ok, false);
    assert.deepEqual(r.findings.map((f) => f.code), ["CFG-071"]);
    assert.match(r.findings[0]!.message, /未在 govio-cli 中登记/);
  });

  it("CLI 失败（某 DataFrame 缺失）→ CFG-072，整链不抛、其余步骤照跑", () => {
    const dataPath = join(ROOT, "tests/fixtures/reverse/data/shop.json");
    const broken = JSON.parse(readFileSync(dataPath, "utf8")) as { dataframes: Record<string, unknown> };
    delete broken.dataframes["gvm_rev_pk"];
    const tmp = join(ROOT, ".tmp-reverse-fixture.json");
    writeFileSync(tmp, JSON.stringify(broken));
    try {
      const r = reverseSource({
        runner: nodeScriptRunner(STUB, { env: { ...process.env, GOVIO_CLI_STUB_DATA: tmp, GOVIO_CLI_STUB_STORE: `${tmp}.store` } }),
        datasource: "shop",
        schema: "sales",
        tables: ["customers"],
      });
      assert.equal(r.ok, true, "缺一个 DataFrame 不毁整链（降级，不抛）");
      assert.ok(r.findings.some((f) => f.code === "CFG-072"), `应报 CFG-072，实际 ${r.findings.map((f) => f.code).join(",")}`);
      assert.deepEqual(r.tables.map((t) => t.primaryKey), [[]], "主键缺失 → 不猜，空数组（N3-001 报无声明键）");
    } finally {
      rmSync(tmp, { force: true });
      rmSync(`${tmp}.store`, { force: true });
    }
  });

  it("指定 schema 不存在 → CFG-073（warn）而不是拿别的 schema 凑数", () => {
    const r = reverseSource({ runner, datasource: "shop", schema: "nope", tables: ["customers"] });
    assert.equal(r.ok, false);
    assert.deepEqual(r.findings.map((f) => f.code), ["CFG-073"]);
  });
});

describe("DuckDB 逆向兼容（默认 main schema / DECIMAL 不重复参数 / ENUM·STRUCT 兼容导入）", () => {
  it("typeOf 遇到自带参数的 DECIMAL(18,2) 不重复拼 (18,2)(18,2)", () => {
    const t = typeOf({ data_type: "DECIMAL(18,2)", character_maximum_length: null, numeric_precision: "18", numeric_scale: "2" });
    assert.equal(t, "DECIMAL(18,2)");
  });

  it("dialect=duckdb 且省略 schema 时默认用 main；ENUM/STRUCT/DECIMAL(18,2) 可正常导入为 DBML", () => {
    const duckData = {
      datasources: ["ddb"],
      dataframes: {
        gvm_rev_columns: [
          { table_schema: "main", table_name: "orders", column_name: "id", data_type: "BIGINT", character_maximum_length: null, numeric_precision: 64, numeric_scale: 0, is_nullable: "NO", column_default: null, ordinal_position: 1 },
          { table_schema: "main", table_name: "orders", column_name: "amount", data_type: "DECIMAL(18,2)", character_maximum_length: null, numeric_precision: 18, numeric_scale: 2, is_nullable: "YES", column_default: null, ordinal_position: 2 },
          { table_schema: "main", table_name: "orders", column_name: "status", data_type: "ENUM('active', 'inactive')", character_maximum_length: null, numeric_precision: null, numeric_scale: null, is_nullable: "YES", column_default: "'active'", ordinal_position: 3 },
          { table_schema: "main", table_name: "orders", column_name: "meta", data_type: "STRUCT(k VARCHAR, v INTEGER)", character_maximum_length: null, numeric_precision: null, numeric_scale: null, is_nullable: "YES", column_default: null, ordinal_position: 4 },
        ],
        gvm_rev_pk: [
          { constraint_name: "pk_orders", table_schema: "main", table_name: "orders", column_name: "id", ordinal_position: 1 },
        ],
        gvm_rev_fk: [],
      },
    };
    const tmp = join(ROOT, ".tmp-duckdb-fixture.json");
    writeFileSync(tmp, JSON.stringify(duckData));
    try {
      const r = reverseSource({
        runner: nodeScriptRunner(STUB, { env: { ...process.env, GOVIO_CLI_STUB_DATA: tmp, GOVIO_CLI_STUB_STORE: `${tmp}.store` } }),
        datasource: "ddb",
        dialect: "duckdb",
      });
      assert.equal(r.ok, true, JSON.stringify(r.findings));
      assert.equal(r.schema, "main");
      assert.match(r.dsl, /Enum "enum_orders_status"/);
      assert.match(r.dsl, /"amount" decimal\(18,2\)/);
      assert.match(r.dsl, /"meta" json/);
      assert.ok(r.rewrites.some((w) => w.field === "meta" && w.after === "json"));
    } finally {
      rmSync(tmp, { force: true });
      rmSync(`${tmp}.store`, { force: true });
    }
  });

  it("schema 不存在时 CFG-073 列出可用 schema 提示", () => {
    const duckData = {
      datasources: ["ddb"],
      dataframes: {
        gvm_rev_columns: [
          { table_schema: "chocolate", table_name: "dim_channel", column_name: "channel_id", data_type: "BIGINT", character_maximum_length: null, numeric_precision: 64, numeric_scale: 0, is_nullable: "YES", column_default: null, ordinal_position: 1 },
        ],
        gvm_rev_pk: [],
        gvm_rev_fk: [],
        gvm_rev_schemas: [
          { schema_name: "chocolate" },
          { schema_name: "main" },
          { schema_name: "information_schema" },
        ],
      },
    };
    const tmp = join(ROOT, ".tmp-duckdb-schema-hint.json");
    writeFileSync(tmp, JSON.stringify(duckData));
    try {
      const r = reverseSource({
        runner: nodeScriptRunner(STUB, { env: { ...process.env, GOVIO_CLI_STUB_DATA: tmp, GOVIO_CLI_STUB_STORE: `${tmp}.store` } }),
        datasource: "ddb",
        schema: "public",
        dialect: "duckdb",
      });
      assert.equal(r.ok, false);
      assert.equal(r.findings[0]?.code, "CFG-073");
      assert.match(r.findings[0]?.message ?? "", /可用 schema：chocolate, main/);
    } finally {
      rmSync(tmp, { force: true });
      rmSync(`${tmp}.store`, { force: true });
    }
  });
});

describe("位置索引与解析复用（与 check 链路同一份代码）", () => {
  it("提议区文本走 parseSingle → 位置索引可直接落到表/字段行", () => {
    const r = run();
    const parsed = parseSingle("reverse/shop.dbml", r.dsl);
    assert.equal(parsed.ok, true);
    const positions = buildPositions(parsed.database, "reverse/shop.dbml");
    const field = positions.field("orders", "amount");
    assert.ok(field);
    assert.match(r.dsl.split("\n")[field!.line - 1] ?? "", /"amount" decimal\(18,2\)/);
  });
});
