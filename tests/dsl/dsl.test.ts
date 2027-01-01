// src/dsl/ 单元测试（M1 第一片）
//
// 每条断言都对着 M0/M1 实测出的契约事实，不是凭规格文字写的：
//   F1 e.diags 行列嵌在 location 下、e.message 为 undefined
//   F3 parse(string) 拿不到真实路径，必须 parseDbmlProject
//   R1 类型大写 → DDL 引号缺陷；模型层折小写可消除
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { ModelExporter, importer } from "@dbml/core";

import { errorToFindings, diagToFinding, SYNTAX_CODE_PREFIX } from "../../src/dsl/diags.ts";
import { normalizeTypes, collectEnumNames } from "../../src/dsl/normalize-types.ts";
import { resolve } from "node:path";
import { collectSources, parseModel, parseSingle, resolveUse, toRelativePath } from "../../src/dsl/parse.ts";
import { buildPositions } from "../../src/dsl/positions.ts";
import { compareFindings, toPrComment } from "../../src/dsl/types.ts";
import type { Finding } from "../../src/dsl/types.ts";

const ENTRY = "models/crm/source.dbml";
const SAMPLE = readFileSync(ENTRY, "utf8");

describe("parseModel：真实路径与工程解析（F3）", () => {
  it("样例工程解析成功，且 token.filepath 是工程相对路径而非 /main.dbml", () => {
    const r = parseModel([{ path: ENTRY, text: SAMPLE }], ENTRY);
    assert.equal(r.ok, true, JSON.stringify(r.findings));
    assert.deepEqual(r.findings, []);
    assert.equal(r.entry, ENTRY);
    assert.deepEqual(r.sources, [ENTRY]);

    const t = r.json!.schemas![0].tables!.find((x) => x.name === "customer")!;
    assert.equal(toRelativePath(t.metadata!.layer.token!.filepath), ENTRY);
    assert.equal(typeof t.metadata!.layer.token!.start!.line, "number");
  });

  it("源路径还原保留 Windows 盘符，并用显式入口区分两种 root=/", () => {
    assert.equal(toRelativePath({ root: "D:/", segments: ["work", "a.dbml"] }), "D:/work/a.dbml");
    assert.equal(toRelativePath({ root: "/", segments: ["models", "a.dbml"] }, "<unknown>"), "models/a.dbml");
    assert.equal(toRelativePath({ root: "/", segments: ["work", "a.dbml"] }, "/work/main.dbml"), "/work/a.dbml");
  });

  it("绝对入口路径下位置索引的 path 与源文件列表一致（Windows 盘符不丢失）", () => {
    const absEntry = resolve("models/sample/main.dbml").split("\\").join("/");
    const sources = collectSources(absEntry);
    const parsed = parseModel(sources, absEntry);
    assert.equal(parsed.ok, true, parsed.findings.map((f) => f.message).join("\n"));
    const positions = buildPositions(parsed.database, absEntry);
    const p = positions.table("customer");
    assert.ok(p, "应有 customer 表位置");
    assert.ok(sources.some((s) => s.path === p.path), `位置路径 ${p.path} 应命中源文件列表`);
  });

  it("metadata 值与类型正确读出（string/bool/number 三种，A6-7）", () => {
    const r = parseSingle(ENTRY, SAMPLE);
    const customer = r.json!.schemas![0].tables!.find((x) => x.name === "customer")!;
    assert.equal(customer.metadata!.layer.value, "source");
    assert.equal(customer.metadata!.layer.type, "string");
    const code = customer.fields!.find((f) => f.name === "code")!;
    assert.equal(code.metadata!.cde.value, true);
    assert.equal(code.metadata!.cde.type, "bool");
    assert.equal(code.pk, false);
    assert.equal(code.not_null, true);
    assert.equal(code.unique, true);
  });

  it("多文件 use * from 可解析，跨文件表合并、ref 保留", () => {
    const r = parseModel(
      [
        { path: "models/x/main.dbml", text: "use * from './sem.dbml'\nTable t {\n id int [pk]\n sid int [ref: > shared.id]\n}\n" },
        { path: "models/x/sem.dbml", text: 'Table shared [domain: "公共"] {\n id int [pk]\n}\n' },
      ],
      "models/x/main.dbml"
    );
    assert.equal(r.ok, true, JSON.stringify(r.findings));
    assert.deepEqual(r.json!.schemas![0].tables!.map((t) => t.name).sort(), ["shared", "t"]);
    assert.equal(r.json!.schemas![0].refs!.length, 1);
    // 依赖文件的 metadata token 指回它自己的文件
    const shared = r.json!.schemas![0].tables!.find((t) => t.name === "shared")!;
    assert.equal(toRelativePath(shared.metadata!.domain.token!.filepath), "models/x/sem.dbml");
    assert.deepEqual(r.sources, ["models/x/main.dbml", "models/x/sem.dbml"]);
  });

  it("缺依赖文件时返回 ok:false + findings，不抛、不静默（D28）", () => {
    const r = parseModel(
      [{ path: "models/x/main.dbml", text: "use * from './nope.dbml'\nTable t {\n id int [pk]\n}\n" }],
      "models/x/main.dbml"
    );
    assert.equal(r.ok, false);
    assert.ok(r.findings.length > 0);
    assert.ok(r.findings.every((f) => f.source === "syntax"));
  });
});

