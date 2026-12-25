/**
 * A1 的单元级判据：12 节齐 + 双跑字节一致 + 缺失能力优雅降级。
 *
 * 关键设计：不能只断言「渲染出了文本」—— 必须断言**节标题与顺序**、**两次渲染逐字节相同**、
 * **第 7 节是占位节**、**M3/M4/M7 未实现处显式 unknown/占位**（不编造数值）。
 */
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { DOC_SECTIONS, renderDesignDoc } from "../../src/docs/design-doc.ts";
import { checkProject } from "../../src/semantics/engine.ts";
import type { ProjectReport } from "../../src/semantics/engine.ts";
import { evaluateScoreGate } from "../../src/scorecard/scorecard.ts";

const SAMPLE = "models/sample/model.yaml";
const CRM = "models/crm/model.yaml";

function render(r: ProjectReport): string {
  const manifest = r.manifest!;
  return renderDesignDoc({
    manifest,
    model: r.parsed!.json!,
    sources: r.dslSources,
    findings: r.findings,
    rules: r.rules,
    scorecard: r.scorecard,
    gate: evaluateScoreGate({ manifest, findings: r.findings, scorecard: r.scorecard }),
    checks: r.checks,
    typeRewrites: r.typeRewrites,
    namingPack: r.namingPack,
  });
}

