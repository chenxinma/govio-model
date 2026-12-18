/**
 * 规则注册表装配。
 *
 * 引擎不认死码号（D30）：注册表只是 `code → 纯函数` 的映射，跑哪些由
 * `checks.default.yaml` 的 enabled 集合决定，缺输入时按 needs 降 unknown（D28）。
 *
 * 加一条规则 = 这里加一行 + 一个纯函数 + 一对夹具（三件同 PR，路线图 §5）。
 * `verify:catalog` 会反查「enabled 但未注册」与「注册了但清单里没有」两种漂移。
 */
import type { RuleDefinition, RuleRegistry } from "../rule.ts";
import { CM_RULES } from "./cm.ts";

/** 全部已实现规则。M2 首批 = CM 组 9 条；N3/XS/DQ/CV 逐批加入。 */
export const ALL_RULES: readonly RuleDefinition[] = [...CM_RULES];

export function buildRegistry(rules: readonly RuleDefinition[] = ALL_RULES): RuleRegistry {
  const map = new Map<string, RuleDefinition>();
  for (const r of rules) {
    if (map.has(r.code)) throw new Error(`规则码号重复注册：${r.code}`);
    map.set(r.code, r);
  }
  return map;
}

/** 已实现的码号（升序，确定性） */
export function implementedCodes(rules: readonly RuleDefinition[] = ALL_RULES): string[] {
  return rules.map((r) => r.code).sort();
}
