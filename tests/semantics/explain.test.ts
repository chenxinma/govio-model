/** 规则说明卡覆盖度与「说人话」约束（评审可读性回归） */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CATEGORY_HELP, RULE_HELP, SEVERITY_HELP, ruleHelp } from "../../src/semantics/explain.ts";
import { implementedCodes } from "../../src/semantics/rules/index.ts";
import { checkProject } from "../../src/semantics/engine.ts";

const INTERNAL_REF = /\b[DR]\d{2}\b|§\s?\d+|Tier-?\d|\bT[1-4]\b|降 unknown|清单 §/;

describe("规则说明卡（explain.ts）", () => {
  it("44 条已实现规则 + 5 条 SC 全部有说明卡", () => {
    const codes = [...implementedCodes(), "SC-001", "SC-002", "SC-003", "SC-004", "SC-005"];
    const missing = codes.filter((c) => RULE_HELP[c] === undefined);
    assert.deepEqual(missing, [], `缺说明卡：${missing.join(", ")}`);
    for (const code of codes) {
      const h = RULE_HELP[code]!;
      assert.ok(h.title.length > 0 && h.why.length > 0 && h.fix.length > 0, `${code} 说明卡字段不完整`);
    }
  });

  it("说明卡字段不夹带内部决策代号/机制词", () => {
    for (const [code, h] of Object.entries(RULE_HELP)) {
      const text = `${h.title} ${h.why} ${h.fix} ${h.example ?? ""}`;
      assert.doesNotMatch(text, INTERNAL_REF, `${code} 说明卡出现内部引用或术语：${text}`);
    }
  });

  it("DSL-/META-/CFG- 走前缀通用帮助，未知码有兜底", () => {
    for (const code of ["DSL-3022", "META-001", "CFG-020", "ZZ-999"]) {
      const h = ruleHelp(code);
      assert.equal(h.code, code);
      assert.ok(h.why.length > 0 && h.fix.length > 0, `${code} 缺通用帮助`);
      assert.doesNotMatch(`${h.why} ${h.fix}`, INTERNAL_REF);
    }
  });

  it("严重度与 Scorecard 十类都有中文标签", () => {
    for (const s of ["error", "warn", "info", "unknown"] as const) {
      assert.ok(SEVERITY_HELP[s].label.length > 0);
    }
    for (const c of [
      "Correctness", "Completeness", "Scheme", "Structure", "Standards", "Consistency", "Data",
      "Abstraction", "Readability", "Definitions",
    ]) {
      assert.ok(CATEGORY_HELP[c]?.label && CATEGORY_HELP[c]?.desc, `缺 ${c} 中文说明`);
    }
  });

  it("样例工程实际产出的用户可见 message 不夹带内部决策代号/机制词", () => {
    const r = checkProject({ manifestPath: "models/sample/model.yaml" });
    assert.ok(r.findings.length > 0);
    for (const f of r.findings) {
      assert.doesNotMatch(f.message, INTERNAL_REF, `${f.code} message 夹带内部引用：${f.message}`);
    }
  });

  it("Agent 系统提示词要求先查真实结果、用白话并给示例", () => {
    const prompt = readFileSync(fileURLToPath(new URL("../../config/APPEND_SYSTEM.md", import.meta.url)), "utf8");
    assert.match(prompt, /govio_check/);
    assert.match(prompt, /评审与回答规范/);
    assert.match(prompt, /不要暴露内部代号/);
    assert.match(prompt, /可复制的 DBML 示例/);
  });
});
