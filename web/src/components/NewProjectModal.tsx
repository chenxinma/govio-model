/**
 * 新建模型三步向导（单 modal，可后退）：
 *   ① 模型来源（空白起步 / 粘贴 DBML）→ ② 工程信息（名称 slug 预览 + 入口文件名 + 文件预览）
 *   → ③ 范式档位（固定 3NF 说明）→ 提交 project_create。
 * 提交后 modal 不关闭；成功由服务端 ready 驱动 store.ingestReady 进入 studio；
 * 失败在 modal 内显示 project_error.message。
 */
import { useState } from "react";
import { useStore } from "../store.ts";
import { send } from "../ws.ts";

type SourceKind = "blank" | "dbml";
type Step = 1 | 2 | 3;

const STEPS: { step: Step; label: string }[] = [
  { step: 1, label: "模型来源" },
  { step: 2, label: "工程信息" },
  { step: 3, label: "范式档位" },
];

/** 与服务端 projectSlug 同规则：小写、非 ASCII 字母数字折成 `-` */
function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * 与服务端 server/project.ts 的 yamlScalar 同规则（勿单边改）：
 * 安全 plain 不加引号；歧义/特殊字符（中文、空格、YAML 关键字等）用 JSON 双引号。
 */
function yamlScalar(value: string): string {
  const plainSafe = /^[A-Za-z][A-Za-z0-9_./-]*$/;
  const ambiguous = ["true", "false", "null", "yes", "no", "on", "off", "~"].includes(value.toLowerCase()) ||
    /^[-+]?[0-9._]+$/.test(value);
  return plainSafe.test(value) && !ambiguous ? value : JSON.stringify(value);
}

const ENTRY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*\.dbml$/;

