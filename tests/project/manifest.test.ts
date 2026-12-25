// src/project/manifest.ts 单元测试（G1）
//
// 关键契约：F5/O14 —— DBML 的 Project 块拒绝自定义属性（code 3006），
// 所以项目级键（paradigm / lifecycle_state / owner / steward / custodian /
// system_of_record）只能落在 model.yaml，这个加载器因此成为 M2 的必需件。
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  GATE_MODES, LIFECYCLE_STATES, PARADIGMS, loadManifest, withProjectDefaults,
} from "../../src/project/manifest.ts";

/** 在临时目录写一份 model.yaml 并加载，自动清理 */
function withManifest(content: string, fn: (path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "govio-manifest-"));
  const file = join(dir, "model.yaml");
  writeFileSync(file, content, "utf8");
  try { fn(file); } finally { rmSync(dir, { recursive: true, force: true }); }
}

const MINIMAL = [
  "name: t",
  "version: 0.1.0",
  "paradigm: 3nf",
  "inputs:",
  "  entry: models/t/source.dbml",
].join("\n");

const codes = (fs: { code: string }[]) => fs.map((f) => f.code);

describe("两份真实样例工程清单必须干净加载（集成回归）", () => {
  for (const p of ["models/crm/model.yaml", "models/sample/model.yaml"]) {
    it(p, () => {
      const r = loadManifest(p);
      const errs = r.findings.filter((f) => f.severity === "error");
      assert.deepEqual(errs, [], errs.map((f) => `${f.code} ${f.message}`).join("\n"));
      assert.ok(r.manifest, "应产出 manifest");
      assert.equal(r.manifest!.paradigm, "3nf");
      assert.equal(r.manifest!.inputs.entry.endsWith(".dbml"), true);
      assert.ok(r.manifest!.inputs.entry.length > 0);
    });
  }

  it("样例的工程级治理属性被读出（owner/steward/custodian/system_of_record）", () => {
    const r = loadManifest("models/sample/model.yaml");
    assert.ok(r.manifest);
    assert.equal(r.manifest!.governance.owner, "张三");
    assert.equal(r.manifest!.governance.steward, "李四");
    assert.equal(r.manifest!.governance.custodian, "DBA 组");
    assert.equal(r.manifest!.governance.system_of_record, "crm_prod");
  });

  it("targets（目标方言）合法时写进 manifest；未知方言报 CFG-045（M4：PH-001/002/007 的判据来源）", () => {
    withManifest(MINIMAL + "\ntargets: [postgres, duckdb, trino]\n", (path) => {
      const r = loadManifest(path);
      assert.deepEqual(r.findings.filter((f) => f.severity === "error"), [], "合法方言不该报 error");
      assert.deepEqual(r.manifest!.targets, ["postgres", "duckdb", "trino"]);
    });
    withManifest(MINIMAL + "\ntargets: [postgres, sqlserver]\n", (path) => {
      const r = loadManifest(path);
      assert.ok(codes(r.findings).includes("CFG-045"), "未知方言应报 CFG-045");
      assert.equal(r.manifest, undefined, "有 error 时不产出 manifest（不猜目标库）");
    });
    withManifest(MINIMAL, (path) => {
      const r = loadManifest(path);
      assert.equal(r.manifest!.targets, undefined, "未声明 targets 不猜默认值（PH 组据此降 unknown，D28）");
    });
  });

  it("inputs.materials 为空 / tds_source 为 null 时只出 info，不阻塞（R11 / D33）", () => {
    const r = loadManifest("models/crm/model.yaml");
    assert.ok(codes(r.findings).includes("CFG-034"), "素材为空应提示判据降 unknown");
    assert.ok(codes(r.findings).includes("CFG-036"), "tds_source null 应提示走 CSV/降 unknown");
    assert.deepEqual(r.findings.filter((f) => f.severity === "error"), []);
    assert.equal(r.manifest!.inputs.materials.length, 0);
    assert.equal(r.manifest!.inputs.tds_source, null);
  });

  it("两份样例的 entry 指向的文件真实存在（清单与磁盘一致）", async () => {
    const { existsSync } = await import("node:fs");
    for (const p of ["models/crm/model.yaml", "models/sample/model.yaml"]) {
      const m = loadManifest(p).manifest!;
      assert.ok(existsSync(m.inputs.entry), `${p} 的 entry ${m.inputs.entry} 不存在`);
    }
  });
});

describe("缺文件 / 形状非法：报错不抛，不猜默认值", () => {
  it("文件不存在 → CFG-020 error，manifest 为 undefined", () => {
    const r = loadManifest("models/nope/model.yaml");
    assert.equal(r.manifest, undefined);
    assert.deepEqual(codes(r.findings), ["CFG-020"]);
    assert.equal(r.findings[0]!.severity, "error");
  });

  it("YAML 语法错误 → CFG-021", () => {
    withManifest("name: t\n  bad indent: [\n", (f) => {
      const r = loadManifest(f);
      assert.equal(r.manifest, undefined);
      assert.ok(codes(r.findings).includes("CFG-021"));
    });
  });

  it("顶层是列表 → CFG-022", () => {
    withManifest("- a\n- b\n", (f) => {
      assert.ok(codes(loadManifest(f).findings).includes("CFG-022"));
    });
  });
});

