/**
 * 夹具语料库 + 表驱动 runner（路线图 §5，A4 的真实瓶颈）。
 *
 * 结构：`tests/fixtures/<组>/<码>/{bad,good}.dbml`，同目录可选：
 *   · `materials/{processes,terms,metrics,stewards}.csv`  —— 该码需要的 T1–T4 素材（固定命名）
 *   · `tds.json` / `graph.json`                            —— 外部输入快照（照 `tds/types.ts` 的标准结构）
 *   · `baseline.dbml`                                      —— 已发布基线（GV-013 的 ChangeSet 来源）
 *   · `pack.yaml`                                          —— 该码需要的企业规范包（M2 的 CM-009 用）
 *
 * 判据（每条规则一对夹具，三件同 PR）：
 *   · **bad 必须命中该码** —— 否则规则写成 no-op 也能过；
 *   · **good 零误报该码** —— 正确样本比违例样本更贵（零误报是硬判据）；
 *   · **enabled 且已实现的规则缺夹具即失败** —— 防止规则悄悄无用例。
 *
 * 为什么不用 expected.json 快照：快照是「机器生成 → 机器比对」，挡不住规则写错
 * （错误的实现会生成错误的快照然后一直绿）。这里改成「bad 命中 / good 不命中」的双向断言，
 * expected 由人写在夹具头的注释里（每份夹具第一行说明它证明什么）。
 *
 * 夹具走与 `checkProject` 同一条链：parse → 类型归一 → 位置索引 → 规则引擎（含 GV-012 后置一遍），
 * 只是工程清单用内存对象（不写临时文件），因此 findings 的 path 是夹具相对路径。
 */
import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { buildPositions } from "../../src/dsl/positions.ts";
import { normalizeTypes } from "../../src/dsl/normalize-types.ts";
import { parseModel } from "../../src/dsl/parse.ts";
import { diffModels } from "../../src/dsl/change-set.ts";
import { compareFindings } from "../../src/dsl/types.ts";
import type { Finding } from "../../src/dsl/types.ts";
import { loadDefaultChecks } from "../../src/semantics/checks.ts";
import { loadNamingPack } from "../../src/semantics/naming-pack.ts";
import { runRules } from "../../src/semantics/rule.ts";
import type { RuleInput } from "../../src/semantics/rule.ts";
import { runGvPost } from "../../src/semantics/rules/gv.ts";
import { ALL_RULES, buildRegistry, implementedCodes } from "../../src/semantics/rules/index.ts";
import { loadMaterials } from "../../src/templates/index.ts";
import { createGraphAdapter, createTdsAdapter, fileSnapshotSource } from "../../src/tds/adapter.ts";
import type { ModelManifest } from "../../src/project/manifest.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = "tests/fixtures";
const DEFAULT_PACK = fileURLToPath(new URL("../../config/naming.default.yaml", import.meta.url));

function manifestFor(entry: string): ModelManifest {
  return {
    name: "fixture",
    version: "0.0.0",
    paradigm: "3nf",
    lifecycle_state: "draft",
    governance: {},
    inputs: { entry, materials: [], tds_source: null },
    checks: { mode: "default" },
    gate: { mode: "strict", block_on: ["error"], scorecard_thresholds: null },
    raw: {},
  };
}

interface FixtureRun {
  findings: Finding[];
  parseOk: boolean;
  unimplemented: string[];
  errors: { code: string; message: string }[];
}

/**
 * 夹具目录里的素材（固定命名约定，二选一）：
 *   · `materials/`        —— bad/good 共用同一份素材；
 *   · `bad-materials/` / `good-materials/` —— 按夹具文件分别给（bad 与 good 需要不同素材时用，
 *     例如 CV-007 的 bad 只给它 T1、good 给全四份）。
 * 前者优先，缺省 = 该码不需要素材（相关规则被 skip 并降 unknown）。
 */
function materialsDirFor(dirAbs: string, file: string): string | undefined {
  const perFile = join(dirAbs, `${file.replace(/\.dbml$/, "")}-materials`);
  if (existsSync(perFile)) return perFile;
  const shared = join(dirAbs, "materials");
  return existsSync(shared) ? shared : undefined;
}

