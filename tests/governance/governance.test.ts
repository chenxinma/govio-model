/**
 * src/governance/（M3）：domain 级继承、CDE/分级/保留期助手、证据包、CODEOWNERS。
 *
 * 重点断言 R14 的**三层优先序**：表级 → domain（T4）→ 工程级（model.yaml）。
 */
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_SENSITIVE_KEYWORDS, domainGovernance, govSource, govValue, hasRetention,
  hitsSensitiveName, isPersonalSensitivity, resolveGovernance,
} from "../../src/governance/inherit.ts";
import { buildCodeowners, toHandle } from "../../src/governance/codeowners.ts";
import { buildEvidencePack, writeEvidencePack } from "../../src/governance/evidence.ts";
import { diffModels } from "../../src/dsl/change-set.ts";
import { parseModel } from "../../src/dsl/parse.ts";
import { loadMaterials, materialsFromTexts } from "../../src/templates/index.ts";
import type { ModelManifest } from "../../src/project/manifest.ts";

function manifest(gov: Partial<ModelManifest["governance"]> = {}): ModelManifest {
  return {
    name: "m", version: "0.1.0", paradigm: "3nf", lifecycle_state: "draft",
    governance: gov,
    inputs: { entry: "models/x/main.dbml", materials: [], tds_source: null },
    checks: { mode: "default" },
    gate: { mode: "strict", block_on: ["error"], scorecard_thresholds: null },
    raw: {},
  };
}

const T4 = materialsFromTexts({
  stewards: "domain,owner,steward,custodian,system_of_record\ncrm,张三,李四,DBA 组,crm_prod.public.customer\n",
});

describe("domain 级继承（R14 第二层）", () => {
  it("表级 → domain(T4) → 工程级 的优先序", () => {
    const res = resolveGovernance({
      manifest: manifest({ owner: "工程 Owner", custodian: "工程 DBA" }),
      materials: T4,
      tableMeta: { owner: { value: "表级 Owner", type: "string" } },
      domain: "crm",
    });
    assert.deepEqual(govValue(res, "owner"), "表级 Owner");
    assert.equal(govSource(res, "owner"), "table");
    assert.equal(govValue(res, "steward"), "李四");
    assert.equal(govSource(res, "steward"), "domain");
    assert.equal(govValue(res, "system_of_record"), "crm_prod.public.customer");
    assert.equal(govValue(res, "custodian"), "DBA 组"); // T4 给了 custodian → 遮住工程级
    assert.equal(govSource(res, "custodian"), "domain");
  });

  it("domain 不在 T4 且工程级也没有 → 键不出现在结果里（缺失，不猜）", () => {
    const res = resolveGovernance({ manifest: manifest(), tableMeta: {}, domain: "finance" });
    assert.deepEqual(res, {});
  });

});

describe("CDE / 分级 / 保留期助手", () => {
  it("敏感词根命中（含中文），大小写无关", () => {
    assert.equal(hitsSensitiveName("id_card_no", DEFAULT_SENSITIVE_KEYWORDS), "id_card");
    assert.equal(hitsSensitiveName("phone", DEFAULT_SENSITIVE_KEYWORDS), "phone");
    assert.equal(hitsSensitiveName("客户手机号", DEFAULT_SENSITIVE_KEYWORDS), "手机");
    assert.equal(hitsSensitiveName("order_amount", DEFAULT_SENSITIVE_KEYWORDS), undefined);
  });

  it("个人信息分级判定与保留期", () => {
    assert.equal(isPersonalSensitivity("个人信息"), true);
    assert.equal(isPersonalSensitivity("敏感个人信息"), true);
    assert.equal(isPersonalSensitivity("公开"), false);
    assert.equal(hasRetention("保留 5 年"), true);
    assert.equal(hasRetention("  "), false);
    assert.equal(hasRetention(undefined), false);
  });
});

