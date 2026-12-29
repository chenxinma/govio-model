/**
 * 左栏：DSL 编辑（draft buffer）。
 * tabs（nav-pill，+ 新建 *.dbml 到 buffer）→ CodeMirror（DBML 语言扩展 + 补全 + lint + hover）
 * → 底部 findings 列表（可折叠、按 TopBar 筛选）。
 * locate(path,line)：切 tab + scrollIntoView + 临时行高亮（2s 后移除）。
 */
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { linter, setDiagnostics } from "@codemirror/lint";
import { EditorView, keymap } from "@codemirror/view";
import { useEffect, useMemo, useRef, useState } from "react";
import { basename, isProtectedDbmlFile } from "../path.ts";
import { SEVERITY_LETTER } from "../severity.ts";
import { useStore } from "../store.ts";
import { send } from "../ws.ts";
import { dbmlLanguage } from "../dsl-lang/dbml.ts";
import { dbmlAutocompletion, dbmlHover } from "../dsl-lang/completions.ts";
import { findingsToDiagnostics } from "../dsl-lang/lint.ts";
import { formatDbml } from "../dsl-lang/format.ts";
import { newDbmlFileText } from "../prompts.ts";

const DBML_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*\.dbml$/;

function dirOf(path: string): string {
  const norm = path.split("\\").join("/");
  const i = norm.lastIndexOf("/");
  return i >= 0 ? norm.slice(0, i + 1) : "";
}