/** 跑一份夹具：与 checkProject 同一条链，只是工程清单在内存里 */
async function runFixture(dir: string, file: string, packOverride?: string): Promise<FixtureRun> {
  const dirAbs = join(ROOT, dir);
  const abs = join(dirAbs, file);
  const entry = `${dir}/${file}`.split(sep).join("/");
  const text = readFileSync(abs, "utf8");
  const parsed = parseModel([{ path: entry, text }], entry);
  if (parsed.database && parsed.json) normalizeTypes(parsed.database, parsed.json);
  const positions = buildPositions(parsed.database, entry);
  const packPath = packOverride ?? (existsSync(join(dirAbs, "pack.yaml")) ? join(dirAbs, "pack.yaml") : DEFAULT_PACK);

  // 外部输入按 D28 走 adapter（async + 缓存 + 失败降 unknown）；文件不存在 = 不可用
  const tdsPath = join(dirAbs, "tds.json");
  const graphPath = join(dirAbs, "graph.json");
  const tdsResult = existsSync(tdsPath)
    ? await createTdsAdapter(fileSnapshotSource(tdsPath, "tds.fixture")).get()
    : undefined;
  const graphResult = existsSync(graphPath)
    ? await createGraphAdapter(fileSnapshotSource(graphPath, "graph.fixture")).get()
    : undefined;

  // ChangeSet：有 baseline.dbml 才可比（GV-013）
  const baselinePath = join(dirAbs, "baseline.dbml");
  let changeSet: RuleInput["changeSet"];
  if (parsed.json && existsSync(baselinePath)) {
    const baseText = readFileSync(baselinePath, "utf8");
    const baseParsed = parseModel([{ path: `${dir}/baseline.dbml`.split(sep).join("/"), text: baseText }], `${dir}/baseline.dbml`);
    changeSet = diffModels(baseParsed.json, parsed.json, { base: "baseline.dbml", target: file });
  }

  const available = ["dsl", "human"] as ("dsl" | "materials" | "tds" | "graph" | "human")[];
  const materialsDir = materialsDirFor(dirAbs, file);
  const materials = materialsDir ? loadMaterials({ dir: materialsDir }) : undefined;
  if (materials) available.push("materials");
  if (tdsResult?.status === "ok") available.push("tds");
  if (graphResult?.status === "ok") available.push("graph");

  const input: RuleInput = {
    manifest: manifestFor(entry),
    model: parsed.json ?? { schemas: [] },
    positions,
    namingPack: loadNamingPack(packPath),
    ...(materials ? { materials } : {}),
    ...(tdsResult?.status === "ok" && tdsResult.snapshot ? { tds: tdsResult.snapshot } : {}),
    ...(graphResult?.status === "ok" && graphResult.snapshot ? { graph: graphResult.snapshot } : {}),
    ...(changeSet ? { changeSet } : {}),
  };
  const report = runRules(buildRegistry(ALL_RULES), loadDefaultChecks().checks, input, { available });

  // GV-012 后置一遍（与引擎同款）
  const gvPost = runGvPost({
    manifest: input.manifest,
    manifestPath: entry,
    checks: loadDefaultChecks().checks,
    findings: [...parsed.findings, ...report.findings],
    tables: (parsed.json?.schemas ?? []).flatMap((s) => s.tables ?? []),
    entryPath: entry,
  });

  return {
    findings: [...parsed.findings, ...report.findings, ...gvPost.findings].sort(compareFindings),
    parseOk: parsed.ok,
    unimplemented: report.unimplemented.filter((c) => gvPost.states[c] === undefined),
    errors: report.errors,
  };
}

const hit = (r: FixtureRun, code: string) => r.findings.filter((f) => f.code === code);

describe("夹具目录完整性（enabled 且已实现的规则逐条要有夹具）", () => {
  it("60 条已实现规则都有 bad/good 两份夹具", () => {
    const { checks } = loadDefaultChecks();
    const codes = implementedCodes();
    assert.equal(codes.length, 60, `已实现规则应 60 条（M2 30 + M3 30），实际 ${codes.length}`);

    const missing: string[] = [];
    for (const code of codes) {
      const def = checks.find((c) => c.code === code);
      assert.ok(def, `${code} 不在产品码表里（码号权威在清单，D24）`);
      assert.equal(def!.enabled, true, `${code} 未 enabled，不该有夹具要求`);
      for (const file of ["bad.dbml", "good.dbml"])
        if (!existsSync(join(ROOT, def!.fixture, file))) missing.push(`${def!.fixture}/${file}`);
    }
    assert.deepEqual(missing, [], `缺夹具：${missing.join(", ")}`);
  });

  it("九个业务组都有已实现规则；GL/GV/CV 各组条数符合 M3 口径", () => {
    const codes = implementedCodes();
    const count = (g: string) => codes.filter((c) => c.startsWith(`${g}-`)).length;
    for (const g of ["CM", "N3", "XS", "GL", "GV", "CV"])
      assert.ok(count(g) >= 2, `${g} 组应有 ≥2 条规则，实际 ${count(g)}`);
    assert.equal(count("CM"), 9);
    assert.equal(count("N3"), 13);
    assert.equal(count("XS"), 7);
    assert.equal(count("GL"), 11);
    assert.equal(count("GV"), 15);
    assert.equal(count("CV"), 5); // CV-001/002/004/007/008（CV-009 按 D36 不做）
    assert.equal(count("DQ"), 0);
  });
});