function tempProject(dbml: string): { manifestPath: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "govio-doc-"));
  const entry = join(dir, "source.dbml").split("\\").join("/");
  writeFileSync(entry, dbml, "utf8");
  const manifestPath = join(dir, "model.yaml");
  writeFileSync(
    manifestPath,
    ["name: doc-tmp", 'version: "0.1.0"', "paradigm: 3nf", "inputs:", `  entry: ${entry}`].join("\n"),
    "utf8"
  );
  return { manifestPath, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const sectionHeadings = (md: string): string[] =>
  md.split("\n").filter((l) => /^## \d+\. /.test(l)).map((l) => l.replace(/^## /, ""));

describe("A1 · 12 节齐（spec §8.1）", () => {
  const r = checkProject({ manifestPath: SAMPLE });
  const md = render(r);

  it("恰好 12 节，标题与顺序与 DOC_SECTIONS 一致", () => {
    assert.equal(r.ok, true, r.findings.map((f) => f.message).join("\n"));
    const headings = sectionHeadings(md);
    assert.equal(headings.length, 12, `实际 ${headings.length} 节：${headings.join(" / ")}`);
    assert.deepEqual(headings, DOC_SECTIONS.map((s) => `${s.no}. ${s.title}`));
  });

  it("第 7 节是占位节（D29/O10：标题 + 已声明键 + 延后说明 + 指向人工清单）", () => {
    const sec = md.split("## 7. ")[1]!.split("\n## 8. ")[0]!;
    assert.match(sec, /Star 档延后/);
    assert.match(sec, /二期填充/);
    assert.match(sec, /`additivity`/);
    assert.match(sec, /`hierarchy`/);
    assert.match(sec, /人工确认清单/);
    // 占位节不得编造二期内容（不得出现具体度量或上钻路径的「已填」字样）
    assert.doesNotMatch(sec, /已填|已完成/);
  });

  it("第 2 节矩阵降维：业务过程 × 实体/表，且不出现一致性维度列（D29）", () => {
    const sec = md.split("## 2. ")[1]!.split("\n## 3. ")[0]!;
    assert.match(sec, /\| 业务过程 \|/);
    assert.match(sec, /口径：\*\*业务过程 × 实体\/表\*\*/);
    assert.doesNotMatch(sec, /一致性维度 \\?\|/);
    assert.match(sec, /P_ORDER_CREATE/, "样例声明了业务过程，矩阵应出这一行");
    assert.match(sec, /未声明业务过程/, "未声明 business_process 的表要被标出（CV-001 缺口）");
  });

  it("第 3–5 节含定义/归属/关系与 unknown 基数", () => {
    assert.match(md, /实体\/表清单/);
    assert.match(md, /owner \/ steward \/ custodian 三字段独立/);
    assert.match(md, /unknown（待人工确认，D8\/RV-001）/);
  });

  it("第 6 节 findings 按 severity → code → path → line → column 排序", () => {
    const sec = md.split("## 6. ")[1]!.split("\n## 7. ")[0]!;
    const codes = [...sec.matchAll(/\| (error|warn|info|unknown) \| ([A-Z0-9-]+) \|/g)].map((m) => `${m[1]}:${m[2]}`);
    const rank: Record<string, number> = { error: 0, warn: 1, info: 2, unknown: 3 };
    const keys = codes.map((c) => {
      const [sev, code] = c.split(":");
      return [rank[sev!]!, code!] as const;
    });
    for (let i = 1; i < keys.length; i += 1) {
      const [pa, ca] = keys[i - 1]!;
      const [pb, cb] = keys[i]!;
      assert.ok(pa < pb || (pa === pb && ca <= cb), `排序错乱：${codes[i - 1]} → ${codes[i]}`);
    }
    assert.ok(codes.length > 0, "样例应有 info/unknown findings");
    assert.match(sec, /按 severity → code → path → line → column 排序/);
  });

  it("第 11 节给出十类分数与门槛结论，且标注一期不启用阈值", () => {
    const sec = md.split("## 11. ")[1]!.split("\n## 12. ")[0]!;
    for (const c of ["Correctness", "Completeness", "Scheme", "Structure", "Standards", "Consistency", "Data", "Abstraction", "Readability", "Definitions"])
      assert.match(sec, new RegExp(`\\| ${c} \\|`), `缺类别 ${c}`);
    assert.match(sec, /一期\*\*不启用阈值\*\*/);
    assert.match(sec, /门槛结论/);
    assert.match(sec, /双口径呈报/);
  });

  it("第 12 节含 DSL 全文、DDL 占位说明与人工确认清单", () => {
    const sec = md.split("## 12. ")[1]!;
    assert.match(sec, /```dbml/);
    assert.match(sec, /models\/sample\/main\.dbml/, "多文件工程应按路径列出全部源文件");
    assert.match(sec, /占位（M4 未合入本分支）/);
    assert.match(sec, /SC-003/);
    assert.match(sec, /延后二期/);
  });

  it("M3 素材 / M7 TDS 未实现处显式 unknown，不编造数值", () => {
    assert.match(md, /素材 \| 未导入/);
    assert.match(md, /KPI 可算率 \| unknown/);
    assert.match(md, /TDS 接入状态\*\*：未配置/);
    assert.match(md, /合格率与未关闭工单数\*\*：unknown/);
  });
});

describe("A1 · 双跑字节一致（禁时钟/随机/未排序迭代）", () => {
  for (const manifestPath of [CRM, SAMPLE]) {
    it(`${manifestPath} 两次渲染逐字节相同`, () => {
      const a = render(checkProject({ manifestPath }));
      const b = render(checkProject({ manifestPath }));
      assert.equal(a, b);
    });
  }

  it("渲染物不含真实时间戳（只有显式指纹字段）", () => {
    const md = render(checkProject({ manifestPath: SAMPLE }));
    assert.doesNotMatch(md, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, "不得出现 ISO 时间戳");
    assert.match(md, /DSL 指纹 `sha256:[0-9a-f]{64}`/, "指纹字段必须显式标注");
  });

  it("表/字段顺序与源文件顺序无关（按名字排序，确定性）", () => {
    const shuffled = [
      'Table zeta [', '  domain: "d"', '] {',
      '  b int [definition: "b"]', '  a int [definition: "a"]', '}',
      'Table alpha [', '  domain: "d"', '] {',
      '  y int [definition: "y"]', '}',
    ].join("\n");
    const p = tempProject(shuffled);
    try {
      const md = render(checkProject({ manifestPath: p.manifestPath }));
      const sec = md.split("## 3. ")[1]!.split("\n## 4. ")[0]!;
      const order = [...sec.matchAll(/^\| (alpha|zeta) \|/gm)].map((m) => m[1]);
      assert.deepEqual(order, ["alpha", "zeta"], "表清单应按名字排序");
    } finally {
      p.cleanup();
    }
  });
});

describe("门槛结论在说明书里的呈现（A9 的一半）", () => {
  const BAD = [
    'Table a [', '  domain: "crm"', '] {',
    '  id int [pk, definition: "主键"]', '  code varchar(32) [definition: "甲编码"]', '}',
    'Table b [', '  domain: "order"', '] {',
    '  id int [pk, definition: "主键"]', '  code varchar(32) [definition: "乙编码"]', '}',
  ].join("\n");
  const p = tempProject(BAD);
  const r = checkProject({ manifestPath: p.manifestPath });
  const md = render(r);

  it("有 error → 第 11 节结论为阻止 approved 并列出阻塞清单", () => {
    try {
      assert.ok(r.findings.some((f) => f.severity === "error"));
      const sec = md.split("## 11. ")[1]!.split("\n## 12. ")[0]!;
      assert.match(sec, /⛔ 阻止进入 approved/);
      assert.match(sec, /\*\*阻塞清单/);
      assert.match(sec, /CM-005/);
    } finally {
      p.cleanup();
    }
  });
});
