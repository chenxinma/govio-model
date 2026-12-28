/**
 * 逆向数据源 modal（M6 的 UI 入口）：选数据源/schema/表 → ws `reverse_source` →
 * 服务端经 govio-cli 只读逆向 → 预览证据/提议/findings →「放入编辑器（提议区）」。
 *
 * 提议区纪律：结果只作为未保存 draft 进 buffer（不写盘）；画布渲染、写盘仍走
 * 既有 draft → check → save 流程（D26 画布只读，用户显式 Save 才落盘）。
 */
import { useEffect, useState } from "react";
import { useStore } from "../store.ts";
import { send } from "../ws.ts";

const DIALECTS = ["postgres", "mysql", "oracle", "snowflake", "duckdb"] as const;

export function ReverseSourceModal() {
  const connected = useStore((s) => s.connected);
  const result = useStore((s) => s.reverseResult);
  const storeError = useStore((s) => s.reverseError);
  const setReverseResult = useStore((s) => s.setReverseResult);
  const setReverseError = useStore((s) => s.setReverseError);
  const setReverseOpen = useStore((s) => s.setReverseOpen);

  const [datasource, setDatasource] = useState("");
  const [schema, setSchema] = useState("public");
  const [tablesText, setTablesText] = useState("");
  const [dialect, setDialect] = useState<(typeof DIALECTS)[number]>("postgres");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (result !== null || storeError !== null) setPending(false);
  }, [result, storeError]);

  const displayError = error !== "" ? error : (storeError ?? "");
  const close = (): void => setReverseOpen(false);

  const onDialectChange = (next: (typeof DIALECTS)[number]): void => {
    setDialect(next);
    if (next === "duckdb" && schema === "public") setSchema("main");
    else if (next !== "duckdb" && schema === "main") setSchema("public");
  };

  const submit = (): void => {
    const datasourceTrimmed = datasource.trim();
    if (!connected || pending) return;
    if (datasourceTrimmed === "") {
      setError("数据源名不能为空（govio-cli 已登记的数据源，如 shop / chocolate）。");
      return;
    }
    const tables = tablesText
      .split(/[\s,，]+/)
      .map((t) => t.trim())
      .filter((t) => t !== "");
    setError("");
    setReverseError(null);
    setPending(true);
    setReverseResult(null);
    send({
      type: "reverse_source",
      datasource: datasourceTrimmed,
      ...(schema.trim() !== "" ? { schema: schema.trim() } : {}),
      tables,
      dialect,
    });
  };

  const putIntoEditor = (): void => {
    if (!result?.ok || !result.dsl) return;
    const st = useStore.getState();
    if (st.files[result.path] !== undefined) st.setDraft(result.path, result.dsl);
    else st.createFile(result.path, result.dsl);
    st.setActivePath(result.path);
    st.setReverseResult(null);
    st.setReverseOpen(false);
  };

  const blockingFindings = result?.findings.filter((f) => f.severity !== "info" && f.severity !== "unknown") ?? [];

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-label="从数据源逆向">
        <header className="modal-head">
          <div>
            <h2 className="modal-title">从数据源逆向</h2>
            <p className="modal-subtitle t-caption t-subtle">
              经 govio-cli 只读拉取元数据（凭据只在 CLI 侧）；结果进提议区（不写盘，FK 基数默认 unknown）
            </p>
          </div>
          <button type="button" className="button-small" onClick={close}>
            关闭
          </button>
        </header>
        <div className="modal-body">
          <label className="field">
            <span className="field-label t-caption-strong">数据源（govio-cli 已登记）</span>
            <input
              className="modal-input"
              type="text"
              value={datasource}
              onChange={(e) => {
                setDatasource(e.target.value);
                setError("");
                setReverseError(null);
              }}
              placeholder={dialect === "duckdb" ? "chocolate" : "shop"}
              spellCheck={false}
            />
          </label>
          <div className="field">
            <span className="field-label t-caption-strong">schema / 方言 / 表（逗号或空格分隔，留空 = 该 schema 全部表）</span>
            <div style={{ display: "flex", gap: "8px" }}>
              <input
                className="modal-input"
                type="text"
                aria-label="schema"
                value={schema}
                onChange={(e) => setSchema(e.target.value)}
                placeholder={dialect === "duckdb" ? "main" : "public"}
                spellCheck={false}
              />
              <select
                className="modal-input"
                aria-label="方言"
                value={dialect}
                onChange={(e) => onDialectChange(e.target.value as (typeof DIALECTS)[number])}
              >
                {DIALECTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <input
              className="modal-input"
              type="text"
              aria-label="表名"
              value={tablesText}
              onChange={(e) => setTablesText(e.target.value)}
              placeholder="customers, orders"
              spellCheck={false}
            />
          </div>
          {displayError !== "" && <div className="project-error-banner modal-error t-caption">{displayError}</div>}

          {pending && <div className="t-caption t-subtle">正在经 govio-cli 逆向（只读）…</div>}

          {result !== null && !pending && (
            <>
              {!result.ok ? (
                <div className="project-error-banner modal-error t-caption">
                  逆向未完成：
                  {result.findings.map((f) => `${f.code} ${f.message}`).join(" | ") || "（无详细诊断）"}
                </div>
              ) : (
                <>
                  <div className="t-caption">
                    表 {result.tables.length} 张：<span className="t-mono">{result.tables.join("、")}</span>；证据{" "}
                    {result.evidence.length} 条；提议 {result.proposals.length} 条（pending）；类型归一改写{" "}
                    {result.rewrites.length} 处；结果路径 <span className="t-mono">{result.path}</span>
                  </div>
                  <pre className="modal-textarea t-mono" style={{ whiteSpace: "pre-wrap", overflow: "auto" }}>
                    {[
                      "证据：",
                      ...result.evidence.map((e) => `  ${e.kind} ⇒ ${e.subject}（conf=${e.confidence}）`),
                      "提议区（采纳后才进正式模型）：",
                      ...result.proposals.map((p) => `  ${p.kind} ${p.subject}（${p.evidence}, conf=${p.confidence}）`),
                      ...(result.rewrites.length > 0
                        ? [
                            "类型归一改写：",
                            ...result.rewrites.map((w) => `  ${w.table}.${w.field} ${w.before}→${w.after}`),
                          ]
                        : []),
                    ].join("\n")}
                  </pre>
                  {blockingFindings.length > 0 && (
                    <pre className="modal-textarea t-mono" style={{ whiteSpace: "pre-wrap", overflow: "auto" }}>
                      {blockingFindings.map((f) => `${f.severity.toUpperCase()} ${f.code} ${f.message}`).join("\n")}
                    </pre>
                  )}
                  <label className="field">
                    <span className="field-label t-caption-strong">提议区 DBML（放入编辑器后仍可编辑；Save 才写盘）</span>
                    <textarea className="modal-textarea t-mono" value={result.dsl ?? ""} readOnly rows={8} spellCheck={false} />
                  </label>
                </>
              )}
            </>
          )}
        </div>
        <footer className="modal-foot">
          <span className="t-caption t-subtle">逆向结果不直接写盘；FK 基数一律 unknown，交人工确认</span>
          <div className="modal-foot-right">
            <button type="button" className="button-small" onClick={close}>
              取消
            </button>
            {result?.ok && result.dsl ? (
              <button type="button" className="button-primary" onClick={putIntoEditor}>
                放入编辑器（提议区）
              </button>
            ) : (
              <button type="button" className="button-primary" disabled={!connected || pending} onClick={submit}>
                {pending ? "逆向中…" : "开始逆向"}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
