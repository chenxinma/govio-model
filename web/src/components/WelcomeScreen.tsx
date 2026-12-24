/**
 * 欢迎页（全屏）：无当前工程时显示，不渲染空三栏。
 * 新建模型 → 三步向导；已有工程列表来自 project_list_result（点击 project_open）。
 */
import { useStore } from "../store.ts";
import { send } from "../ws.ts";

export function WelcomeScreen() {
  const connected = useStore((s) => s.connected);
  const projectList = useStore((s) => s.projectList);
  const projectListLoaded = useStore((s) => s.projectListLoaded);
  const projectError = useStore((s) => s.projectError);
  const pendingProject = useStore((s) => s.pendingProject);
  const setNewProjectOpen = useStore((s) => s.setNewProjectOpen);
  const beginProject = useStore((s) => s.beginProject);
  const clearProjectError = useStore((s) => s.clearProjectError);

  const refresh = (): void => {
    if (!connected) return;
    clearProjectError();
    send({ type: "project_list" });
  };

  const openProject = (dir: string, name: string): void => {
    if (!connected || pendingProject) return;
    beginProject("open", name);
    send({ type: "project_open", dir });
  };

  return (
    <div className="welcome">
      <div className="welcome-card">
        <header className="welcome-head">
          <h1 className="welcome-title">govio-model Studio</h1>
          <p className="welcome-subtitle">数据建模治理工作台 · 一期 3NF</p>
        </header>

        <div className="welcome-actions">
          <button
            type="button"
            className="button-primary"
            disabled={!connected}
            onClick={() => setNewProjectOpen(true)}
          >
            新建模型
          </button>
          <button
            type="button"
            className="button-small"
            disabled={!connected}
            onClick={refresh}
            title="重新扫描 models/*/model.yaml"
          >
            刷新工程列表
          </button>
        </div>

        <section className="welcome-projects">
          <div className="welcome-projects-head t-micro">
            {!connected
              ? "未连接服务 · 正在连接…"
              : !projectListLoaded
                ? "已连接 · 正在读取工程列表…"
                : `已有工程（${projectList.length}）`}
          </div>
          {!connected && (
            <p className="welcome-hint t-caption t-subtle">
              正在连接 `/ws` 服务；连接成功后可新建模型或打开已有工程。
            </p>
          )}
          {connected && projectListLoaded && projectList.length === 0 && (
            <p className="welcome-hint t-caption t-subtle">
              暂无已有工程（只扫描 `models/*/model.yaml`）。从「新建模型」开始。
            </p>
          )}
          {connected && projectListLoaded && projectList.length > 0 && (
            <ul className="welcome-project-list">
              {projectList.map((p) => (
                <li key={p.dir}>
                  <button
                    type="button"
                    className="welcome-project-row"
                    disabled={pendingProject !== null}
                    onClick={() => openProject(p.dir, p.name)}
                  >
                    <span className="welcome-project-name">{p.name}</span>
                    <span className="welcome-project-dir t-mono t-caption">{p.dir}</span>
                    <span className="welcome-project-entry t-mono t-caption t-subtle">
                      {p.entry}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {projectError !== null && (
          <div className="project-error-banner" role="alert">
            <span className="sev-badge sev-error">E</span>
            <span className="project-error-text">
              {projectError.message}
              <span className="t-mono t-caption t-subtle">（{projectError.code}）</span>
            </span>
            <button
              type="button"
              className="button-small"
              onClick={clearProjectError}
              aria-label="关闭错误提示"
            >
              关闭
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
