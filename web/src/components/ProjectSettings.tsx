/**
 * 工程设置面板：model.yaml 原始 YAML 等宽编辑（不进 DSL tabs）。
 * 保存走同一条 `save` 写盘路径；改名/entry 等清单项变更需重新打开工程生效。
 */
import { useStore } from "../store.ts";
import { send } from "../ws.ts";
import { SEVERITY_LETTER } from "../severity.ts";

export function ProjectSettings() {
  const project = useStore((s) => s.project);
  const manifest = useStore((s) => s.manifest);
  const manifestJustSaved = useStore((s) => s.manifestJustSaved);
  const findings = useStore((s) => s.findings);
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const setManifestDraft = useStore((s) => s.setManifestDraft);

  const dirty = manifest !== null && manifest.text !== manifest.savedText;
  const manifestFindings = manifest
    ? findings.filter(
        (f) =>
          f.path === manifest.path ||
          f.path.endsWith("/model.yaml") ||
          f.path === "model.yaml" ||
          f.code.startsWith("CFG-")
      )
    : [];

  const save = (): void => {
    if (!manifest || !dirty) return;
    send({ type: "save", path: manifest.path, text: manifest.text });
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setSettingsOpen(false);
      }}
    >
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-label="工程设置">
        <header className="modal-head">
          <div>
            <h2 className="modal-title">工程设置</h2>
            <p className="modal-subtitle t-caption t-subtle">
              {project || "govio-model"} · model.yaml（工程清单真源）
            </p>
          </div>
          <button
            type="button"
            className="button-small"
            onClick={() => setSettingsOpen(false)}
          >
            关闭
          </button>
        </header>

        <div className="modal-body">
          {manifest === null ? (
            <p className="t-caption t-subtle">当前工程没有可用的 model.yaml 文本。</p>
          ) : (
            <>
              <div className="settings-path-row">
                <span className="t-micro">文件路径</span>
                <span className="settings-path t-mono t-caption">{manifest.path}</span>
                <span className="settings-dirty t-caption">
                  {dirty ? "未保存" : "已保存"}
                </span>
              </div>
              <textarea
                className="modal-textarea settings-yaml t-mono"
                value={manifest.text}
                onChange={(e) => setManifestDraft(e.target.value)}
                spellCheck={false}
                rows={20}
              />
              <p className="field-hint t-caption t-subtle">
                保存经服务端 `save` 写盘；name / entry 等清单项变更需重新打开工程生效。
                清单校验由 check 返回的 CFG-* findings 体现。
              </p>
              {manifestJustSaved && !dirty && (
                <p className="settings-saved t-caption">已写盘；如改动了 name / entry，请重新打开工程生效。</p>
              )}
              {manifestFindings.length > 0 && (
                <div className="settings-findings">
                  <div className="t-micro">清单 findings（{manifestFindings.length}）</div>
                  {manifestFindings.map((f, i) => (
                    <div key={`${f.code}:${f.line}:${i}`} className="settings-finding-row t-caption">
                      <span className={`sev-badge sev-${f.severity}`}>
                        {SEVERITY_LETTER[f.severity]}
                      </span>
                      <span className="finding-code">{f.code}</span>
                      <span>{f.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <footer className="modal-foot">
          <span className="t-caption t-subtle">
            {dirty ? "有未保存改动（Cmd/Ctrl+S 也可保存全部）" : "没有未保存改动"}
          </span>
          <div className="modal-foot-right">
            <button
              type="button"
              className="button-small"
              onClick={() => setSettingsOpen(false)}
            >
              关闭
            </button>
            <button
              type="button"
              className="button-primary"
              onClick={save}
              disabled={!manifest || !dirty}
              title={manifest ? `保存 ${manifest.path}（唯一写盘路径）` : undefined}
            >
              保存 model.yaml
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