describe("必填字段", () => {
  it("缺 name / version / inputs.entry → CFG-023 / 024 / 032，且不产出 manifest", () => {
    withManifest("paradigm: 3nf\n", (f) => {
      const r = loadManifest(f);
      assert.equal(r.manifest, undefined);
      for (const c of ["CFG-023", "CFG-024", "CFG-031", "CFG-032"])
        assert.ok(codes(r.findings).includes(c), `应报 ${c}，实际 ${codes(r.findings).join(",")}`);
    });
  });

  it("最小合法清单可加载，缺省值正确（lifecycle_state=draft、gate=strict、block_on=[error]）", () => {
    withManifest(MINIMAL, (f) => {
      const r = loadManifest(f);
      assert.deepEqual(r.findings.filter((x) => x.severity === "error"), []);
      const m = r.manifest!;
      assert.equal(m.lifecycle_state, "draft");
      assert.equal(m.gate.mode, "strict");
      assert.deepEqual(m.gate.block_on, ["error"]);
      assert.equal(m.gate.scorecard_thresholds, null);
      assert.equal(m.checks.mode, "default");
      assert.deepEqual(m.governance, {});
    });
  });
});

describe("paradigm（决定加载哪套规则集，不得默认）", () => {
  it("缺 paradigm → CFG-025 error（不猜默认值）", () => {
    withManifest("name: t\nversion: 1\ninputs:\n  entry: a.dbml\n", (f) => {
      const r = loadManifest(f);
      assert.ok(codes(r.findings).includes("CFG-025"));
      assert.equal(r.manifest, undefined);
    });
  });

  it("非法 paradigm → CFG-026", () => {
    withManifest(MINIMAL.replace("paradigm: 3nf", "paradigm: 4nf"), (f) => {
      assert.ok(codes(loadManifest(f).findings).includes("CFG-026"));
    });
  });

  it("paradigm = star / datavault → 只出 CFG-027 info，不报错（键可写、规则二期生效）", () => {
    for (const p of ["star", "datavault"]) {
      withManifest(MINIMAL.replace("paradigm: 3nf", `paradigm: ${p}`), (f) => {
        const r = loadManifest(f);
        assert.deepEqual(r.findings.filter((x) => x.severity === "error"), []);
        assert.ok(codes(r.findings).includes("CFG-027"), `${p} 应提示一期未启用`);
        assert.equal(r.manifest!.paradigm, p);
      });
    }
  });

  it("PARADIGMS / LIFECYCLE_STATES / GATE_MODES 与 §4 注册表一致", async () => {
    const { META_KEY_BY_NAME } = await import("../../src/dsl/metadata.ts");
    const reg = (k: string) => META_KEY_BY_NAME.get(k)!.allowed!;
    assert.deepEqual([...PARADIGMS], [...reg("paradigm")]);
    assert.deepEqual([...LIFECYCLE_STATES], [...reg("lifecycle_state")]);
    assert.deepEqual([...GATE_MODES], ["strict", "reference_only"]);
  });
});

describe("枚举与门槛", () => {
  it("非法 lifecycle_state → CFG-028", () => {
    withManifest(`${MINIMAL}\nlifecycle_state: done\n`, (f) => {
      assert.ok(codes(loadManifest(f).findings).includes("CFG-028"));
    });
  });

  it("gate.mode = reference_only → CFG-039 warn（必须留痕，SC-004）", () => {
    withManifest(`${MINIMAL}\ngate:\n  mode: reference_only\n`, (f) => {
      const r = loadManifest(f);
      const w = r.findings.find((x) => x.code === "CFG-039");
      assert.ok(w, "应出 CFG-039");
      assert.equal(w!.severity, "warn");
      assert.match(w!.message, /证据包/);
      assert.equal(r.manifest!.gate.mode, "reference_only");
    });
  });

  it("非法 gate.mode / block_on → CFG-038 / CFG-041", () => {
    withManifest(`${MINIMAL}\ngate:\n  mode: loose\n`, (f) =>
      assert.ok(codes(loadManifest(f).findings).includes("CFG-038")));
    withManifest(`${MINIMAL}\ngate:\n  block_on: [fatal]\n`, (f) =>
      assert.ok(codes(loadManifest(f).findings).includes("CFG-041")));
  });

  it("scorecard_thresholds 非空 → CFG-042 info（一期不启用分数阈值，D17 修订）", () => {
    withManifest(`${MINIMAL}\ngate:\n  scorecard_thresholds:\n    total: 160\n`, (f) => {
      const r = loadManifest(f);
      const i = r.findings.find((x) => x.code === "CFG-042");
      assert.ok(i);
      assert.equal(i!.severity, "info");
      assert.deepEqual(r.manifest!.gate.scorecard_thresholds, { total: 160 });
    });
  });
});

