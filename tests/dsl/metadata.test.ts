// src/dsl/metadata.ts + positions.ts 单元测试
//
// 关键契约（M0/M1 实测）：
//   F2  DBML 自定义属性只接受 string/number/bool（数组字面量报 DSL-3076）
//       → 所有「列表」类键必须字符串编码，由本模块 decode
//   F7  JSON 导出里 table.token/field.token 为 null，只有 database 对象上有
//       → 缺失型检查的定位必须走 PositionIndex
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { ModelExporter } from "@dbml/core";

import { buildPositions } from "../../src/dsl/positions.ts";
import { parseFromDisk, parseSingle } from "../../src/dsl/parse.ts";
import {
  META_CODES, META_KEYS, META_KEY_BY_NAME, decodeFdList, decodeMeta,
  inheritableKeys, phase1Keys, phase2Keys, validateMetadata, validateModelMetadata,
} from "../../src/dsl/metadata.ts";
import type { MetaKeyDef } from "../../src/dsl/metadata.ts";

const SAMPLE_ENTRY = "models/sample/main.dbml";

describe("§4 键注册表", () => {
  it("登记了 §4 的全部键，且键名唯一", () => {
    const keys = META_KEYS.map((k) => k.key);
    assert.equal(new Set(keys).size, keys.length, "键名不得重复");
    // §4.1/4.2/4.3 里点名的键必须在册（抽查跨三组的关键键）
    for (const k of [
      "paradigm", "layer", "domain", "kind", "business_process", "grain", "fact_type",
      "hierarchy", "measure", "additivity", "not_additive_over", "degenerate", "junk", "role",
      "scd", "bk", "sys", "hub", "dependencies", "cardinality", "optional", "evidence",
      "confidence", "source",
      "definition", "term_id", "synonyms", "standard", "metric_code", "code_set",
      "owner", "steward", "custodian", "system_of_record", "cde", "sensitivity", "retention",
      "dq_rules", "update_frequency", "freshness_sla", "requirement_refs", "lifecycle_state",
    ]) assert.ok(META_KEY_BY_NAME.has(k), `§4 的键 "${k}" 未登记`);
  });

  it("owner/steward/custodian 是三个独立键，且都可继承（spec §1.3 硬约束 + R14）", () => {
    for (const k of ["owner", "steward", "custodian"]) {
      const d = META_KEY_BY_NAME.get(k)!;
      assert.ok(d, `${k} 应登记`);
      assert.equal(d.inheritable, true, `${k} 应可从 domain/project 继承`);
      assert.deepEqual(d.commits, ["C4"]);
    }
    assert.ok(inheritableKeys().includes("system_of_record"));
  });

  it("Star / Vault 的键照样登记但标 phase 2（D27/D29：键位占位，规则不加载）", () => {
    const p2 = phase2Keys().map((k) => k.key);
    for (const k of ["grain", "fact_type", "hierarchy", "measure", "additivity", "not_additive_over", "scd", "bk", "sys", "hub"])
      assert.ok(p2.includes(k), `${k} 应为 phase 2 占位键`);
    assert.ok(phase1Keys().every((k) => k.phase === 1));
    assert.equal(phase1Keys().length + phase2Keys().length, META_KEYS.length);
  });

  it("每条定义都带 targets/valueType/commits/doc，且 valueType 合法", () => {
    const validTypes = new Set(["string", "number", "bool", "enum", "list", "json", "fdList"]);
    for (const d of META_KEYS as readonly MetaKeyDef[]) {
      assert.ok(d.targets.length >= 1, `${d.key} 无 targets`);
      assert.ok(validTypes.has(d.valueType), `${d.key} valueType 非法: ${d.valueType}`);
      assert.ok(d.commits.length >= 1, `${d.key} 未归属任何承诺（C1–C5）`);
      assert.ok(d.doc.length > 0, `${d.key} 缺 doc`);
      if (d.valueType === "enum") assert.ok((d.allowed ?? []).length > 0, `${d.key} 是 enum 却无 allowed`);
      if (d.valueType === "list") assert.ok(d.separator, `${d.key} 是 list 却无 separator`);
    }
  });

  it("list 类键一律字符串编码（F2：DBML 不接受数组字面量）", () => {
    for (const d of META_KEYS.filter((x) => x.valueType === "list" || x.valueType === "fdList"))
      assert.ok(["synonyms", "hierarchy", "not_additive_over", "allowed_values", "dependencies"].includes(d.key),
        `意外的 list 键 ${d.key} —— 确认它的分隔符已写进 spec §4`);
  });
});

