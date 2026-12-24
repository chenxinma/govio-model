/**
 * 左栏：DSL 编辑（draft buffer）。
 * tabs（nav-pill）→ CodeMirror（sql lang、行号、mono）→ 底部 findings 列表（可折叠）。
 * locate(path,line)：切 tab + scrollIntoView + 临时行高亮（2s 后移除）。
 */
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { sql } from "@codemirror/lang-sql";
import { EditorView } from "@codemirror/view";
import { useEffect, useRef, useState } from "react";
import { SEVERITY_LETTER } from "../severity.ts";
import { useStore } from "../store.ts";

function basename(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
}

export function DslPane() {
  const files = useStore((s) => s.files);
  const activePath = useStore((s) => s.activePath);
  const findings = useStore((s) => s.findings);
  const locateReq = useStore((s) => s.locate);
  const setActivePath = useStore((s) => s.setActivePath);
  const setDraft = useStore((s) => s.setDraft);
  const requestLocate = useStore((s) => s.requestLocate);

  const [findingsOpen, setFindingsOpen] = useState(true);
  const viewRef = useRef<ReactCodeMirrorRef>(null);
  const highlightTimer = useRef<number>(0);

  // 定位：切 tab 由 requestLocate 完成；这里等渲染后滚动 + 高亮该行
  useEffect(() => {
    if (!locateReq || locateReq.path !== activePath) return;
    const id = window.setTimeout(() => {
      const view = viewRef.current?.view;
      if (!view) return;
      const lineNo = Math.min(Math.max(locateReq.line, 1), view.state.doc.lines);
      const pos = view.state.doc.line(lineNo).from;
      view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
      // @codemirror/view 6.44 的 BlockInfo 不再暴露 dom：走 domAtPos 找行元素加 class
      const { node } = view.domAtPos(pos);
      const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
      const lineEl = el?.closest<HTMLElement>(".cm-line");
      if (!lineEl) return;
      lineEl.classList.add("locate-highlight");
      window.clearTimeout(highlightTimer.current);
      highlightTimer.current = window.setTimeout(() => lineEl.classList.remove("locate-highlight"), 2000);
    }, 50);
    return () => window.clearTimeout(id);
  }, [locateReq, activePath]);

  useEffect(() => () => window.clearTimeout(highlightTimer.current), []);

  const paths = Object.keys(files).sort();
  const buf = activePath !== null ? files[activePath] : undefined;

  return (
    <>
      <nav className="dsl-tabs">
        {paths.map((p) => {
          const f = files[p];
          return (
            <button
              key={p}
              type="button"
              className={p === activePath ? "nav-pill nav-pill-active" : "nav-pill"}
              onClick={() => setActivePath(p)}
            >
              {basename(p)}
              {f && f.text !== f.savedText ? " ●" : ""}
            </button>
          );
        })}
      </nav>

      <div className="dsl-editor">
        {buf !== undefined && activePath !== null && (
          <CodeMirror
            key={activePath}
            ref={viewRef}
            value={buf.text}
            // lineWrapping：DBML 的 metadata 行很长，折行后不需要横向滚动
            extensions={[sql(), EditorView.lineWrapping]}
            onChange={(v) => setDraft(activePath, v)}
            height="100%"
            basicSetup={{ foldGutter: false, highlightActiveLine: false }}
          />
        )}
      </div>

      <section className="findings">
        <button
          type="button"
          className="findings-toggle t-micro"
          onClick={() => setFindingsOpen((o) => !o)}
        >
          {findingsOpen ? "▾" : "▸"} Findings ({findings.length})
        </button>
        {findingsOpen && (
          <div className="findings-list">
            {findings.map((f, i) => {
              // 闭包外的 finding（model.yaml / 规范包 / 码表）定位不到 DBML 行：
              // 置灰 + 提示，不给「点了没反应」的假可点态
              const inClosure = files[f.path] !== undefined;
              return (
                <button
                  key={`${f.path}:${f.line}:${f.code}:${i}`}
                  type="button"
                  className={`finding-row${inClosure ? "" : " finding-row-disabled"}`}
                  disabled={!inClosure}
                  title={inClosure ? undefined : `${basename(f.path)} 不在 DSL 闭包内，不可定位`}
                  onClick={() => requestLocate({ path: f.path, line: f.line, column: f.column })}
                >
                  <span className={`sev-badge sev-${f.severity}`}>{SEVERITY_LETTER[f.severity]}</span>
                  <span className="finding-code">{f.code}</span>
                  <span className="finding-message">{f.message}</span>
                  <span className="finding-line t-caption">
                    {basename(f.path)}:{f.line}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}