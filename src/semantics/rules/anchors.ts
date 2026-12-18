/**
 * 定位助手（F7 的集中点）。
 *
 * 为什么单独一个模块：JSON 导出里 `table.token` / `field.token` 全是 null，
 * 位置只能从 PositionIndex 旁路取。每条规则都要做这件事，且**降级顺序必须一致**
 * （字段 → 表 → schema → 兜底），否则同一条 finding 在不同规则里会钉到不同位置，
 * PR 行内评论（A7）和画布钉节点（A5）就对不上了。
 */
import type { PositionIndex } from "../../dsl/positions.ts";
import type { RuleInput } from "../rule.ts";

export interface Anchor {
  path: string;
  line: number;
  column: number;
}

/** 表级锚点：表 token → schema token → 工程入口兜底 */
export function tableAt(input: RuleInput, table: string): Anchor {
  const p =
    input.positions.table(table) ??
    input.positions.schema() ??
    input.positions.fallback(input.manifest.inputs.entry);
  return { path: p.path, line: p.line, column: p.column };
}

/** 字段级锚点：字段 token → 表 token → schema token → 兜底 */
export function fieldAt(input: RuleInput, table: string, field: string): Anchor {
  const p =
    input.positions.field(table, field) ??
    input.positions.table(table) ??
    input.positions.schema() ??
    input.positions.fallback(input.manifest.inputs.entry);
  return { path: p.path, line: p.line, column: p.column };
}

/** 关系级锚点：ref token → schema token → 兜底 */
export function refAt(input: RuleInput, index: number): Anchor {
  const p =
    input.positions.ref(index) ??
    input.positions.schema() ??
    input.positions.fallback(input.manifest.inputs.entry);
  return { path: p.path, line: p.line, column: p.column };
}

/** 模型级锚点：schema token → 兜底 */
export function modelAt(input: RuleInput): Anchor {
  const p = input.positions.schema() ?? input.positions.fallback(input.manifest.inputs.entry);
  return { path: p.path, line: p.line, column: p.column };
}

/** 供不需要 RuleInput 的调用方（测试、独立工具）直接用 PositionIndex 取锚点 */
export function anchorFrom(positions: PositionIndex, entry: string): Anchor {
  const p = positions.schema() ?? positions.fallback(entry);
  return { path: p.path, line: p.line, column: p.column };
}