describe("decodeMeta：字符串编码 → 结构化值（F2）", () => {
  it("逗号列表", () => {
    assert.deepEqual(decodeMeta("synonyms", "客户号,客户编号").value, ["客户号", "客户编号"]);
    assert.deepEqual(decodeMeta("synonyms", " 单个 ").value, ["单个"]);
    assert.deepEqual(decodeMeta("allowed_values", "a,b, c").value, ["a", "b", "c"]);
  });

  it("`>` 层级列表（细 → 粗）", () => {
    assert.deepEqual(decodeMeta("hierarchy", "city>region>country").value, ["city", "region", "country"]);
  });

  it("JSON 串", () => {
    assert.deepEqual(decodeMeta("dq_rules", '[{"type":"unique"}]').value, [{ type: "unique" }]);
    assert.deepEqual(decodeMeta("requirement_refs", '["REQ-1","REQ-2"]').value, ["REQ-1", "REQ-2"]);
    const bad = decodeMeta("dq_rules", "{不是 JSON");
    assert.match(bad.decodeError!, /不是合法 JSON/);
    assert.equal(bad.value, "{不是 JSON", "解码失败时保留原值，不丢数据");
  });

  it("函数依赖列表：条内 `>`、复合项 `+`、多条逗号", () => {
    // 一条 FD、两个右部：右部用 `+`（逗号是「多条 FD」的分隔符，不得混用）
    assert.deepEqual(decodeFdList("product_id>product_name+unit_price"), [
      { determinant: ["product_id"], dependents: ["product_name", "unit_price"], raw: "product_id>product_name+unit_price" },
    ]);
    // 多条 FD + 复合左部
    assert.deepEqual(decodeFdList("a+b>c,d>e"), [
      { determinant: ["a", "b"], dependents: ["c"], raw: "a+b>c" },
      { determinant: ["d"], dependents: ["e"], raw: "d>e" },
    ]);
    // 旧稿的错误写法（逗号当多个右部）必须被报出来，不得静默当成合法
    const wrong = decodeMeta("dependencies", "product_id>product_name,unit_price");
    assert.match(wrong.decodeError!, /缺左部或右部/);
    assert.match(wrong.decodeError!, /unit_price/);
    const malformed = decodeMeta("dependencies", "只有左边");
    assert.match(malformed.decodeError!, /缺左部或右部/);
  });

  it("bool / number / 未知键", () => {
    assert.equal(decodeMeta("cde", "true").value, true);
    assert.equal(decodeMeta("cde", true).value, true);
    assert.equal(decodeMeta("confidence", 0.83).value, 0.83);
    assert.equal(decodeMeta("confidence", "0.83").value, 0.83);
    // 未注册键：原样返回，不猜
    const unk = decodeMeta("not_a_key", "x");
    assert.equal(unk.value, "x");
    assert.equal(unk.def, undefined);
  });
});

