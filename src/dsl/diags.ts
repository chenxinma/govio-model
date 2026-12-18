/**
 * `e.diags` → Finding[]。
 *
 * 契约事实（M0 实测 @dbml/core 13.1.1，A6-4 已钉）：
 *   - **`e.message` 为 `undefined`** —— 任何 `e.message` 兜底都拿到 undefined，不要写
 *   - 诊断在 `e.diags`，每条形状为
 *     `{ message, code, filepath, location: { start:{line,column}, end:{line,column} } }`
 *     **行列嵌在 `location` 下，不是平铺的 `line`/`column`**（spec §3 旧写法是错的）
 *   - 已知 code：1005 缺逗号 / 3022 非法列类型 / 3076 自定义属性值类型非法
 *
 * 码号命名空间：DBML 的诊断 code 是纯数字，与规则码（`N3-005`）不同域，
 * 统一加 `DSL-` 前缀，避免 PR 评论里 `1005` 与未来的规则码撞号。
 */
import type { Finding, Severity } from "./types.ts";

/** DBML 数字诊断码的前缀（`3022` → `DSL-3022`） */
export const SYNTAX_CODE_PREFIX = "DSL-";

/** 解析器诊断一律阻塞：语法不通则模型不可用 */
const SYNTAX_SEVERITY: Severity = "error";

interface DbmlLocation {
  start?: { line?: number; column?: number };
  end?: { line?: number; column?: number };
}

/** DBML 抛出的错误对象形状（只声明我们用到的字段；`message` 实测为 undefined） */
export interface DbmlParseError {
  diags?: unknown;
  message?: unknown;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function num(v: unknown, fallback = 1): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

/**
 * 把一条 DBML 诊断转成 Finding。
 * 形状非法时**不抛**，退回 (1,1) 并保留原文 —— 宁可定位不准，也不能让解析失败吞掉错误。
 */
export function diagToFinding(diag: unknown, path: string): Finding {
  const d = isRecord(diag) ? diag : {};
  const loc = (d.location ?? {}) as DbmlLocation;
  const start = loc.start ?? {};
  const end = loc.end ?? {};
  const rawCode = d.code;
  const code =
    typeof rawCode === "number"
      ? `${SYNTAX_CODE_PREFIX}${rawCode}`
      : typeof rawCode === "string" && rawCode
        ? rawCode
        : `${SYNTAX_CODE_PREFIX}unknown`;

  return {
    code,
    severity: SYNTAX_SEVERITY,
    path,
    line: num(start.line),
    column: num(start.column),
    ...(typeof end.line === "number" ? { endLine: end.line } : {}),
    ...(typeof end.column === "number" ? { endColumn: end.column } : {}),
    // e.message 是 undefined，逐条诊断的 message 才是真的
    message: typeof d.message === "string" && d.message ? d.message : `解析失败（${code}）`,
    source: "syntax",
  };
}

/** 从抛出的错误里取出诊断数组；不是数组则合成一条兜底诊断。 */
export function errorToFindings(err: unknown, path: string): Finding[] {
  const diags = isRecord(err) ? (err as DbmlParseError).diags : undefined;
  if (Array.isArray(diags) && diags.length > 0) return diags.map((d) => diagToFinding(d, path));

  // e.diags 缺失时的最后兜底：绝不让错误静默消失（A6-4 已证 e.message 可能为 undefined）
  const msg = isRecord(err) && typeof err.message === "string" && err.message
    ? err.message
    : "解析失败（DBML 未提供诊断）";
  return [{
    code: `${SYNTAX_CODE_PREFIX}unknown`,
    severity: SYNTAX_SEVERITY,
    path,
    line: 1,
    column: 1,
    message: msg,
    source: "syntax",
  }];
}
