/**
 * 规则注册表装配。
 *
 * 引擎不认死码号（D30）：注册表只是 `code → 纯函数` 的映射，跑哪些由
 * `checks.default.yaml` 的 enabled 集合决定，缺输入时按 needs 降 unknown（D28）。
 *
 * 加一条规则 = 这里加一行 + 一个纯函数 + 一对夹具（三件同 PR，路线图 §5）。
 * `verify:catalog` 会反查「enabled 但未注册」与「注册了但清单里没有」两种漂移；
 * `verify:fixtures` 反查「已实现但没夹具」。
 */
import type { RuleDefinition, RuleRegistry } from "../rule.ts";
import { CM_RULES } from "./cm.ts";
import { N3_RULES } from "./n3.ts";
import { XS_RULES } from "./xs.ts";
import { CV_RULES } from "./cv.ts";
import { GL_RULES } from "./gl.ts";
import { GV_RULES, GV_POST_CODES } from "./gv.ts";

/**
 * 全部已注册规则：CM 9 + N3 13 + XS 7 + GL 11 + GV 14 + CV 5 = 59 条。
 * GV-012 例外：它的输入是「本轮 error findings」，与 SC 组同款作为**后置一遍**执行，
 * 所以不在注册表里，但同样算“已实现”（`implementedCodes()` 会带上它）。
 *
 * owner 2026-12-24 裁决：N3-004（放弃）、CV-009（允许空主题域）、DQ 组（不做检查规则）。
 */
export const ALL_RULES: readonly RuleDefinition[] = [
  ...CM_RULES, ...N3_RULES, ...XS_RULES, ...GL_RULES, ...GV_RULES, ...CV_RULES,
];

/** 后置实现的规则码（不在注册表，但需要一个夹具） */
export const POST_RULE_CODES: readonly string[] = GV_POST_CODES;

export function buildRegistry(rules: readonly RuleDefinition[] = ALL_RULES): RuleRegistry {
  const map = new Map<string, RuleDefinition>();
  for (const r of rules) {
    if (map.has(r.code)) throw new Error(`规则码号重复注册：${r.code}`);
    map.set(r.code, r);
  }
  return map;
}

/** 已实现的码号（升序，确定性；含后置实现的 GV-012） */
export function implementedCodes(rules: readonly RuleDefinition[] = ALL_RULES): string[] {
  return [...rules.map((r) => r.code), ...POST_RULE_CODES].sort();
}