describe("validateMetadata：META- 命名空间（不占清单码组，D24）", () => {
  const at = { path: "m.dbml", line: 7, column: 3 };

  it("未知键 → META-001 warn（不静默丢弃）", () => {
    const f = validateMetadata({ ...at, target: "table", subject: "表 t", metadata: { ownername: { value: "张三", type: "string" } } });
    assert.equal(f.length, 1);
    assert.equal(f[0].code, "META-001");
    assert.equal(f[0].severity, "warn");
    assert.equal(f[0].source, "schema");
    assert.match(f[0].message, /ownername/);
    assert.deepEqual({ line: f[0].line, column: f[0].column, path: f[0].path }, { line: 7, column: 3, path: "m.dbml" });
  });

  it("键位置非法 → META-002 error（grain 只能用于 table）", () => {
    const f = validateMetadata({ ...at, target: "field", subject: "t.a", metadata: { grain: { value: "x", type: "string" } } });
    assert.equal(f[0].code, "META-002");
    assert.equal(f[0].severity, "error");
  });

  it("值类型与注册表不符 → META-003 error（cde 应是 bool）", () => {
    const f = validateMetadata({ ...at, target: "field", subject: "t.a", metadata: { cde: { value: "yes", type: "string" } } });
    assert.equal(f[0].code, "META-003");
    assert.match(f[0].message, /应为 bool/);
  });

  it("空值 → META-004 warn", () => {
    const f = validateMetadata({ ...at, target: "table", subject: "表 t", metadata: { owner: { value: "", type: "string" } } });
    assert.equal(f[0].code, "META-004");
  });

  it("枚举取值非法 → META-005 error（lifecycle_state / layer / paradigm）", () => {
    const f = validateMetadata({ ...at, target: "table", subject: "表 t", metadata: { lifecycle_state: { value: "done", type: "string" } } });
    assert.equal(f[0].code, "META-005");
    assert.match(f[0].message, /draft \| in_review \| approved \| published \| retired/);
    const ok = validateMetadata({ ...at, target: "table", subject: "表 t", metadata: { lifecycle_state: { value: "draft", type: "string" } } });
    assert.deepEqual(ok, []);
  });

  it("confidence 越界 → META-006 error", () => {
    for (const v of [1.5, -0.1]) {
      const f = validateMetadata({ ...at, target: "ref", subject: "关系 r", metadata: { confidence: { value: v, type: "number" } } });
      assert.ok(f.some((x) => x.code === "META-006"), `${v} 应报 META-006`);
    }
    const ok = validateMetadata({ ...at, target: "ref", subject: "关系 r", metadata: { confidence: { value: 0.91, type: "number" } } });
    assert.deepEqual(ok, []);
  });

  it("解码失败 → META-007 warn（不抛，保留原值）", () => {
    const f = validateMetadata({ ...at, target: "field", subject: "t.a", metadata: { dq_rules: { value: "{坏 JSON", type: "string" } } });
    assert.ok(f.some((x) => x.code === "META-007"));
  });

  it("使用二期占位键 → META-008 info（提示但不校验，D27/D29）", () => {
    const f = validateMetadata({ ...at, target: "table", subject: "表 t", metadata: { grain: { value: "一行一订单", type: "string" } } });
    assert.equal(f[0].code, "META-008");
    assert.equal(f[0].severity, "info");
    assert.match(f[0].message, /star/);
  });

  it("合法 metadata → 零 finding", () => {
    const f = validateMetadata({
      ...at, target: "table", subject: "表 customer",
      metadata: {
        layer: { value: "source", type: "string" },
        kind: { value: "entity", type: "string" },
        owner: { value: "张三", type: "string" },
        dependencies: { value: "a>b", type: "string" },
      },
    });
    assert.deepEqual(f, []);
  });

  it("代码里用到的 META- 码都已在 META_CODES 登记（防码号漂移）", () => {
    const emitted = new Set<string>();
    const probes = [
      { target: "table" as const, subject: "s", metadata: { zzz: { value: "v", type: "string" } } },
      { target: "field" as const, subject: "s", metadata: { grain: { value: "v", type: "string" } } },
      { target: "field" as const, subject: "s", metadata: { cde: { value: "yes", type: "string" } } },
      { target: "table" as const, subject: "s", metadata: { owner: { value: "", type: "string" } } },
      { target: "table" as const, subject: "s", metadata: { lifecycle_state: { value: "x", type: "string" } } },
      { target: "ref" as const, subject: "s", metadata: { confidence: { value: 9, type: "number" } } },
      { target: "field" as const, subject: "s", metadata: { dq_rules: { value: "{x", type: "string" } } },
      { target: "table" as const, subject: "s", metadata: { scd: { value: "2", type: "string" } } },
    ];
    for (const p of probes) for (const f of validateMetadata({ path: "m", line: 1, column: 1, ...p })) emitted.add(f.code);
    for (const code of emitted) assert.ok(code in META_CODES, `${code} 未登记在 META_CODES`);
    assert.ok(emitted.size >= 8, `应覆盖全部 META- 码，实际 ${emitted.size}`);
    // META- 不得与检查清单的码组前缀撞名
    for (const code of Object.keys(META_CODES)) assert.match(code, /^META-\d{3}$/);
  });
});

describe("PositionIndex（F7：JSON 无 token，database 对象有）", () => {
  const src = 'Table orders [\n  domain: "order"\n] {\n  id bigint [pk]\n  channel varchar(20)\n}\n';

  it("JSON 导出里 table/field 的 token 确实为 null（这就是 F7 的由来）", () => {
    const r = parseSingle("models/p.dbml", src);
    const t = r.json!.schemas![0].tables![0];
    assert.equal((t as { token?: unknown }).token, undefined);
    assert.equal((t.fields![0] as { token?: unknown }).token, undefined);
    // 但 metadata 条目自带 token
    assert.equal(typeof t.metadata!.domain.token!.start!.line, "number");
  });

  it("database 对象上 token 齐全，索引给出真实行列与工程相对路径", () => {
    const r = parseSingle("models/p.dbml", src);
    const pos = buildPositions(r.database, "models/p.dbml");
    assert.deepEqual(pos.tableNames(), ["orders"]);

    const t = pos.table("orders")!;
    assert.equal(t.path, "models/p.dbml");
    assert.equal(t.line, 1);
    assert.equal(t.column, 1);
    assert.equal(typeof t.endLine, "number");

    // 缺失型检查的定位就靠这个：channel 没有任何 metadata，仍能拿到行列
    const ch = pos.field("orders", "channel")!;
    assert.equal(ch.line, 5);
    assert.equal(ch.column, 3);
    assert.equal(pos.field("orders", "不存在"), undefined);
  });

  it("database 非法时不抛，返回空索引 + fallback（D28 降级纪律）", () => {
    const empty = buildPositions(undefined);
    assert.deepEqual(empty.tableNames(), []);
    assert.equal(empty.table("x"), undefined);
    assert.equal(empty.refCount(), 0);
    assert.deepEqual(empty.fallback("a.dbml"), { path: "a.dbml", line: 1, column: 1 });
  });
});

