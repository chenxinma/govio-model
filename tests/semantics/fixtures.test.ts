/**
 * 夹具语料库 + 表驱动 runner（路线图 §5，A4 的真实瓶颈）。
 *
 * 结构：`tests/fixtures/<组>/<码>/{bad,good}.dbml`（个别码另有 `pack.yaml` 提供判据所需的企业规范包）。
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
 * 夹具走与 `checkProject` 同一条链：parse → 类型归一 → 位置索引 → 规则引擎，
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
import { compareFindings } from "../../src/dsl/types.ts";
import type { Finding, TypeRewrite } from "../../src/dsl/types.ts";
import { loadDefaultChecks } from "../../src/semantics/checks.ts";
import type { Needs } from "../../src/semantics/checks.ts";
import { loadNamingPack } from "../../src/semantics/naming-pack.ts";
import { runRules } from "../../src/semantics/rule.ts";
import type { RuleInput } from "../../src/semantics/rule.ts";
import { ALL_RULES, buildRegistry, implementedCodes } from "../../src/semantics/rules/index.ts";
import type { ModelManifest } from "../../src/project/manifest.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = "tests/fixtures";
const DEFAULT_PACK = fileURLToPath(new URL("../../config/naming.default.yaml", import.meta.url));

/** 已实现规则码组（A4：每组 ≥2 条违例、正确样本零误报；DQ/N3-004/CV-009 按 owner 裁决不做） */
const M2_GROUPS = ["CM", "N3", "XS", "PH", "RV"] as const;

function manifestFor(entry: string, dialects?: string[]): ModelManifest {
  return {
    name: "fixture",
    version: "0.0.0",
    paradigm: "3nf",
    lifecycle_state: "draft",
    governance: {},
    inputs: { entry, materials: [], tds_source: null },
    checks: { mode: "default" },
    ...(dialects ? { targets: dialects } : {}),
    gate: { mode: "strict", block_on: ["error"], scorecard_thresholds: null },
    raw: {},
  };
}

interface FixtureRun {
  findings: Finding[];
  parseOk: boolean;
  unimplemented: string[];
  errors: { code: string; message: string }[];
  states: Record<string, string>;
  /** 类型归一改写（RV-004 的输入；夹具的逆向产物） */
  rewrites: TypeRewrite[];
}

/** 夹具可选的工程级配置（`fixture.json`）：目标方言（PH-001/002/007）与统计素材（PH-003/004） */
interface FixtureConfig {
  dialects?: string[];
  stats?: { tables?: { table: string; rows?: number; query_columns?: string[] }[] };
}

function fixtureConfig(dir: string): FixtureConfig {
  const p = join(ROOT, dir, "fixture.json");
  if (!existsSync(p)) return {};
  return JSON.parse(readFileSync(p, "utf8")) as FixtureConfig;
}

/** 夹具目录里可选的逆向/图谱快照（RV 组的 Tier-2/3 输入，D28） */
interface ReverseFixture {
  typeRewrites?: TypeRewrite[];
  proposals?: { id: string; kind: string; subject: string; evidence?: string; confidence?: number; decision?: string }[];
  sources?: { table: string; source: string; registered: boolean | null }[];
  graph?: { tables?: string[]; standards?: string[] };
}

/** 读夹具的逆向快照：`<base>.reverse.json` 优先，其次同目录 `reverse.json`（bad/good 共用） */
function reverseFixtureOf(dir: string, file: string): ReverseFixture | undefined {
  const own = join(ROOT, dir, `${file.replace(/\.dbml$/, "")}.reverse.json`);
  const shared = join(ROOT, dir, "reverse.json");
  const at = existsSync(own) ? own : existsSync(shared) ? shared : undefined;
  if (at === undefined) return undefined;
  return JSON.parse(readFileSync(at, "utf8")) as ReverseFixture;
}

