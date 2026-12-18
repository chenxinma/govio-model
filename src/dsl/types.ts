/**
 * dsl/ 的公共类型。
 *
 * 这里定义的 `Finding` 是整个项目的**核心契约**：校验规则、语法诊断、说明书第 6 节、
 * PR 行内评论（A7 的 `path:line:code:message`）、画布诊断钉节点（A5）全都消费它。
 * 形状一旦定下就不要再改，改一次全链路返工。
 */

/** 三态纪律里的第四种输出级别：unknown 不是违规，进「人工确认清单」 */
export type Severity = "error" | "warn" | "info" | "unknown";

/** severity 排序权重（spec §5：findings 按 severity → code → path → line → column 排序） */
export const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  error: 0,
  warn: 1,
  info: 2,
  unknown: 3,
};

/** finding 的来源：解析器语法诊断 / metadata schema 校验 / 规则引擎判定 */
export type FindingSource = "syntax" | "schema" | "rule";

/**
 * 三个码号命名空间（互不重叠，`verify:catalog` 守）：
 *   `DSL-<num>`   语法诊断——@dbml/core 的数字 code 加前缀（见 diags.ts）
 *   `META-<num>`  metadata schema 校验——spec §4「键清单进 JSON Schema，未知键 = warning」，
 *                 **不属于检查清单的 141 条**，故不占用 CM-/GL- 等码组（D24：码号权威在清单）
 *   `<组>-<num>`   规则 finding——码号一律来自 `checks.default.yaml` / 检查清单
 */
export const CODE_NAMESPACE = { syntax: "DSL-", schema: "META-" } as const;

export interface Finding {
  /** 规则码（`N3-005`）或语法诊断码（`DSL-3022`，见 diags.ts 的命名空间约定） */
  code: string;
  severity: Severity;
  /** **工程相对路径**（如 `models/crm/source.dbml`），不是 DBML 的 `/main.dbml` 假路径 —— 见 parse.ts F3 */
  path: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  message: string;
  source: FindingSource;
  /** 规则 finding 可带证据；语法诊断恒为 undefined */
  evidence?: string;
}

/** 一份 DSL 源文件。path 为**工程相对路径**，内部挂载时会加 `/` 前缀。 */
export interface DslSource {
  path: string;
  text: string;
}

/** 类型归一改写记录（R1 的证据；RV-004「类型被归一改写」直接消费它） */
export interface TypeRewrite {
  path: string;
  table: string;
  field: string;
  before: string;
  after: string;
  line?: number;
  column?: number;
}

/** 稳定的排序比较器：severity → code → path → line → column */
export function compareFindings(a: Finding, b: Finding): number {
  const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (bySeverity !== 0) return bySeverity;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  if (a.path !== b.path) return a.path < b.path ? -1 : 1;
  if (a.line !== b.line) return a.line - b.line;
  return a.column - b.column;
}

/** A7：导出为 PR 行内评论格式 `path:line:code:message` */
export function toPrComment(f: Finding): string {
  return `${f.path}:${f.line}:${f.code}:${f.message}`;
}
