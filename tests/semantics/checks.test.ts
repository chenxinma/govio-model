// src/semantics/checks.ts 单元测试 —— D30 规则配置化 + D24 码号权威
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  applyOverrides, byGroup, editTimeChecks, enabledChecks, externalChecks,
  loadChecks, loadDefaultChecks, resetDefaultChecksCache, DEFAULT_CHECKS_PATH,
} from "../../src/semantics/checks.ts";

const { checks: DEFAULTS, findings: LOAD_FINDINGS } = loadDefaultChecks();

/** 写一个临时工程 checks.yaml，返回路径（测试结束自动清理由调用方负责） */
function withOverrideFile(content: string, fn: (path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "govio-checks-"));
  const file = join(dir, "checks.yaml");
  writeFileSync(file, content, "utf8");
  try { fn(file); } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("产品默认码表加载", () => {
  it("读到 141 条、零加载期 finding", () => {
    assert.equal(DEFAULTS.length, 141);
    assert.deepEqual(LOAD_FINDINGS, []);
  });

  it("默认码表模块级 memo；resetDefaultChecksCache 后可重新加载（#5）", () => {
    const a = loadDefaultChecks();
    assert.equal(loadDefaultChecks(), a, "应命中缓存返回同一对象");
    resetDefaultChecksCache();
    const b = loadDefaultChecks();
    assert.notEqual(b, a, "重置后应重新读取");
    assert.deepEqual(b.checks.map((c) => c.code), a.checks.map((c) => c.code));
  });

  it("一期 enabled = 93 条、10 组（与清单 v1.1 一致）", () => {
    const en = enabledChecks(DEFAULTS);
    assert.equal(en.length, 93);
    assert.equal(byGroup(en).size, 10);
    assert.deepEqual([...byGroup(en).keys()].sort(),
      ["CM", "CV", "DQ", "GL", "GV", "N3", "PH", "RV", "SC", "XS"]);
  });

  it("ST / DV 整组 phase 2 且不 enabled（D27/D29）", () => {
    for (const g of ["ST", "DV"]) {
      const rows = DEFAULTS.filter((c) => c.group === g);
      assert.ok(rows.length > 0, `${g} 组应仍登记在码表里（键位占位）`);
      assert.ok(rows.every((c) => c.phase === 2 && c.enabled === false), `${g} 应全部 phase2/disabled`);
    }
  });

  it("逐条延后项也 disabled：CV-003/005/006、XS-002/010、RV-007", () => {
    for (const code of ["CV-003", "CV-005", "CV-006", "XS-002", "XS-010", "RV-007"]) {
      const c = DEFAULTS.find((x) => x.code === code)!;
      assert.ok(c, `${code} 应存在`);
      assert.equal(c.enabled, false, `${code} 应 disabled`);
      assert.equal(c.phase, 2);
    }
  });

  it("执行时机三分：编辑时 53 + 随保存跑的 PH 6 + 需外部输入 34 = 93", () => {
    const en = enabledChecks(DEFAULTS);
    const edit = editTimeChecks(DEFAULTS);
    const ext = externalChecks(DEFAULTS);
    // PH 组虽属 Tier-0（needs 只有 dsl），但要等目标方言，故不进编辑时防抖循环
    const phDslOnly = en.filter((c) => c.group === "PH" && c.needs.length === 1 && c.needs[0] === "dsl");

    assert.equal(edit.length, 53, "清单 §0：Tier-0 59 − PH 6 = 53");
    assert.equal(phDslOnly.length, 6);
    assert.equal(ext.length, 34);
    assert.equal(edit.length + phDslOnly.length + ext.length, en.length, "三分必须无遗漏无重叠");

    assert.ok(edit.every((c) => c.needs.length === 1 && c.needs[0] === "dsl" && c.group !== "PH"));
    assert.ok(ext.every((c) => c.needs.some((n) => n !== "dsl")), "externalChecks 均靠 D28 降级契约");
  });

  it("码号已排序且无重复（确定性纪律）", () => {
    const codes = DEFAULTS.map((c) => c.code);
    assert.equal(new Set(codes).size, codes.length);
    assert.deepEqual(codes, [...codes].sort());
  });

  it("每条都带 needs / fixture / hoberman（M2 与 A4 依赖）", () => {
    for (const c of DEFAULTS) {
      assert.ok(c.needs.length >= 1, `${c.code} needs 为空`);
      assert.match(c.fixture, new RegExp(`^tests/fixtures/${c.group}/${c.code}$`), `${c.code} fixture 路径不合约定`);
      assert.ok(Array.isArray(c.hoberman));
      assert.ok(c.title.length > 0 && c.criterion.length > 0, `${c.code} 缺 title/criterion`);
    }
  });

  it("需人裁决的恰好 3 条：GL-005 / GL-011 / SC-003（清单头部声明）", () => {
    const manual = DEFAULTS.filter((c) => !c.auto).map((c) => c.code).sort();
    assert.deepEqual(manual, ["GL-005", "GL-011", "SC-003"]);
  });

  it("参数化阈值已带上（CM-002/PH-004/PH-005/RV-003/ST-014）", () => {
    const p = (code: string) => DEFAULTS.find((c) => c.code === code)!.params;
    assert.equal(p("CM-002").max_identifier_chars, 63);
    assert.equal(p("PH-004").large_table_rows, 100000000);
    assert.equal(p("PH-005").wide_table_columns, 200);
    assert.equal(p("RV-003").min_confidence, 0.6);
    assert.equal(p("ST-014").max_flag_columns, 5);
  });
});