describe("CODEOWNERS（由 T4 生成）", () => {
  it("domain → models/<domain>/** 指给 owner + steward；`@` 自动补", () => {
    const { content, uncovered } = buildCodeowners({ manifest: manifest({ owner: "工程 Owner" }), materials: T4 });
    assert.match(content, /^# 由 T4 归属表/m);
    assert.match(content, /^\/models\/crm\/\*\* {2}@张三 @李四$/m);
    assert.match(content, /^\* {2}@工程-Owner$/m);
    assert.deepEqual(uncovered, []);
  });

  it("T4 缺归属的 domain 只出注释（不编造 reviewer）", () => {
    const materials = materialsFromTexts({ stewards: "domain,owner,steward\norder,,,crm\n" }).stewards.length
      ? materialsFromTexts({ stewards: "domain,owner,steward,custodian\norder,,,DBA\n" })
      : undefined;
    const { content, uncovered } = buildCodeowners({ manifest: manifest(), materials, domains: ["order"] });
    assert.deepEqual(uncovered, ["order"]);
    assert.match(content, /order：T4 未给出 owner\/steward/);
    assert.doesNotMatch(content, /^\/models\/order\/\*\*/m);
  });

  it("toHandle：已是 @handle 原样，中文补 @", () => {
    assert.equal(toHandle("@zhang.san"), "@zhang.san");
    assert.equal(toHandle("张三"), "@张三");
    assert.equal(toHandle("  "), undefined);
  });
});

describe("证据包骨架（三件套，确定性无时间戳）", () => {
  const dbml = 'Table customer [ domain: "crm" ] {\n  id bigint [pk]\n}\n';
  const parsed = parseModel([{ path: "models/x/main.dbml", text: dbml }], "models/x/main.dbml");
  const changeSet = diffModels(parsed.json, parsed.json, { base: "v1", target: "v2" });
  const files = buildEvidencePack({
    manifest: manifest(),
    materials: loadMaterials({ dir: "tests/fixtures/materials/clean" }),
    facts: [{ label: "业务过程覆盖率", value: "67%（2/3）" }],
    gate: { pass: false, blocking: 2, referenceOnly: false },
    changeSet,
  });

  it("三件套目录齐（00-制度 / 10-执行 / 20-结果），路径字典序", () => {
    const paths = files.map((f) => f.path);
    assert.deepEqual(paths, [...paths].sort());
    assert.ok(paths.some((p) => p.startsWith("00-制度/")));
    assert.ok(paths.some((p) => p.startsWith("10-执行/")));
    assert.ok(paths.some((p) => p.startsWith("20-结果/")));
    for (const p of paths) assert.match(p, /^(00-制度|10-执行|20-结果)\//);
  });

  it("不编造时间戳；两跑字节一致", () => {
    const again = buildEvidencePack({
      manifest: manifest(),
      materials: loadMaterials({ dir: "tests/fixtures/materials/clean" }),
      facts: [{ label: "业务过程覆盖率", value: "67%（2/3）" }],
      gate: { pass: false, blocking: 2, referenceOnly: false },
      changeSet,
    });
    assert.equal(JSON.stringify(files), JSON.stringify(again));
    for (const f of files) assert.doesNotMatch(f.content, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  });

  it("门槛与四率的事实进到对应文件", () => {
    const coverage = files.find((f) => f.path === "20-结果/coverage.md")!;
    assert.match(coverage.content, /业务过程覆盖率/);
    const gate = files.find((f) => f.path === "10-执行/门槛留痕.md")!;
    assert.match(gate.content, /error 级阻塞项 2 条/);
    const change = files.find((f) => f.path === "10-执行/变更记录.md")!;
    assert.match(change.content, /无结构变化/);
  });

  it("writeEvidencePack 落盘且返回路径（临时目录）", () => {
    const dir = mkdtempSync(join(tmpdir(), "govio-evidence-"));
    try {
      const written = writeEvidencePack(dir, files);
      assert.deepEqual(written, files.map((f) => f.path));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