/** 跑一份夹具：与 checkProject 同一条链，只是工程清单在内存里 */
function runFixture(dir: string, file: string, packOverride?: string, config?: FixtureConfig): FixtureRun {
  const abs = join(ROOT, dir, file);
  const entry = `${dir}/${file}`.split(sep).join("/");
  const text = readFileSync(abs, "utf8");
  const cfg = config ?? fixtureConfig(dir);
  const parsed = parseModel([{ path: entry, text }], entry);
  const rewrites = parsed.database && parsed.json ? normalizeTypes(parsed.database, parsed.json).rewrites : [];
  const positions = buildPositions(parsed.database, entry);
  const packPath = packOverride ?? (existsSync(join(ROOT, dir, "pack.yaml")) ? join(ROOT, dir, "pack.yaml") : DEFAULT_PACK);
  // RV 组需要逆向输入（needs: [dsl, reverse]）；其余组维持默认的「编辑时只跑 dsl」（D28）
  const reverseFixture = dir.includes(`/RV/`) ? (reverseFixtureOf(dir, file) ?? {}) : undefined;
  const available: Needs[] = reverseFixture
    // 图谱与 TDS 走同一条标准结构中转（D33）：图谱快照可用即视为该通道可用
    ? ["dsl", "reverse", ...(reverseFixture.graph ? (["graph", "tds"] as const) : [])]
    : ["dsl"];
  const input: RuleInput = {
    manifest: manifestFor(entry, cfg.dialects),
    model: parsed.json ?? { schemas: [] },
    positions,
    namingPack: loadNamingPack(packPath),
  const available: Needs[] = ["dsl", "stats"];
  if (reverseFixture) {
    available.push("reverse");
    // 图谱与 TDS 走同一条标准结构中转（D33）：图谱快照可用即视为该通道可用
    if (reverseFixture.graph) available.push("graph", "tds");
  }
  const input: RuleInput = {
    manifest: manifestFor(entry, cfg.dialects),
    model: parsed.json ?? { schemas: [] },
    positions,
    namingPack: loadNamingPack(packPath),
    ...(cfg.stats ? { materials: { stats: cfg.stats } } : {}),
    ...(reverseFixture
      ? {
          reverse: {
            typeRewrites: reverseFixture.typeRewrites ?? rewrites,
            ...(reverseFixture.proposals ? { proposals: reverseFixture.proposals } : {}),
            ...(reverseFixture.sources ? { sources: reverseFixture.sources } : {}),
          },
          ...(reverseFixture.graph ? { graph: reverseFixture.graph } : {}),
        }
      : {}),
  };
  const report = runRules(buildRegistry(ALL_RULES), loadDefaultChecks().checks, input, { available });
  return {
    findings: [...parsed.findings, ...report.findings].sort(compareFindings),
    parseOk: parsed.ok,
    unimplemented: report.unimplemented,
    errors: report.errors,
    states: report.states,
    rewrites,
  };
}

const hit = (r: FixtureRun, code: string) => r.findings.filter((f) => f.code === code);

describe("夹具目录完整性（enabled 且已实现的规则逐条要有夹具）", () => {
  it("44 条已实现规则都有 bad/good 两份夹具", () => {
    const { checks } = loadDefaultChecks();
    const codes = implementedCodes();
    assert.deepEqual(codes.length, 44, `已实现规则应 44 条，实际 ${codes.length}`);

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

  it("CM/N3/XS/PH/RV 每组 ≥2 条规则，CV 仅 CV-004；DQ 组不做检查规则", () => {
    const codes = implementedCodes();
    for (const g of M2_GROUPS) {
      const n = codes.filter((c) => c.startsWith(`${g}-`)).length;
      assert.ok(n >= 2, `${g} 组应有 ≥2 条规则，实际 ${n}`);
    }
    assert.equal(codes.filter((c) => c.startsWith("CM-")).length, 9);
    assert.equal(codes.filter((c) => c.startsWith("N3-")).length, 13);
    assert.equal(codes.filter((c) => c.startsWith("XS-")).length, 7);
    assert.equal(codes.filter((c) => c.startsWith("PH-")).length, 8);
    assert.equal(codes.filter((c) => c.startsWith("DQ-")).length, 0);
    assert.equal(codes.filter((c) => c.startsWith("CV-")).length, 1);
    assert.equal(codes.filter((c) => c.startsWith("RV-")).length, 6, "RV 组一期 6 条（RV-007 延后二期）");
  });
});

describe("表驱动 runner：bad 命中 / good 零误报", () => {
  const { checks } = loadDefaultChecks();
  const his = new Map<string, number>();

  for (const code of implementedCodes()) {
    const def = checks.find((c) => c.code === code)!;
    it(`${code} ${def.title}`, () => {
      const bad = runFixture(def.fixture, "bad.dbml");
      assert.deepEqual(bad.errors, [], `bad 夹具不应引发规则异常：${JSON.stringify(bad.errors)}`);
      assert.equal(bad.parseOk, true, `bad 夹具必须语法合法（否则测的是解析器，不是规则）：${bad.findings.map((f) => `${f.code} ${f.message}`).join(" | ")}`);

      const badHits = hit(bad, code);
      assert.ok(badHits.length >= 1, `bad 必须命中 ${code}，实际命中 ${[...new Set(bad.findings.map((f) => f.code))].sort().join(",")}`);
      // 命中的 finding 必须带真实路径与行列（F3/F7）：否则 PR 行内评论无从定位
      for (const f of badHits) {
        assert.equal(f.path, `${def.fixture}/bad.dbml`);
        assert.ok(f.line >= 1 && f.column >= 1, `${code} 的 finding 缺行列：${f.path}:${f.line}:${f.column}`);
        assert.ok(f.message.length > 0, `${code} 的 finding 缺 message`);
      }

      const good = runFixture(def.fixture, "good.dbml");
      assert.deepEqual(good.errors, [], `good 夹具不应引发规则异常`);
      assert.equal(good.parseOk, true, `good 夹具必须语法合法`);
      const goodHits = hit(good, code);
      assert.deepEqual(goodHits.map((f) => f.message), [], `good 必须对 ${code} 零误报`);
      assert.ok(good.findings.every((f) => f.code !== code || f.severity === "info"), `${code} good 不得有 info 以上的命中`);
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
  it("CM-009 用默认规范包（未配置 domain 前缀）时不报违规，只降 unknown", () => {
    const withPack = runFixture(`${FIXTURES}/CM/CM-009`, "bad.dbml");
    assert.ok(hit(withPack, "CM-009").length >= 1, "夹具自带 pack.yaml 时应命中");
    const withDefault = runFixture(`${FIXTURES}/CM/CM-009`, "bad.dbml", DEFAULT_PACK);
    const fallback = hit(withDefault, "CM-009");
    assert.ok(fallback.length >= 1);
    assert.ok(fallback.every((f) => f.severity === "unknown"), "默认包没配 domain 前缀 → 只降 unknown，不报违规");
  });

  it("CM-009 判据来自配置（已删除 N3-004；本组保留配置驱动回归）", () => {
    const { checks } = loadDefaultChecks();
    const def = checks.find((c) => c.code === "CM-002")!;
    assert.ok(typeof def.params.max_identifier_chars === "number", "CM-002 阈值必须来自 checks.default.yaml 的 params");
  });
});

describe("缺输入降 unknown（D28 + 清单 K 节「无素材则 unknown」）", () => {
  it("PH-001：未声明目标方言 → unknown，不报违规也不当通过", () => {
    const r = runFixture(`${FIXTURES}/PH/PH-002`, "bad.dbml", undefined, {});
    assert.equal(r.states["PH-001"], "unknown");
    const hits = hit(r, "PH-001");
    assert.equal(hits.length, 1, "未声明目标方言只出一条 unknown（不逐表刷）");
    assert.equal(hits[0]!.severity, "unknown");
    assert.match(hits[0]!.message, /未声明目标方言/);
  });

  it("PH-002 / PH-007：未声明目标方言 → 静默 unknown（不重复报，由 PH-001 统一报）", () => {
    const r = runFixture(`${FIXTURES}/PH/PH-002`, "bad.dbml", undefined, {});
    assert.equal(r.states["PH-002"], "unknown");
    assert.equal(r.states["PH-007"], "unknown");
    assert.deepEqual(hit(r, "PH-002"), [], "静默降级不出 finding");
  });

  it("PH-003 / PH-004：无统计素材 → 引擎按 needs 跳过并记 unknown（不猜查询模式与行数）", () => {
    const r = runFixture(`${FIXTURES}/PH/PH-003`, "bad.dbml", undefined, {});
    assert.equal(r.states["PH-003"], "unknown");
    assert.equal(r.states["PH-004"], "unknown");
    assert.deepEqual(hit(r, "PH-003"), []);
    assert.equal(r.errors.length, 0);
  });
});

describe("夹具即回归网：确定性 + 定位", () => {
  it("同一夹具跑两遍，findings 字节一致（A1）", () => {
    const dir = `${FIXTURES}/N3/N3-005`;
    const a = runFixture(dir, "bad.dbml");
    const b = runFixture(dir, "bad.dbml");
    assert.equal(JSON.stringify(a.findings), JSON.stringify(b.findings));
  });

  it("findings 全局有序（severity → code → path → line → column）", () => {
    const r = runFixture(`${FIXTURES}/CM/CM-003`, "bad.dbml");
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

describe("RV 组降级契约（D28：缺输入降 unknown，不误报）", () => {
  const runWith = (dir: string, file: string, available: Needs[], reverse?: ReverseFixture, graph?: { tables?: string[] }) => {
    const entry = `${dir}/${file}`;
    const parsed = parseModel([{ path: entry, text: readFileSync(join(ROOT, dir, file), "utf8") }], entry);
    const rewrites = parsed.database && parsed.json ? normalizeTypes(parsed.database, parsed.json).rewrites : [];
    const input: RuleInput = {
      manifest: manifestFor(entry),
      model: parsed.json ?? { schemas: [] },
      positions: buildPositions(parsed.database, entry),
      namingPack: loadNamingPack(DEFAULT_PACK),
      ...(reverse ? { reverse: { typeRewrites: rewrites, ...reverse } } : {}),
      ...(graph ? { graph } : {}),
    };
    return runRules(buildRegistry(ALL_RULES), loadDefaultChecks().checks, input, { available });
  };

  it("没有任何逆向输入时 RV 6 条全部跳过并记 unknown（零 finding）", () => {
    const report = runWith("tests/fixtures/RV/RV-005", "bad.dbml", ["dsl"]);
    const skipped = report.skipped.filter((s) => s.code.startsWith("RV-")).map((s) => s.code);
    assert.deepEqual(skipped, ["RV-001", "RV-002", "RV-003", "RV-004", "RV-005", "RV-006"]);
    for (const code of skipped) assert.equal(report.states[code], "unknown", `${code} 缺输入应记 unknown`);
    assert.deepEqual(report.findings.filter((f) => f.code.startsWith("RV-")), [], "缺输入不得产出 RV finding");
  });

  it("RV-005 有逆向快照但图谱快照为空 → 单条降 unknown（可见，进人工确认清单）", () => {
    const report = runWith(
      "tests/fixtures/RV/RV-005",
      "bad.dbml",
      ["dsl", "reverse", "tds", "graph"],
      {},
      {}
    );
    const hits = report.findings.filter((f) => f.code === "RV-005");
    assert.equal(hits.length, 1, "每条源表一条 unknown");
    assert.equal(hits[0]!.severity, "unknown");
    assert.equal(report.states["RV-005"], "unknown");
  });
});
