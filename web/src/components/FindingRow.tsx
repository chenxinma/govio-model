/** 单条 finding：默认一行（级别/规则名/码号/消息/位置），点 ▸ 展开「为什么 + 怎么改 + 示例」。 */
import { useState } from "react";
import type { Finding } from "../../../src/dsl/types.ts";
import { SEVERITY_HELP, ruleHelp } from "../../../src/semantics/explain.ts";
import { basename } from "../path.ts";
import { SEVERITY_LETTER } from "../severity.ts";

export function FindingRow({
  finding: f,
  disabled = false,
  titleHint,
  onLocate,
  rowClass = "finding-row",
}: {
  finding: Finding;
  disabled?: boolean;
  titleHint?: string;
  onLocate: () => void;
  rowClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const help = ruleHelp(f.code);
  const sev = SEVERITY_HELP[f.severity];
  return (
    <div className={`finding-item${disabled ? " finding-row-disabled" : ""}`}>
      <div className="finding-row-main">
        <button
          type="button"
          className={rowClass}
          disabled={disabled}
          title={titleHint}
          onClick={onLocate}
        >
          <span className={`sev-badge sev-${f.severity}`} title={`${sev.label}：${sev.hint}`}>
            {SEVERITY_LETTER[f.severity]}
          </span>
          <span className="finding-title">{help.title}</span>
          <span className="finding-code">{f.code}</span>
          <span className="finding-line t-caption">
            {basename(f.path)}:{f.line}
          </span>
          <span className="finding-message">{f.message}</span>
        </button>
        <button
          type="button"
          className="finding-expand t-micro"
          aria-expanded={open}
          title={open ? "收起说明" : "看为什么、怎么改"}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? "▾" : "▸"}
        </button>
      </div>
      {open && (
        <div className="finding-detail">
          <div>
            <span className="finding-detail-key">级别</span>
            {sev.label}：{sev.hint}
          </div>
          <div>
            <span className="finding-detail-key">为什么</span>
            {help.why}
          </div>
          <div>
            <span className="finding-detail-key">怎么改</span>
            {help.fix}
          </div>
          {help.example !== undefined && (
            <pre className="finding-example">{help.example}</pre>
          )}
        </div>
      )}
    </div>
  );
}
