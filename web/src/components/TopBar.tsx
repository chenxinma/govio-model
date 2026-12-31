/**
 * 顶栏：工程下拉（新建 / 打开工程列表 / 工程设置）· entry（mono caption）
 * · 保存区（已保存 / 未保存 n 个文件 + 全部保存 + 逐文件 Save）
 * · 四态计数（带 sev-badge，可点击筛选 findings）。
 */
import { useEffect, useRef, useState } from "react";
import { basename } from "../path.ts";
import { dirtyPaths, manifestDirty, useStore } from "../store.ts";
import { saveAllDirty } from "../save.ts";
import { send } from "../ws.ts";
import type { Severity } from "../../../src/dsl/types.ts";
import { SEVERITY_HELP } from "../../../src/semantics/explain.ts";
import { SEVERITY_LETTER } from "../severity.ts";

const SEVERITIES: readonly Severity[] = ["error", "warn", "info", "unknown"];

export function TopBar() {
  const project = useStore((s) => s.project);
  const entry = useStore((s) => s.entry);
  const files = useStore((s) => s.files);
  const manifest = useStore((s) => s.manifest);
  const summary = useStore((s) => s.summary);
  const findingsFilter = useStore((s) => s.findingsFilter);
  const connected = useStore((s) => s.connected);
  const projectList = useStore((s) => s.projectList);
  const projectListLoaded = useStore((s) => s.projectListLoaded);
  const projectError = useStore((s) => s.projectError);
  const newProjectOpen = useStore((s) => s.newProjectOpen);
  const pendingProject = useStore((s) => s.pendingProject);
  const setNewProjectOpen = useStore((s) => s.setNewProjectOpen);
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const setReverseOpen = useStore((s) => s.setReverseOpen);
  const beginProject = useStore((s) => s.beginProject);
  const clearProjectError = useStore((s) => s.clearProjectError);
  const toggleFindingsFilter = useStore((s) => s.toggleFindingsFilter);

  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menuOpen]);

  const dirty = dirtyPaths(files);
  const mDirty = manifestDirty(manifest);
  const dirtyCount = dirty.length + (mDirty ? 1 : 0);

  const toggleMenu = (): void => {
    const next = !menuOpen;
    setMenuOpen(next);
    if (next && connected) send({ type: "project_list" });
  };

  const openProject = (dir: string, name: string): void => {
    setMenuOpen(false);
    if (!connected || pendingProject) return;
    clearProjectError();
    beginProject("open", name);
    send({ type: "project_open", dir });
  };

  const exportReport = (kind: "design-doc" | "scorecard"): void => {
    setMenuOpen(false);
    if (!connected) return;
    const drafts: Record<string, string> = {};
    for (const p of dirty) {
      const buf = files[p];
      if (buf) drafts[p] = buf.text;
    }
    send({ type: "export_report", kind, drafts });
  };

  return (
    <header className="topbar">
      <div className="topbar-project-wrap" ref={wrapRef}>
        <button
          type="button"
          className="topbar-project topbar-project-button"
          onClick={toggleMenu}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
        >
          <span>{project || "govio-model"}</span>
          <span className="topbar-project-caret" aria-hidden="true">
            ▾
          </span>
        </button>
        {menuOpen && (
          <div className="project-menu" role="menu">
            <button
              type="button"
              className="project-menu-item"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setNewProjectOpen(true);
              }}
            >
              新建模型…
            </button>
            <button
              type="button"
              className="project-menu-item"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setSettingsOpen(true);
              }}
            >
              工程设置…
            </button>
            <button
              type="button"
              className="project-menu-item"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setReverseOpen(true);
              }}
            >
              从数据源逆向…
            </button>
            <button
              type="button"
              className="project-menu-item"
              role="menuitem"
              onClick={() => exportReport("design-doc")}
            >
              导出说明书（Markdown）
            </button>
            <button
              type="button"
              className="project-menu-item"
              role="menuitem"
              onClick={() => exportReport("scorecard")}
            >
              导出 Scorecard（JSON）
            </button>
            <div className="project-menu-sep" />
            <div className="project-menu-head t-micro">打开工程</div>
            {!connected && (
              <div className="project-menu-empty t-caption t-subtle">未连接服务</div>
            )}
            {connected && !projectListLoaded && (
              <div className="project-menu-empty t-caption t-subtle">正在读取工程列表…</div>
            )}
            {connected && projectListLoaded && projectList.length === 0 && (
              <div className="project-menu-empty t-caption t-subtle">暂无已有工程</div>
            )}
            {projectList.map((p) => (
              <button
                key={p.dir}
                type="button"
                className={`project-menu-item project-menu-project${
                  p.name === project ? " project-menu-item-current" : ""
                }`}
                role="menuitem"
                onClick={() => openProject(p.dir, p.name)}
              >
                <span className="project-menu-name">{p.name}</span>
                <span className="project-menu-dir t-mono t-caption t-subtle">{p.dir}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {entry && <span className="t-caption t-mono topbar-entry">{entry}</span>}
      <span className="topbar-spacer" />

      {projectError !== null && !newProjectOpen && (
        <div className="topbar-error" role="alert">
          <span className="sev-badge sev-error">E</span>
          <span className="t-caption">{projectError.message}</span>
          <button
            type="button"
            className="button-small"
            onClick={clearProjectError}
            aria-label="关闭工程错误提示"
          >
            ×
          </button>
        </div>
      )}

      <div className="topbar-saves">
        <span className={`topbar-save-status t-caption${dirtyCount > 0 ? " topbar-save-status-dirty" : ""}`}>
          {dirtyCount === 0 ? "已保存" : `未保存 ${dirtyCount} 个文件`}
        </span>
        {dirty.map((p) => {
          const buf = files[p];
          return (
            <button
              key={p}
              type="button"
              className="button-small"
              title={`保存 ${p}（唯一写盘路径）`}
              onClick={() => buf && send({ type: "save", path: p, text: buf.text })}
            >
              Save {basename(p)}
            </button>
          );
        })}
        {mDirty && manifest && (
          <button
            type="button"
            className="button-small"
            title={`保存 ${manifest.path}（唯一写盘路径）`}
            onClick={() => send({ type: "save", path: manifest.path, text: manifest.text })}
          >
            Save model.yaml
          </button>
        )}
        {dirtyCount > 0 && (
          <button
            type="button"
            className="button-primary topbar-save-all"
            title="保存全部脏文件（Cmd/Ctrl + S）"
            onClick={saveAllDirty}
          >
            全部保存
          </button>
        )}
      </div>

      <div className="topbar-counts">
        {SEVERITIES.map((sev) => {
          const count = summary[sev] ?? 0;
          const active = findingsFilter === sev;
          return (
            <button
              key={sev}
              type="button"
              className={`topbar-count${active ? " topbar-count-active" : ""}`}
              title={
                `${SEVERITY_HELP[sev].label}（${sev}）：${SEVERITY_HELP[sev].hint}` +
                (active ? "；点击取消筛选" : "；点击筛选")
              }
              aria-pressed={active}
              onClick={() => toggleFindingsFilter(sev)}
            >
              <span className={`sev-badge sev-${sev}`}>{SEVERITY_LETTER[sev]}</span>
              <span className="t-micro">{count}</span>
            </button>
          );
        })}
      </div>
    </header>
  );
}