describe("工程级覆盖（D30 + R13：放宽必须留痕）", () => {
  it("无覆盖文件时原样返回，零 finding", () => {
    const r = loadChecks();
    assert.equal(r.checks.length, 141);
    assert.deepEqual(r.findings, []);
    assert.equal(r.source, DEFAULT_CHECKS_PATH);
  });

  it("收紧（warn→error）无需留痕，直接生效并记录 changed", () => {
    withOverrideFile(
      "overrides:\n  - code: N3-007\n    severity: error\n",
      (file) => {
        const r = loadChecks({ overrideFile: file });
        assert.deepEqual(r.findings, []);
        const c = r.checks.find((x) => x.code === "N3-007")!;
        assert.equal(c.severity, "error");
        assert.equal(c.defaultSeverity, "warn", "双口径呈报要保留默认值");
        assert.deepEqual(c.override!.changed, ["severity: warn → error"]);
      }
    );
  });

  it("放宽（error→warn）缺 reason/approved_by → CFG-015 error 且**回滚**", () => {
    withOverrideFile(
      "overrides:\n  - code: GV-001\n    severity: warn\n",
      (file) => {
        const r = loadChecks({ overrideFile: file });
        const f = r.findings.find((x) => x.code === "CFG-015");
        assert.ok(f, "应报 CFG-015");
        assert.equal(f!.severity, "error");
        assert.match(f!.message, /缺 reason \/ approved_by/);
        const c = r.checks.find((x) => x.code === "GV-001")!;
        assert.equal(c.severity, "error", "放宽未留痕必须回滚到默认，门槛不得被悄悄放宽");
        assert.equal(c.override, undefined);
      }
    );
  });

  it("关闭规则（enabled: false）同样算放宽，缺留痕即回滚", () => {
    withOverrideFile(
      "overrides:\n  - code: N3-005\n    enabled: false\n",
      (file) => {
        const r = loadChecks({ overrideFile: file });
        assert.ok(r.findings.some((x) => x.code === "CFG-015"));
        assert.equal(r.checks.find((x) => x.code === "N3-005")!.enabled, true);
      }
    );
  });

  it("放宽且留痕齐全 → 生效，override 记录 reason/approved_by/changed", () => {
    withOverrideFile(
      'overrides:\n  - code: GV-001\n    severity: warn\n    reason: "试点期存量模型缺 owner，先不阻塞"\n    approved_by: "李四"\n',
      (file) => {
        const r = loadChecks({ overrideFile: file });
        assert.deepEqual(r.findings, []);
        const c = r.checks.find((x) => x.code === "GV-001")!;
        assert.equal(c.severity, "warn");
        assert.equal(c.defaultSeverity, "error");
        assert.equal(c.override!.reason, "试点期存量模型缺 owner，先不阻塞");
        assert.equal(c.override!.approved_by, "李四");
        assert.deepEqual(c.override!.changed, ["severity: error → warn"]);
      }
    );
  });

  it("覆盖未知码号 → CFG-013 error（D24：码号权威在清单）", () => {
    withOverrideFile(
      "overrides:\n  - code: XX-999\n    severity: warn\n    reason: r\n    approved_by: a\n",
      (file) => {
        const r = loadChecks({ overrideFile: file });
        const f = r.findings.find((x) => x.code === "CFG-013");
        assert.ok(f);
        assert.match(f!.message, /XX-999/);
      }
    );
  });

  it("params 覆盖生效且记入 changed", () => {
    withOverrideFile(
      "overrides:\n  - code: PH-005\n    params:\n      wide_table_columns: 120\n",
      (file) => {
        const r = loadChecks({ overrideFile: file });
        assert.deepEqual(r.findings, []);
        const c = r.checks.find((x) => x.code === "PH-005")!;
        assert.equal(c.params.wide_table_columns, 120);
        assert.deepEqual(c.override!.changed, ["params.wide_table_columns: 200 → 120"]);
      }
    );
  });

  it("非法 severity → CFG-014，不生效", () => {
    withOverrideFile(
      "overrides:\n  - code: N3-001\n    severity: critical\n",
      (file) => {
        const r = loadChecks({ overrideFile: file });
        assert.ok(r.findings.some((x) => x.code === "CFG-014"));
        assert.equal(r.checks.find((x) => x.code === "N3-001")!.severity, "error");
      }
    );
  });

  it("自定义规则（custom 段）可追加，标 custom 且并入排序", () => {
    withOverrideFile(
      'custom:\n  - code: ENT-001\n    group: ENT\n    title: "表必须有中文名"\n    criterion: "表无 name_cn"\n    severity: warn\n    needs: [dsl]\n',
      (file) => {
        const r = loadChecks({ overrideFile: file });
        assert.deepEqual(r.findings, []);
        const c = r.checks.find((x) => x.code === "ENT-001");
        assert.ok(c, "自定义规则应被加载");
        assert.equal(c!.custom, true);
        assert.equal(c!.enabled, true);
        assert.equal(r.checks.length, 142);
        const codes = r.checks.map((x) => x.code);
        assert.deepEqual(codes, [...codes].sort(), "并入后仍须整体有序（确定性）");
      }
    );
  });

  it("自定义码号与产品码表冲突 → CFG-017", () => {
    withOverrideFile(
      'custom:\n  - code: N3-001\n    title: "撞号"\n    severity: warn\n    needs: [dsl]\n',
      (file) => {
        const r = loadChecks({ overrideFile: file });
        assert.ok(r.findings.some((x) => x.code === "CFG-017"));
        assert.equal(r.checks.length, 141, "冲突的自定义规则不得并入");
      }
    );
  });

  it("工程 yaml 形状非法（顶层非对象 / overrides 非列表）报错不抛", () => {
    withOverrideFile("- a\n- b\n", (file) => {
      const r = loadChecks({ overrideFile: file });
      assert.ok(r.findings.some((x) => x.code === "CFG-010"));
      assert.equal(r.checks.length, 141);
    });
    withOverrideFile("overrides: nope\n", (file) => {
      const r = loadChecks({ overrideFile: file });
      assert.ok(r.findings.some((x) => x.code === "CFG-011"));
    });
  });

  it("覆盖文件不存在/不可解析 → CFG-010，仍返回默认码表（D28 降级纪律）", () => {
    const r = loadChecks({ overrideFile: "models/nope/checks.yaml" });
    assert.ok(r.findings.some((x) => x.code === "CFG-010"));
    assert.equal(r.checks.length, 141);
  });

  it("applyOverrides 不修改传入的默认码表（纯函数）", () => {
    const before = DEFAULTS.find((c) => c.code === "GV-001")!.severity;
    applyOverrides(DEFAULTS, { overrides: [{ code: "GV-001", severity: "warn", reason: "r", approved_by: "a" }] }, "mem");
    assert.equal(DEFAULTS.find((c) => c.code === "GV-001")!.severity, before);
  });
});

describe("byGroup 分组", () => {
  it("组名有序，且各组条数与清单取舍表一致", () => {
    const g = byGroup(enabledChecks(DEFAULTS));
    assert.deepEqual([...g.keys()], ["CM", "CV", "DQ", "GL", "GV", "N3", "PH", "RV", "SC", "XS"]);
    const counts: Record<string, number> = {};
    for (const [k, v] of g) counts[k] = v.length;
    assert.deepEqual(counts, { CM: 9, CV: 6, DQ: 11, GL: 11, GV: 15, N3: 14, PH: 8, RV: 6, SC: 5, XS: 8 });
  });
});
