/** 顶栏：工程名（serif）· entry（mono caption）· 脏文件 Save · 四态计数（mono uppercase micro） */
import { dirtyPaths, useStore } from "../store.ts";
import { send } from "../ws.ts";

function basename(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
}

export function TopBar() {
  const project = useStore((s) => s.project);
  const entry = useStore((s) => s.entry);
  const files = useStore((s) => s.files);
  const summary = useStore((s) => s.summary);
  const dirty = dirtyPaths(files);

  return (
    <header className="topbar">
      <span className="topbar-project">{project || "govio-model"}</span>
      {entry && <span className="t-caption t-mono topbar-entry">{entry}</span>}
      <span className="topbar-spacer" />
      <div className="topbar-saves">
        {dirty.map((p) => {
          const buf = files[p];
          return (
            <button
              key={p}
              type="button"
              className="button-primary"
              title={`保存 ${p}（唯一写盘路径）`}
              onClick={() => buf && send({ type: "save", path: p, text: buf.text })}
            >
              Save {basename(p)}
            </button>
          );
        })}
      </div>
      <div className="topbar-counts">
        {Object.entries(summary).map(([key, count]) => (
          <span key={key} className="t-micro">
            {key} {count}
          </span>
        ))}
      </div>
    </header>
  );
}