describe("resolveUse：use 路径解析", () => {
  const cases: [string, string, string][] = [
    ["models/crm/main.dbml", "./sem.dbml", "models/crm/sem.dbml"],
    ["models/crm/main.dbml", "./sem", "models/crm/sem.dbml"],
    ["models/crm/main.dbml", "sem.dbml", "models/crm/sem.dbml"],
    ["models/crm/main.dbml", "./sub/sem.dbml", "models/crm/sub/sem.dbml"],
    ["models/crm/a/main.dbml", "../sem.dbml", "models/crm/sem.dbml"],
    ["main.dbml", "./sem.dbml", "sem.dbml"],
  ];
  for (const [from, spec, want] of cases)
    it(`${from} + ${spec} → ${want}`, () => assert.equal(resolveUse(from, spec), want));
});

describe("diags → findings（F1）", () => {
  const bad = "Table t {\n  id int [pk]\n  name varchar( [not null]\n}\n";

  it("解析失败返回 ok:false，findings 带真实行列与 DSL- 前缀码", () => {
    const r = parseSingle("models/bad.dbml", bad);
    assert.equal(r.ok, false);
    assert.ok(r.findings.length >= 1);
    for (const f of r.findings) {
      assert.ok(f.code.startsWith(SYNTAX_CODE_PREFIX), f.code);
      assert.equal(f.severity, "error");
      assert.equal(f.source, "syntax");
      assert.equal(f.path, "models/bad.dbml");
      assert.ok(f.line >= 1 && f.column >= 1);
      assert.ok(f.message.length > 0);
      assert.ok(!f.message.includes("undefined"), "e.message 是 undefined，不得漏进 message");
    }
  });

  it("行列取自 location.start（嵌套），不是平铺字段", () => {
    const f = diagToFinding(
      { message: "Invalid column type", code: 3022, filepath: "/x.dbml", location: { start: { line: 3, column: 8 }, end: { line: 3, column: 27 } } },
      "x.dbml"
    );
    assert.deepEqual(
      { code: f.code, line: f.line, column: f.column, endLine: f.endLine, endColumn: f.endColumn },
      { code: "DSL-3022", line: 3, column: 8, endLine: 3, endColumn: 27 }
    );
  });

  it("形状非法的诊断不抛，退回 (1,1) 并保留可读 message", () => {
    const f = diagToFinding({ code: 9999 }, "y.dbml");
    assert.equal(f.line, 1);
    assert.equal(f.column, 1);
    assert.equal(f.code, "DSL-9999");
    assert.match(f.message, /解析失败/);

    const g = diagToFinding(null, "y.dbml");
    assert.equal(g.code, `${SYNTAX_CODE_PREFIX}unknown`);
  });

  it("e.diags 缺失时合成兜底诊断，绝不让错误静默消失", () => {
    const fs = errorToFindings(new Error("boom"), "z.dbml");
    assert.equal(fs.length, 1);
    assert.equal(fs[0].message, "boom");
    const fs2 = errorToFindings({ message: undefined }, "z.dbml");
    assert.match(fs2[0].message, /DBML 未提供诊断/);
  });
});

