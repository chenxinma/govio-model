/**
 * store findings → CodeMirror diagnostics。
 *
 * 位置用 finding.line / column（1-based）；越界 clamp 到当前文档行/列，绝不抛。
 * severity 映射：error→error / warn→warning / info→info / unknown→hint。
 */
import type { Diagnostic } from "@codemirror/lint";
import type { Text } from "@codemirror/state";
import type { Finding, Severity } from "../../../src/dsl/types.ts";

function diagSeverity(sev: Severity): Diagnostic["severity"] {
  switch (sev) {
    case "error":
      return "error";
    case "warn":
      return "warning";
    case "info":
      return "info";
    case "unknown":
      return "hint";
  }
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

/** 只取属于当前文件 `path` 的 findings，映射为 lint diagnostic */
export function findingsToDiagnostics(
  findings: readonly Finding[],
  path: string,
  doc: Text
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const f of findings) {
    if (f.path !== path) continue;
    const lineNo = clampInt(f.line, 1, doc.lines);
    const line = doc.line(lineNo);
    const fromOffset = clampInt(f.column - 1, 0, line.length);
    const from = line.from + fromOffset;

    let to = from;
    if (typeof f.endLine === "number") {
      const endLineNo = clampInt(f.endLine, lineNo, doc.lines);
      const endLine = doc.line(endLineNo);
      const endOffset = clampInt((f.endColumn ?? 1) - 1, 0, endLine.length);
      to = endLine.from + endOffset;
    }
    if (to <= from) {
      // 至少覆盖一个字符，便于行内可见；行尾时保持 from===to
      to = Math.min(line.to, from + 1);
    }
    out.push({
      from,
      to,
      severity: diagSeverity(f.severity),
      message: `${f.code} ${f.message}`,
      source: "govio-model",
    });
  }
  return out;
}