describe("工程级治理属性走 §4 注册表校验（不另立键定义）", () => {
  it("类型不对 → CFG-029", () => {
    withManifest(`${MINIMAL}\nowner: 123\n`, (f) => {
      assert.ok(codes(loadManifest(f).findings).includes("CFG-029"));
    });
  });

  it("三个角色是独立字段，混填不在这里判（GV-004 的职责）", () => {
    withManifest(`${MINIMAL}\nowner: 张三\nsteward: 张三\ncustodian: 张三\n`, (f) => {
      const r = loadManifest(f);
      assert.deepEqual(r.findings.filter((x) => x.severity === "error"), []);
      assert.deepEqual(r.manifest!.governance, { owner: "张三", steward: "张三", custodian: "张三" });
    });
  });

  it("四个工程级治理键在 §4 注册表里都允许 project 级（CFG-030 前置不变量）", async () => {
    const { META_KEY_BY_NAME } = await import("../../src/dsl/metadata.ts");
    for (const k of ["owner", "steward", "custodian", "system_of_record"]) {
      const def = META_KEY_BY_NAME.get(k);
      assert.ok(def, `${k} 应在注册表里`);
      assert.ok(def!.targets.includes("project"), `${k} 应允许 project 级`);
    }
  });

  it("未知工程级键不会泄漏进 governance（闭合类型 + 白名单）", () => {
    withManifest(`${MINIMAL}\nownername: 张三\n`, (f) => {
      const r = loadManifest(f);
      assert.deepEqual(r.findings.filter((x) => x.severity === "error"), []);
      // governance 只收 govKeys 白名单里的四个键，其余一律不进
      assert.deepEqual(Object.keys(r.manifest!.governance), []);
    });
  });
});

describe("checks 段（D30）", () => {
  it("'default' / 缺省 / 路径字符串 / {file:} 四种写法都认", () => {
    const cases: [string, "default" | "file", string | undefined][] = [
      [MINIMAL, "default", undefined],
      [`${MINIMAL}\nchecks: default\n`, "default", undefined],
      [`${MINIMAL}\nchecks: models/t/checks.yaml\n`, "file", "models/t/checks.yaml"],
      [`${MINIMAL}\nchecks:\n  file: models/t/checks.yaml\n`, "file", "models/t/checks.yaml"],
    ];
    for (const [src, mode, file] of cases) {
      withManifest(src, (f) => {
        const m = loadManifest(f).manifest!;
        assert.equal(m.checks.mode, mode);
        assert.equal(m.checks.file, file);
      });
    }
  });

  it("非法 checks → CFG-037", () => {
    withManifest(`${MINIMAL}\nchecks: [1,2]\n`, (f) =>
      assert.ok(codes(loadManifest(f).findings).includes("CFG-037")));
  });
});

describe("withProjectDefaults：工程级 → 表级回退（R14 第一层）", () => {
  const gov = { owner: "张三", steward: "李四", custodian: "DBA 组" };

  it("表级未声明的从工程级补齐", () => {
    const out = withProjectDefaults({ domain: { value: "crm", type: "string" } }, gov);
    assert.equal(out.owner!.value, "张三");
    assert.equal(out.steward!.value, "李四");
    assert.equal(out.custodian!.value, "DBA 组");
    assert.equal(out.domain!.value, "crm");
  });

  it("表级已声明的**不被覆盖**（表级优先）", () => {
    const out = withProjectDefaults({ owner: { value: "王五", type: "string" } }, gov);
    assert.equal(out.owner!.value, "王五");
    assert.equal(out.steward!.value, "李四");
  });

  it("不修改传入对象（纯函数）", () => {
    const tableMeta = { owner: { value: "王五", type: "string" } };
    const before = JSON.stringify(tableMeta);
    withProjectDefaults(tableMeta, gov);
    assert.equal(JSON.stringify(tableMeta), before);
  });

  it("工程级缺失的键不会凭空造出 undefined 条目", () => {
    const out = withProjectDefaults({}, { owner: "张三" });
    assert.deepEqual(Object.keys(out).sort(), ["owner"]);
  });
});

describe("确定性", () => {
  it("同一清单两次加载，findings 与 manifest 字节一致", () => {
    const a = loadManifest("models/sample/model.yaml");
    const b = loadManifest("models/sample/model.yaml");
    assert.equal(JSON.stringify(a.findings), JSON.stringify(b.findings));
    assert.equal(JSON.stringify(a.manifest), JSON.stringify(b.manifest));
  });
});