describe("类型归一 pass（R1）", () => {
  const revSql = "CREATE TABLE c (id BIGSERIAL PRIMARY KEY, code VARCHAR(32), amt NUMERIC(18,2));";

  const importAndParse = () => {
    // 逆向产出的 DBML 类型是大写 → 直接导出会带引号（缺陷）
    const dbml = importer.import(revSql, "postgres");
    assert.match(dbml, /VARCHAR\(32\)/);
    return parseSingle("rev/c.dbml", dbml);
  };

  it("归一前：DDL 出现带引号的类型（缺陷复现）", () => {
    const r = importAndParse();
    assert.ok(r.database, "逆向 DBML 应解析成功");
    const ddl = ModelExporter.export(r.database, "postgres") as string;
    assert.match(ddl, /"VARCHAR\(32\)"/);
  });

  it("归一后：引号缺陷消失，且产出前后值记录（RV-004 消费）", () => {
    const r = importAndParse();
    assert.ok(r.database, "逆向 DBML 应解析成功");
    const { rewrites, preserved } = normalizeTypes(r.database, r.json, { fallbackPath: "rev/c.dbml" });
    const ddl = ModelExporter.export(r.database, "postgres") as string;
    assert.doesNotMatch(ddl, /"[A-Z]+\(\d/, "不应再有带引号的参数化类型");
    assert.match(ddl, /varchar\(32\)/);
    assert.match(ddl, /numeric\(18,2\)/);
    assert.deepEqual(preserved, []);

    assert.equal(rewrites.length, 3);
    const code = rewrites.find((w) => w.field === "code")!;
    assert.deepEqual({ before: code.before, after: code.after }, { before: "VARCHAR(32)", after: "varchar(32)" });
    assert.equal(typeof code.line, "number");
    assert.equal(code.table, "c");
    // 记录顺序 = path → table → field → before（同表时即按字段名），不依赖遍历序
    assert.deepEqual(rewrites.map((w) => w.field), ["amt", "code", "id"]);
    assert.deepEqual(
      rewrites.map((w) => `${w.before}->${w.after}`),
      ["NUMERIC(18,2)->numeric(18,2)", "VARCHAR(32)->varchar(32)", "BIGSERIAL->bigserial"]
    );
  });

  it("幂等：再跑一次不产生新记录", () => {
    const r = importAndParse();
    normalizeTypes(r.database, r.json);
    const second = normalizeTypes(r.database, r.json);
    assert.deepEqual(second.rewrites, []);
  });

  it("Enum 引用不被改写（大小写敏感，改了会断引用）", () => {
    const src = 'Enum CustomerStatus {\n active\n}\nTable t {\n id int [pk]\n s CustomerStatus\n}\n';
    const r = parseSingle("models/e.dbml", src);
    assert.equal(r.ok, true, JSON.stringify(r.findings));
    assert.deepEqual([...collectEnumNames(r.json)], ["customerstatus"]);
    const { rewrites, preserved } = normalizeTypes(r.database, r.json);
    assert.deepEqual(rewrites, [], "Enum 类型名不应被折小写");
    assert.deepEqual(preserved, ["CustomerStatus"]);
  });

  it("preserve 选项可保护企业自定义域类型", () => {
    const r = parseSingle("models/p.dbml", "Table t {\n id int [pk]\n a MyDomainType\n}\n");
    const { preserved } = normalizeTypes(r.database, r.json, { preserve: ["MyDomainType"] });
    assert.deepEqual(preserved, ["MyDomainType"]);
  });

  it("database 非对象时不抛，返回空结果（D28 降级纪律）", () => {
    assert.deepEqual(normalizeTypes(undefined).rewrites, []);
    assert.deepEqual(normalizeTypes({}).rewrites, []);
  });
});

describe("findings 排序与 PR 评论格式（A7）", () => {
  const mk = (o: Partial<Finding>): Finding => ({
    code: "X-001", severity: "warn", path: "a.dbml", line: 1, column: 1, message: "m", source: "rule", ...o,
  });

  it("排序键：severity → code → path → line → column", () => {
    const input = [
      mk({ code: "N3-005", severity: "warn", path: "b.dbml", line: 9, column: 2 }),
      mk({ code: "GV-001", severity: "error", path: "a.dbml", line: 5, column: 1 }),
      mk({ code: "N3-001", severity: "warn", path: "a.dbml", line: 9, column: 2 }),
      mk({ code: "RV-001", severity: "info", path: "a.dbml", line: 1, column: 1 }),
      mk({ code: "N3-004", severity: "unknown", path: "a.dbml", line: 1, column: 1 }),
      mk({ code: "N3-001", severity: "warn", path: "a.dbml", line: 3, column: 7 }),
    ];
    const sorted = [...input].sort(compareFindings);
    assert.deepEqual(
      sorted.map((f) => `${f.severity}/${f.code}/${f.path}:${f.line}`),
      [
        "error/GV-001/a.dbml:5",
        "warn/N3-001/a.dbml:3",
        "warn/N3-001/a.dbml:9",
        "warn/N3-005/b.dbml:9",
        "info/RV-001/a.dbml:1",
        "unknown/N3-004/a.dbml:1",
      ]
    );
  });

  it("toPrComment 输出 path:line:code:message", () => {
    assert.equal(
      toPrComment(mk({ code: "N3-005", path: "models/crm/source.dbml", line: 12, message: "FK 悬空" })),
      "models/crm/source.dbml:12:N3-005:FK 悬空"
    );
  });
});

describe("确定性（A1 地基）", () => {
  it("同输入两次解析，model JSON 字节一致", () => {
    const a = parseSingle(ENTRY, SAMPLE);
    const b = parseSingle(ENTRY, SAMPLE);
    assert.equal(JSON.stringify(a.json), JSON.stringify(b.json));
  });

  it("源文件顺序不影响解析结果（内部按 path 排序）", () => {
    const s1 = [
      { path: "models/x/main.dbml", text: "use * from './sem.dbml'\nTable t {\n id int [pk]\n}\n" },
      { path: "models/x/sem.dbml", text: "Table shared {\n id int [pk]\n}\n" },
    ];
    const a = parseModel(s1, "models/x/main.dbml");
    const b = parseModel([...s1].reverse(), "models/x/main.dbml");
    assert.deepEqual(a.sources, b.sources);
    assert.equal(JSON.stringify(a.json), JSON.stringify(b.json));
  });
});