export function NewProjectModal() {
  const projectError = useStore((s) => s.projectError);
  const pendingProject = useStore((s) => s.pendingProject);
  const setNewProjectOpen = useStore((s) => s.setNewProjectOpen);
  const beginProject = useStore((s) => s.beginProject);
  const clearProjectError = useStore((s) => s.clearProjectError);

  const [step, setStep] = useState<Step>(1);
  const [sourceKind, setSourceKind] = useState<SourceKind>("blank");
  const [dbmlText, setDbmlText] = useState("");
  const [name, setName] = useState("");
  const [entry, setEntry] = useState("main.dbml");

  const creating = pendingProject?.kind === "create";

  const slug = slugify(name);
  const nameOk = name.trim() !== "" && slug !== "" && !/[\r\n]/.test(name);
  const entryTrimmed = entry.trim();
  const entryOk = ENTRY_RE.test(entryTrimmed);
  const sourceOk = sourceKind === "blank" || dbmlText.trim() !== "";

  const entryPath = `models/${slug || "<slug>"}/${entryTrimmed || "main.dbml"}`;
  const manifestPath = `models/${slug || "<slug>"}/model.yaml`;

  const manifestPreview = [
    "# 模型工程清单（govio-model studio 新建；键序固定 / LF / 无时间戳）",
    `name: ${yamlScalar(name.trim() || "<name>")}`,
    'version: "1.0.0"',
    "paradigm: 3nf",
    "lifecycle_state: draft",
    "",
    "inputs:",
    `  entry: ${yamlScalar(entryPath)}`,
    "  materials: []",
    "  tds_source: null",
    "",
    "checks: default",
    "",
    "gate:",
    "  mode: strict",
    "  block_on: [error]",
    "  scorecard_thresholds: null",
    "",
  ].join("\n");

  const entryPreview =
    sourceKind === "blank"
      ? [
          `// ${name.trim() || "<name>"} 模型入口（govio-model studio 新建）`,
          "//",
          "// 在此写 DBML 的 Table / Ref 定义；空文件 check 返回 0 表。",
          "",
        ].join("\n")
      : dbmlText;

  const close = (): void => {
    if (creating) return;
    clearProjectError();
    setNewProjectOpen(false);
  };

  const next = (): void => {
    if (step === 1 && !sourceOk) return;
    if (step === 2 && (!nameOk || !entryOk)) return;
    if (step < 3) setStep((s) => (s + 1) as Step);
  };

  const back = (): void => {
    clearProjectError();
    if (step > 1) setStep((s) => (s - 1) as Step);
  };

  const submit = (): void => {
    if (!nameOk || !entryOk || !sourceOk || creating) return;
    clearProjectError();
    beginProject("create", name.trim());
    send({
      type: "project_create",
      name: name.trim(),
      entry: entryTrimmed,
      source: sourceKind === "blank" ? { kind: "blank" } : { kind: "dbml", text: dbmlText },
    });
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label="新建模型">
        <header className="modal-head">
          <div>
            <h2 className="modal-title">新建模型</h2>
            <p className="modal-subtitle t-caption t-subtle">
              生成 `model.yaml` + 入口 DBML 骨架（直接落盘为工程真源）
            </p>
          </div>
          <button
            type="button"
            className="button-small"
            onClick={close}
            disabled={creating}
            aria-label="关闭新建向导"
          >
            关闭
          </button>
        </header>

        <div className="modal-body">
          <ol className="wizard-steps" aria-label="新建步骤">
            {STEPS.map((s) => (
              <li
                key={s.step}
                className={`wizard-step${s.step === step ? " wizard-step-active" : ""}${
                  s.step < step ? " wizard-step-done" : ""
                }`}
              >
                <span className="wizard-step-num t-mono">{s.step}</span>
                <span className="t-caption">{s.label}</span>
              </li>
            ))}
          </ol>

          {step === 1 && (
            <section className="wizard-section">
              <div className="source-options">
                <button
                  type="button"
                  className={`source-option${sourceKind === "blank" ? " source-option-active" : ""}`}
                  onClick={() => setSourceKind("blank")}
                  disabled={creating}
                >
                  <span className="source-option-title">空白起步</span>
                  <span className="source-option-desc t-caption t-muted">
                    只写注释头，进入工作台后手写或让 Agent 起草第一张表。
                  </span>
                </button>
                <button
                  type="button"
                  className={`source-option${sourceKind === "dbml" ? " source-option-active" : ""}`}
                  onClick={() => setSourceKind("dbml")}
                  disabled={creating}
                >
                  <span className="source-option-title">粘贴 DBML</span>
                  <span className="source-option-desc t-caption t-muted">
                    把已有的 DBML 作为入口文件；创建时服务端会 parse 校验。
                  </span>
                </button>
              </div>
              {sourceKind === "dbml" && (
                <label className="field">
                  <span className="field-label t-caption-strong">DBML 内容</span>
                  <textarea
                    className="modal-textarea t-mono"
                    value={dbmlText}
                    onChange={(e) => setDbmlText(e.target.value)}
                    placeholder={"Table customer {\n  id bigint [pk, definition: \"客户主键\"]\n}"}
                    spellCheck={false}
                    rows={12}
                    disabled={creating}
                  />
                  <span className="field-hint t-caption t-subtle">
                    创建时经 @dbml/core 校验；非法内容会留在本向导内并提示行列。
                  </span>
                </label>
              )}
            </section>
          )}

          {step === 2 && (
            <section className="wizard-section">
              <label className="field">
                <span className="field-label t-caption-strong">模型名称</span>
                <input
                  className="text-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：客户主数据"
                  disabled={creating}
                />
                <span className="field-hint t-caption t-subtle">
                  目录 slug 预览：
                  <span className="t-mono">{slug === "" ? "（需含 ASCII 字母或数字）" : `models/${slug}`}</span>
                </span>
              </label>
              <label className="field">
                <span className="field-label t-caption-strong">入口文件名</span>
                <input
                  className="text-input t-mono"
                  value={entry}
                  onChange={(e) => setEntry(e.target.value)}
                  placeholder="main.dbml"
                  disabled={creating}
                />
                {!entryOk && entryTrimmed !== "" && (
                  <span className="field-hint field-hint-error t-caption">
                    入口文件名须为合法文件名并以 .dbml 结尾（如 main.dbml）。
                  </span>
                )}
              </label>

              <div className="preview-grid">
                <div className="preview-block">
                  <div className="preview-head t-micro">
                    {manifestPath}
                  </div>
                  <pre className="code-preview">{manifestPreview}</pre>
                </div>
                <div className="preview-block">
                  <div className="preview-head t-micro">{entryPath}</div>
                  <pre className="code-preview">{entryPreview}</pre>
                </div>
              </div>
            </section>
          )}

          {step === 3 && (
            <section className="wizard-section">
              <div className="paradigm-card">
                <div className="paradigm-name">3NF（第三范式）</div>
                <p className="paradigm-desc t-caption t-muted">
                  一期仅支持贴源 3NF；Star / Data Vault 档位二期再开放。生成的
                  `model.yaml` 固定写入 `paradigm: 3nf`。
                </p>
              </div>
              <dl className="wizard-summary">
                <div>
                  <dt className="t-micro">名称</dt>
                  <dd>{name.trim()}</dd>
                </div>
                <div>
                  <dt className="t-micro">来源</dt>
                  <dd>{sourceKind === "blank" ? "空白起步" : "粘贴 DBML"}</dd>
                </div>
                <div>
                  <dt className="t-micro">工程目录</dt>
                  <dd className="t-mono">models/{slug}</dd>
                </div>
                <div>
                  <dt className="t-micro">入口文件</dt>
                  <dd className="t-mono">{entryTrimmed}</dd>
                </div>
              </dl>
            </section>
          )}

          {projectError !== null && (
            <div className="project-error-banner modal-error" role="alert">
              <span className="sev-badge sev-error">E</span>
              <span className="project-error-text">
                {projectError.message}
                <span className="t-mono t-caption t-subtle">（{projectError.code}）</span>
              </span>
            </div>
          )}
        </div>

        <footer className="modal-foot">
          {step > 1 ? (
            <button type="button" className="button-small" onClick={back} disabled={creating}>
              上一步
            </button>
          ) : (
            <span />
          )}
          <div className="modal-foot-right">
            {step < 3 ? (
              <button
                type="button"
                className="button-primary"
                onClick={next}
                disabled={
                  creating ||
                  (step === 1 && !sourceOk) ||
                  (step === 2 && (!nameOk || !entryOk))
                }
              >
                下一步
              </button>
            ) : (
              <button
                type="button"
                className="button-primary"
                onClick={submit}
                disabled={creating || !nameOk || !entryOk || !sourceOk}
              >
                {creating ? "创建中…" : "创建并进入"}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
