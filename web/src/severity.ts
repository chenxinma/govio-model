/** severity → 单色字母徽标（design.md 无状态色 → 不引入新色相） */
import type { Severity } from "../../src/dsl/types.ts";
import { SEVERITY_RANK } from "../../src/dsl/types.ts";

export const SEVERITY_LETTER: Record<Severity, string> = {
  error: "E",
  warn: "W",
  info: "I",
  unknown: "U",
};

/** proposal findings 的 severity 是裸 string：未知值降为 unknown 徽标 */
export function severityLetter(sev: string): string {
  return SEVERITY_LETTER[sev as Severity] ?? SEVERITY_LETTER.unknown;
}

/** 徽标 class（与 styles.css 的 .sev-* 一一对应） */
export function severityClass(sev: string): string {
  const byLetter: Record<string, string> = {
    E: "sev-error",
    W: "sev-warn",
    I: "sev-info",
    U: "sev-unknown",
  };
  return byLetter[severityLetter(sev)] ?? "sev-unknown";
}

/** 一组 findings 里的最严重一条（error > warn > info > unknown） */
export function worstSeverity(findings: { severity: string }[]): Severity | undefined {
  let worst: Severity | undefined;
  for (const f of findings) {
    const sev = f.severity as Severity;
    if (!(sev in SEVERITY_RANK)) continue;
    if (worst === undefined || SEVERITY_RANK[sev] < SEVERITY_RANK[worst]) worst = sev;
  }
  return worst;
}