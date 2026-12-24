/**
 * 空模型 CTA「粘贴 DBML」：把粘贴文本替换当前 entry buffer（不直接写盘；
 * 校验/保存仍走既有 draft → check → save 流程）。
 */
import { useState } from "react";
import { useStore } from "../store.ts";

export function PasteDbmlModal() {
  const entry = useStore((s) => s.entry);
  const files = useStore((s) => s.files);
  const activePath = useStore((s) => s.activePath);
  const setDraft = useStore((s) => s.setDraft);
  const setActivePath = useStore((s) => s.setActivePath);
  const setPasteOpen = useStore((s) => s.setPasteOpen);
  const [text, setText] = useState("");
  const [error, setError] = useState("");

  const target = entry !== "" && files[entry] !== undefined ? entry : activePath;

  const close = (): void => setPasteOpen(false);

  const submit = (): void => {
    if (!target) {
      setError("当前没有可替换的入口文件 buffer。");
      return;
    }
    if (text.trim() === "") {
      setError("粘贴内容不能为空。");
      return;
    }
    setDraft(target, text);
    setActivePath(target);
    setPasteOpen(false);
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label="粘贴 DBML">
        <header className="modal-head">
          <div>
            <h2 className="modal-title">粘贴 DBML</h2>
            <p className="modal-subtitle t-caption t-subtle">
              将替换 <span className="t-mono">{target ?? "（无入口文件）"}</span> 的编辑器 buffer（不会立即写盘）
            </p>
          </div>
          <button type="button" className="button-small" onClick={close}>
            关闭
          </button>
        </header>
        <div className="modal-body">
          <label className="field">
            <span className="field-label t-caption-strong">DBML 文本</span>
            <textarea
              className="modal-textarea t-mono"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setError("");
              }}
              placeholder={"Table customer {\n  id bigint [pk, definition: \"客户主键\"]\n}"}
              spellCheck={false}
              rows={14}
            />
          </label>
          {error !== "" && <div className="project-error-banner modal-error t-caption">{error}</div>}
        </div>
        <footer className="modal-foot">
          <span className="t-caption t-subtle">应用后会触发 check；写盘仍走 Save</span>
          <div className="modal-foot-right">
            <button type="button" className="button-small" onClick={close}>
              取消
            </button>
            <button type="button" className="button-primary" onClick={submit}>
              替换入口 buffer
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