export function DslPane() {
  const files = useStore((s) => s.files);
  const activePath = useStore((s) => s.activePath);
  const entry = useStore((s) => s.entry);
  const findings = useStore((s) => s.findings);
  const findingsFilter = useStore((s) => s.findingsFilter);
  const manifest = useStore((s) => s.manifest);
  const locateReq = useStore((s) => s.locate);
  const editorFocusSeq = useStore((s) => s.editorFocusSeq);
  const setActivePath = useStore((s) => s.setActivePath);
  const setDraft = useStore((s) => s.setDraft);
  const createFile = useStore((s) => s.createFile);
  const insertTableTemplate = useStore((s) => s.insertTableTemplate);
  const requestLocate = useStore((s) => s.requestLocate);
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const setFindingsFilter = useStore((s) => s.setFindingsFilter);
  const connected = useStore((s) => s.connected);
  const projectDir = useStore((s) => s.projectDir);
  const fileError = useStore((s) => s.fileError);
  const setFileError = useStore((s) => s.setFileError);

  const [findingsOpen, setFindingsOpen] = useState(true);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [newFileError, setNewFileError] = useState("");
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

  // 聚焦 DSL 编辑器（空模型 CTA「手写 DBML」）
  useEffect(() => {
    if (editorFocusSeq === 0) return;
    const id = window.setTimeout(() => viewRef.current?.view?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [editorFocusSeq, activePath]);

  // TopBar 计数点击筛选时，确保 findings 面板展开可见
  useEffect(() => {
    if (findingsFilter !== null) setFindingsOpen(true);
  }, [findingsFilter]);

  // store findings 更新（不含文档变化）时主动刷新 lint 诊断
  useEffect(() => {
    const id = window.setTimeout(() => {
      const view = viewRef.current?.view;
      if (!view || activePath === null) return;
      const state = useStore.getState();
      view.dispatch(
        setDiagnostics(
          view.state,
          findingsToDiagnostics(state.findings, activePath, view.state.doc)
        )
      );
    }, 0);
    return () => window.clearTimeout(id);
  }, [findings, activePath]);

  useEffect(() => () => window.clearTimeout(highlightTimer.current), []);

  const extensions = useMemo(
    () => [
      dbmlLanguage(),
      dbmlAutocompletion(),
      dbmlHover(),
      keymap.of([
        {
          key: "Mod-Shift-f",
          run: (view) => {
            formatView(view);
            return true;
          },
        },
      ]),
      linter(
        (view) => {
          if (activePath === null) return [];
          return findingsToDiagnostics(useStore.getState().findings, activePath, view.state.doc);
        },
        { delay: 200 }
      ),
      EditorView.lineWrapping,
      // A5 反向定位：光标所在行 → 画布高亮对应节点（纯函数在 shared/canvas.ts）
      EditorView.updateListener.of((update) => {
        if (!update.selectionSet && !update.docChanged) return;
        const state = useStore.getState();
        if (state.activePath === null) return;
        const head = update.state.selection.main.head;
        state.setCursor({ path: state.activePath, line: update.state.doc.lineAt(head).number });
      }),
    ],
    [activePath]
  );

  const paths = Object.keys(files).sort();
  const buf = activePath !== null ? files[activePath] : undefined;
  const visibleFindings = findingsFilter
    ? findings.filter((f) => f.severity === findingsFilter)
    : findings;

  const baseDir = dirOf(activePath ?? (entry !== "" ? entry : ""));
  const deleteProtected = activePath !== null && isProtectedDbmlFile(activePath, entry);

  function formatView(view: EditorView): void {
    const path = useStore.getState().activePath;
    if (path === null) return;
    const current = view.state.doc.toString();
    const next = formatDbml(current);
    if (next === current) return;
    view.dispatch({ changes: { from: 0, to: current.length, insert: next } });
  }

  const formatActive = (): void => {
    const view = viewRef.current?.view;
    if (view) {
      formatView(view);
      return;
    }
    if (activePath !== null && buf !== undefined) {
      setDraft(activePath, formatDbml(buf.text));
    }
  };

  const submitNewFile = (): void => {
    const name = newFileName.trim();
    if (!DBML_FILENAME_RE.test(name)) {
      setNewFileError("文件名须为合法 *.dbml（字母/数字/下划线/连字符，不含路径）");
      return;
    }
    const path = baseDir + name;
    if (files[path] !== undefined) {
      setNewFileError(`文件已存在于当前 buffer：${path}`);
      return;
    }
    createFile(path, newDbmlFileText(name));
    setNewFileOpen(false);
    setNewFileName("");
    setNewFileError("");
  };

  const cancelNewFile = (): void => {
    setNewFileOpen(false);
    setNewFileName("");
    setNewFileError("");
  };

  const deleteActiveFile = (): void => {
    if (activePath === null || deleteProtected) return;
    if (!connected) {
      setFileError("未连接服务，无法删除文件");
      return;
    }
    const current = files[activePath];
    const dirty = current !== undefined && current.text !== current.savedText;
    const ok = window.confirm(
      `确定删除 ${basename(activePath)}？此操作会立即删除磁盘文件，并移除其他文件对它的 use 引用。` +
        (dirty ? "当前文件的未保存编辑也会一并丢弃。" : "")
    );
    if (!ok) return;
    const drafts: Record<string, string> = {};
    for (const [path, buf] of Object.entries(files)) {
      if (buf.text !== buf.savedText) drafts[path] = buf.text;
    }
    setFileError(null);
    send({ type: "delete_file", path: activePath, drafts, projectDir });
  };

  const isManifestFinding = (path: string): boolean =>
    (manifest !== null && path === manifest.path) ||
    path === "model.yaml" ||
    path.endsWith("/model.yaml");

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
        {newFileOpen ? (
          <form
            className="dsl-new-file"
            onSubmit={(e) => {
              e.preventDefault();
              submitNewFile();
            }}
          >
            <input
              className="dsl-new-file-input t-mono"
              value={newFileName}
              autoFocus
              placeholder="new.dbml"
              onChange={(e) => {
                setNewFileName(e.target.value);
                setNewFileError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") cancelNewFile();
              }}
              aria-label="新建 DBML 文件名"
            />
            <button type="submit" className="button-small">
              创建
            </button>
            <button type="button" className="button-small" onClick={cancelNewFile}>
              取消
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="dsl-tab-add"
            title="新建 *.dbml 文件到 buffer（保存走 Save）"
            onClick={() => {
              setNewFileOpen(true);
              setNewFileError("");
            }}
          >
            +
          </button>
        )}
      </nav>

      <div className="dsl-toolbar">
        <button
          type="button"
          className="button-small"
          title="向当前入口 DBML 末尾插入最小 Table 模板"
          onClick={() => insertTableTemplate()}
        >
          + 新建表
        </button>
        {activePath !== null && (
          <button
            type="button"
            className="dsl-format-btn"
            title="格式化当前 DBML（仅调整缩进与空白；Cmd/Ctrl + Shift + F）"
            aria-label="格式化 DBML"
            onClick={formatActive}
          >
            <svg
              viewBox="0 0 24 24"
              width="15"
              height="15"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72" />
              <path d="m14 7 3 3" />
              <path d="M5 6v4" />
              <path d="M19 14v4" />
              <path d="M10 2v2" />
              <path d="M7 8H3" />
              <path d="M21 16h-4" />
              <path d="M11 3H9" />
            </svg>
          </button>
        )}
        {activePath !== null && (
          <button
            type="button"
            className="dsl-format-btn"
            disabled={deleteProtected || !connected}
            title={deleteProtected ? "main.dbml 与工程入口不可删除" : "删除当前 DBML 文件（立即删除磁盘）"}
            aria-label="删除文件"
            onClick={deleteActiveFile}
          >
            <svg
              viewBox="0 0 24 24"
              width="15"
              height="15"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 6h18" />
              <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
              <path d="M10 11v6" />
              <path d="M14 11v6" />
            </svg>
          </button>
        )}
      </div>

      {(newFileError !== "" || fileError !== null) && (
        <div className="dsl-new-file-error t-caption" role="alert">
          {newFileError !== "" ? newFileError : fileError}
        </div>
      )}

      <div className="dsl-editor">
        {buf !== undefined && activePath !== null && (
          <CodeMirror
            key={activePath}
            ref={viewRef}
            value={buf.text}
            // lineWrapping：DBML 的 metadata 行很长，折行后不需要横向滚动
            extensions={extensions}
            onChange={(v) => setDraft(activePath, v)}
            height="100%"
            basicSetup={{ foldGutter: false, highlightActiveLine: false, autocompletion: false }}
          />
        )}
      </div>

      <section className="findings">
        <div className="findings-head">
          <button
            type="button"
            className="findings-toggle t-micro"
            onClick={() => setFindingsOpen((o) => !o)}
          >
            {findingsOpen ? "▾" : "▸"} Findings ({visibleFindings.length}
            {findingsFilter ? ` / ${findings.length}` : ""})
          </button>
          {findingsFilter && (
            <button
              type="button"
              className="findings-filter-chip t-micro"
              title="清除筛选"
              onClick={() => setFindingsFilter(null)}
            >
              筛选 {findingsFilter} ×
            </button>
          )}
        </div>
        {findingsOpen && (
          <div className="findings-list">
            {visibleFindings.length === 0 && (
              <div className="findings-empty t-caption t-subtle">
                {findingsFilter ? "没有符合筛选的 findings。" : "暂无 findings。"}
              </div>
            )}
            {visibleFindings.map((f, i) => {
              // 闭包外的 finding（model.yaml / 规范包 / 码表）定位不到 DBML 行：
              // model.yaml 可打开工程设置；其余无对应面板，保持禁用避免假可点态
              const inClosure = files[f.path] !== undefined;
              const manifestFinding = !inClosure && isManifestFinding(f.path);
              return (
                <button
                  key={`${f.path}:${f.line}:${f.code}:${i}`}
                  type="button"
                  className={`finding-row${inClosure || manifestFinding ? "" : " finding-row-disabled"}`}
                  disabled={!inClosure && !manifestFinding}
                  title={
                    inClosure
                      ? undefined
                      : manifestFinding
                        ? "打开工程设置（model.yaml）"
                        : `${basename(f.path)} 不在 DSL 闭包内，不可定位`
                  }
                  onClick={() => {
                    if (inClosure) {
                      requestLocate({ path: f.path, line: f.line, column: f.column });
                    } else if (manifestFinding) {
                      setSettingsOpen(true);
                    }
                  }}
                >
                  <span className={`sev-badge sev-${f.severity}`}>{SEVERITY_LETTER[f.severity]}</span>
                  <span className="finding-code">{f.code}</span>
                  <span className="finding-message">{f.message}</span>
                  <span className="finding-line t-caption">
                    {basename(f.path)}:{f.line}
                    {manifestFinding ? " · 设置" : ""}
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