describe("validateModelMetadata：全模型扫描", () => {
  it("三主题域样例（models/sample）schema 层零 finding —— 注册表完备性 + 样例合法性的双向回归", async () => {
    const r = await parseFromDisk(SAMPLE_ENTRY);
    assert.equal(r.ok, true, JSON.stringify(r.findings));
    const pos = buildPositions(r.database, SAMPLE_ENTRY);
    const findings = validateModelMetadata(r.json, pos);
    assert.deepEqual(findings, [], findings.map((f) => `${f.code} ${f.path}:${f.line} ${f.message}`).join("\n"));
  });

  it("单主题域样例（models/crm）同样零 finding", () => {
    const path = "models/crm/source.dbml";
    const r = parseSingle(path, readFileSync(path, "utf8"));
    assert.equal(r.ok, true);
    const findings = validateModelMetadata(r.json, buildPositions(r.database, "models/crm/source.dbml"));
    assert.deepEqual(findings, [], findings.map((f) => `${f.code} ${f.message}`).join("\n"));
  });

  it("未注册键 / 非法枚举 / 位置错误都能定位到真实行列", () => {
    const bad = [
      'Table t [',
      '  domain: "crm",',
      '  ownername: "张三",',            // META-001 未知键（第 3 行）
      '  lifecycle_state: "done"',        // META-005 非法枚举（第 4 行）
      '] {',
      '  id bigint [pk]',
      '  a varchar(10) [grain: "x"]',     // META-002 位置非法（第 7 行）
      '}',
    ].join("\n");
    const r = parseSingle("models/bad.dbml", bad);
    assert.equal(r.ok, true, JSON.stringify(r.findings));
    const f = validateModelMetadata(r.json, buildPositions(r.database, "models/bad.dbml"));
    const byCode = Object.fromEntries(f.map((x) => [x.code, x]));
    assert.ok(byCode["META-001"], "应报未知键");
    assert.ok(byCode["META-005"], "应报非法枚举");
    assert.ok(byCode["META-002"], "应报位置非法");
    for (const x of f) {
      assert.equal(x.path, "models/bad.dbml");
      assert.ok(x.line >= 1 && x.line <= 8, `行号应在文件范围内，实际 ${x.line}`);
      assert.equal(x.source, "schema");
    }
    // 排序确定性：同输入两次结果字节一致
    const again = validateModelMetadata(r.json, buildPositions(r.database, "models/bad.dbml"));
    assert.equal(JSON.stringify(again), JSON.stringify(f));
  });

  it("ref 级 metadata 也能校验（cardinality/evidence/confidence）", () => {
    // 注意：同一对端点不得同时用内联 [ref:] 和独立 Ref: 声明（DBML 报 DSL-5001 重复）
    const src = 'Table a {\n id int [pk]\n}\nTable b {\n aid int\n}\nRef: a.id < b.aid [cardinality: "1:N", confidence: 3]\n';
    const r = parseSingle("models/r.dbml", src);
    assert.equal(r.ok, true, JSON.stringify(r.findings));
    const f = validateModelMetadata(r.json, buildPositions(r.database, "models/r.dbml"));
    assert.ok(f.some((x) => x.code === "META-006"), `confidence=3 应报 META-006，实际 ${JSON.stringify(f)}`);
    const okSrc = 'Table a {\n id int [pk]\n}\nTable b {\n aid int\n}\nRef: a.id < b.aid [cardinality: "1:N", confidence: 0.91, evidence: "graph:RELATES_TO"]\n';
    const r2 = parseSingle("models/r2.dbml", okSrc);
    assert.deepEqual(validateModelMetadata(r2.json, buildPositions(r2.database, "models/r2.dbml")), []);
  });

  it("模型为空/undefined 时不抛", () => {
    assert.deepEqual(validateModelMetadata(undefined, buildPositions(undefined)), []);
    assert.deepEqual(validateModelMetadata({}, buildPositions(undefined)), []);
  });
});

describe("导出层不受 metadata 影响（回归护栏）", () => {
  it("自定义 metadata 不进 DDL，只有原生 note 进 COMMENT（F4）", () => {
    const r = parseSingle("m.dbml", 'Table t {\n a varchar(10) [note: "原生", definition: "自定义"]\n}\n');
    assert.ok(r.database, "解析应成功");
    const ddl = ModelExporter.export(r.database, "mysql") as string;
    assert.match(ddl, /COMMENT '原生'/);
    assert.doesNotMatch(ddl, /自定义/);
  });
});