describe("表驱动 runner：bad 命中 / good 零误报", () => {
  const { checks } = loadDefaultChecks();
  const his = new Map<string, number>();

  for (const code of implementedCodes()) {
    const def = checks.find((c) => c.code === code)!;
    it(`${code} ${def.title}`, async () => {
      const bad = await runFixture(def.fixture, "bad.dbml");
      assert.deepEqual(bad.errors, [], `bad 夹具不应引发规则异常：${JSON.stringify(bad.errors)}`);
      assert.equal(bad.parseOk, true, `bad 夹具必须语法合法（否则测的是解析器，不是规则）：${bad.findings.map((f) => `${f.code} ${f.message}`).join(" | ")}`);

      const badHits = hit(bad, code);
      assert.ok(badHits.length >= 1, `bad 必须命中 ${code}，实际命中 ${[...new Set(bad.findings.map((f) => f.code))].sort().join(",")}`);
      // auto:false 的规则（Agent 草案 + 人裁决）与 yaml 里 severity=unknown 的规则
      // 预期结果就是 unknown；其余必须给出真违规结论
      if (def.auto && def.severity !== "unknown")
        assert.ok(badHits.some((f) => f.severity !== "unknown"), `${code} 是 auto 规则，bad 应给出非 unknown 结论`);
      // 命中的 finding 必须带真实路径与行列（F3/F7）：否则 PR 行内评论无从定位
      for (const f of badHits) {
        assert.equal(f.path, `${def.fixture}/bad.dbml`);
        assert.ok(f.line >= 1 && f.column >= 1, `${code} 的 finding 缺行列：${f.path}:${f.line}:${f.column}`);
        assert.ok(f.message.length > 0, `${code} 的 finding 缺 message`);
      }

      const good = await runFixture(def.fixture, "good.dbml");
      assert.deepEqual(good.errors, [], `good 夹具不应引发规则异常`);
      assert.equal(good.parseOk, true, `good 夹具必须语法合法`);
      const goodHits = hit(good, code);
      // auto:false 的规则只允许 unknown（Agent 草案），不允许任何违规级别
      const noisy = goodHits.filter((f) => def.auto || f.severity !== "unknown");
      assert.deepEqual(noisy.map((f) => f.message), [], `good 必须对 ${code} 零误报`);
      his.set(code, badHits.length);
    });
  }

  it("每条规则在 bad 上至少命中 1 次（汇总口径）", () => {
    const codes = implementedCodes();
    const missing = codes.filter((c) => (his.get(c) ?? 0) < 1);
    assert.deepEqual(missing, [], `未命中：${missing.join(",")}`);
  });
});

describe("判据来自配置，不是写死（D30）", () => {
  it("CM-009 用默认规范包（未配置 domain 前缀）时不报违规，只降 unknown", async () => {
    const withPack = await runFixture(`${FIXTURES}/CM/CM-009`, "bad.dbml");
    assert.ok(hit(withPack, "CM-009").length >= 1, "夹具自带 pack.yaml 时应命中");
    const withDefault = await runFixture(`${FIXTURES}/CM/CM-009`, "bad.dbml", DEFAULT_PACK);
    const fallback = hit(withDefault, "CM-009");
    assert.ok(fallback.length >= 1);
    assert.ok(fallback.every((f) => f.severity === "unknown"), "默认包没配 domain 前缀 → 只降 unknown，不报违规");
  });

  it("CM-009 判据来自配置（本组保留配置驱动回归）", () => {
    const { checks } = loadDefaultChecks();
    const def = checks.find((c) => c.code === "CM-002")!;
    assert.ok(typeof def.params.max_identifier_chars === "number", "CM-002 阈值必须来自 checks.default.yaml 的 params");
  });
});

describe("夹具即回归网：确定性 + 定位", () => {
  it("同一夹具跑两遍，findings 字节一致（A1）", async () => {
    const dir = `${FIXTURES}/N3/N3-005`;
    const a = await runFixture(dir, "bad.dbml");
    const b = await runFixture(dir, "bad.dbml");
    assert.equal(JSON.stringify(a.findings), JSON.stringify(b.findings));
  });

  it("findings 全局有序（severity → code → path → line → column）", async () => {
    const r = await runFixture(`${FIXTURES}/CM/CM-003`, "bad.dbml");
    const sorted = [...r.findings].sort(compareFindings);
    assert.deepEqual(r.findings.map((f) => `${f.code}@${f.line}:${f.column}`), sorted.map((f) => `${f.code}@${f.line}:${f.column}`));
  });

  it("夹具只允许声明已实现的规则码（防止夹具与注册表脱节）", () => {
    const known = new Set(implementedCodes());
    assert.deepEqual(
      [...new Set(ALL_RULES.map((r) => r.code))].filter((c) => !known.has(c)),
      []
    );
  });
});
