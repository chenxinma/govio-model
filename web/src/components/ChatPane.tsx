/**
 * 右栏 chat：消息流 + proposal 卡片（Apply/Discard）+ 输入框。
 * user = sans 卡片；assistant = serif 流式正文；thinking / tool = 默认折叠的小行（点开看全文/入参）。
 * 一轮结束（agent_end，含中止）后本轮 thinking + 工具调用收成一行「已处理」，正文全部保留。
 * Apply 把提案文本写入 draft buffer（基底在本会话自己 Apply 出来的文本链上即可重放，
 * 外部改动才判过期）→ 触发 check；永不直接写盘。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { filterCommands, loadCommands, parseSlashCommand } from "../commands/registry.ts";
import type { CommandContext, SlashCommand } from "../commands/types.ts";
import { diffLines } from "../diff.ts";
import { severityClass, severityLetter } from "../severity.ts";
import { ruleHelp } from "../../../src/semantics/explain.ts";
import { useStore, type BatchApplyItem, type ChatItem, type ProcessTool } from "../store.ts";
import { SAMPLE_PROMPTS } from "../prompts.ts";
import { send } from "../ws.ts";
import type { WSProposal } from "../../../shared/ws-protocol.ts";

function ProposalCard({ proposal }: { proposal: WSProposal }) {
  const applyProposal = useStore((s) => s.applyProposal);
  const discardProposal = useStore((s) => s.discardProposal);
  const outcome = useStore((s) => s.handledProposals[proposal.id]);
  const currentText = useStore((s) => s.files[proposal.path]?.text);
  const [applyError, setApplyError] = useState<string | null>(null);
  const OP_LABEL: Record<string, string> = { create: "新增", update: "修改", delete: "删除" };
  const opLabel = OP_LABEL[proposal.op ?? "update"] ?? "修改";
  // diff 预览：优先用提案自带 baseText（应用后仍能看变更）；旧提案回退当前 buffer
  const base = proposal.baseText ?? (outcome === undefined ? currentText : undefined);
  const rows = base !== undefined ? diffLines(base, proposal.newText) : [];
  const MAX_DIFF_ROWS = 120;
  const shownRows = rows.length > MAX_DIFF_ROWS ? rows.slice(0, MAX_DIFF_ROWS) : rows;

  const onApply = (): void => {
    setApplyError(applyProposal(proposal));
  };

  return (
    <div className="proposal-card">
      <div className="proposal-head t-caption t-mono">
        <span className={`proposal-op proposal-op-${proposal.op ?? "update"}`}>{opLabel}</span>
        <span>{proposal.tool}</span>
        <span className="proposal-path" title={proposal.path}>
          {proposal.path}
        </span>
      </div>
      {base !== undefined ? (
        <pre className="proposal-block proposal-diff">
          {shownRows.map((row, i) => (
            <div
              key={i}
              className={`diff-row${row.kind === "gap" ? " diff-gap" : row.kind === "ctx" ? " diff-ctx" : row.kind === "add" ? " diff-add" : " diff-del"}`}
            >
              {row.kind === "gap" ? "…" : `${row.kind === "add" ? "+" : row.kind === "del" ? "-" : " "} ${row.text}`}
            </div>
          ))}
          {rows.length > MAX_DIFF_ROWS && (
            <div className="diff-gap">… 共 {rows.length} 行变更，仅展示前 {MAX_DIFF_ROWS} 行</div>
          )}
        </pre>
      ) : (
        <pre className="proposal-block">{proposal.block}</pre>
      )}
      {proposal.findings.length > 0 && (
        <div className="proposal-findings">
          {proposal.findings.map((f, i) => (
            <div key={`${f.code}:${i}`} className="proposal-finding">
              <span className={`sev-badge ${severityClass(f.severity)}`}>
                {severityLetter(f.severity)}
              </span>
              <span className="proposal-finding-title">{ruleHelp(f.code).title}</span>
              <span className="proposal-finding-code t-mono">{f.code}</span>
              <span className="proposal-finding-msg">{f.message}</span>
            </div>
          ))}
        </div>
      )}
      {applyError !== null && (
        <div className="proposal-apply-error t-caption" role="alert">
          无法应用：{applyError}
        </div>
      )}
      <div className="proposal-summary">{proposal.summary}</div>

      {outcome === undefined ? (
        <div className="proposal-actions">
          <button type="button" className="button-small" onClick={onApply}>
            Apply
          </button>
          <button type="button" className="button-small" onClick={() => discardProposal(proposal.id)}>
            Discard
          </button>
        </div>
      ) : (
        <span className="proposal-handled t-caption">
          {outcome === "applied" ? "已应用到 draft（未写盘）" : "已丢弃"}
        </span>
      )}
    </div>
  );
}

/**
 * 批量应用入口：≥2 条待审提案时出现。全部应用完给一行汇总（成功/过期/失败各几条，
 * 未应用的逐条说明原因），不逐条弹提示。
 */
function BatchApplyBar() {
  const proposals = useStore((s) => s.proposals);
  const handled = useStore((s) => s.handledProposals);
  const applyProposals = useStore((s) => s.applyProposals);
  const [result, setResult] = useState<BatchApplyItem[] | null>(null);

  const pending = proposals.filter((p) => handled[p.id] === undefined);
  if (pending.length < 2 && result === null) return null;

  const onApplyAll = (): void => {
    setResult(applyProposals(pending.map((p) => p.id)));
  };

  const applied = result?.filter((r) => r.status === "applied").length ?? 0;
  const skipped = result?.filter((r) => r.status !== "applied") ?? [];

  return (
    <div className="proposal-batch t-caption">
      {pending.length >= 2 && (
        <div className="proposal-batch-row">
          <button type="button" className="button-small" onClick={onApplyAll}>
            应用全部待审提案（{pending.length}）
          </button>
          <span className="t-subtle">多张表的修改一次性写进 draft（仍由你 Save 落盘）</span>
        </div>
      )}
      {result !== null && (
        <div className="proposal-batch-result" role="status">
          <span>已应用 {applied} 条</span>
          {skipped.map((r) => (
            <div key={r.id} className="t-subtle">
              未应用：{r.message ?? r.status}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** 工具入参 → 可展示文本：bash 展开命令，其余展开 JSON（非 bash 截断 20 行，避免展开区过高） */
function formatArgs(toolName: string, args: unknown): string | null {
  if (args === undefined || args === null) return null;
  if (typeof args === "string") return args;
  const a = args as Record<string, unknown>;
  if (toolName === "bash" && typeof a.command === "string") return a.command;
  const full = JSON.stringify(args, null, 2);
  if (toolName === "bash") return full;
  const lines = full.split("\n");
  return lines.length > 20 ? `${lines.slice(0, 20).join("\n")}\n…` : full;
}

/**
 * 工具调用行：整行可点，默认折叠；展开显示调用入参（agent 运行中也是默认折叠）。
 * 用户点过之后固定为手动值（后续状态刷新不再抢回折叠态）。
 */
function ToolRow({ tool, defaultOpen }: { tool: ProcessTool; defaultOpen?: boolean }) {
  const [override, setOverride] = useState<boolean | null>(null);
  const open = override ?? defaultOpen === true;
  const full = formatArgs(tool.name, tool.args);
  const mark = tool.status === "success" ? "✓" : tool.status === "failure" ? "✗" : "";
  return (
    <div className={`chat-tool${tool.status === "failure" ? " chat-tool-failure" : ""}`}>
      <button
        type="button"
        className="chat-tool-head"
        title={full === null ? "无入参信息" : open ? "收起入参" : "展开入参"}
        onClick={() => setOverride(!open)}
      >
        <span className="chat-caret">{open ? "▾" : "▸"}</span>
        <span className="t-mono">{tool.name}</span>
        {mark !== "" && <span>{mark}</span>}
      </button>
      {open && (
        <pre className="chat-tool-args t-mono">{full ?? "无参数信息"}</pre>
      )}
    </div>
  );
}

/** 思考块：默认折叠，点「Thinking」展开全文 */
function ThinkingRow({ text, defaultOpen }: { text: string; defaultOpen?: boolean }) {
  const [override, setOverride] = useState<boolean | null>(null);
  const open = override ?? defaultOpen === true;
  return (
    <div className="chat-thinking">
      <button type="button" className="chat-thinking-head" onClick={() => setOverride(!open)}>
        <span className="chat-caret">{open ? "▾" : "▸"}</span>
        <span>Thinking</span>
      </button>
      {open && <div className="chat-thinking-body">{text}</div>}
    </div>
  );
}

/**
 * 一轮结束后的过程组：本轮 thinking + 工具调用收成一行「已处理」，点开看全文与入参
 * （组内默认展开 —— 用户已经点了一次「已处理」，不该再点第二次）。
 */
function ProcessGroup({ tools, thinking }: { tools: ProcessTool[]; thinking: string[] }) {
  const [open, setOpen] = useState(false);
  const n = thinking.length + tools.length;
  return (
    <div className="chat-process">
      <button type="button" className="chat-process-head" onClick={() => setOpen(!open)}>
        <span className="chat-caret">{open ? "▾" : "▸"}</span>
        <span>已处理</span>
        <span className="t-subtle">{n} 步</span>
      </button>
      {open && (
        <div className="chat-process-body">
          {thinking.map((t, i) => (
            <ThinkingRow key={`th-${i}`} text={t} defaultOpen />
          ))}
          {tools.map((t, i) => (
            <ToolRow key={`tool-${i}`} tool={t} defaultOpen />
          ))}
        </div>
      )}
    </div>
  );
}

function ChatRow({ item }: { item: ChatItem }) {
  if (item.kind === "user") return <div className="chat-user">{item.text}</div>;
  if (item.kind === "assistant") {
    return (
      <div className="chat-assistant">
        <div className="chat-markdown">
          <Markdown
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
              table: ({ node: _node, ...props }) => (
                <div className="chat-table-wrap">
                  <table {...props} />
                </div>
              ),
            }}
          >
            {item.text}
          </Markdown>
        </div>
      </div>
    );
  }
  if (item.kind === "thinking") return <ThinkingRow text={item.text} />;
  if (item.kind === "tool") return <ToolRow tool={item} />;
  if (item.kind === "process") return <ProcessGroup tools={item.tools} thinking={item.thinking} />;
  if (item.kind === "notice")
    return (
      <div className="chat-notice t-caption t-subtle" role="status">
        {item.text}
      </div>
    );
  return <ProposalCard proposal={item.proposal} />;
}

export function ChatPane() {
  const chat = useStore((s) => s.chat);
  const agentStatus = useStore((s) => s.agentStatus);
  const agentStatusMessage = useStore((s) => s.agentStatusMessage);
  const pushChat = useStore((s) => s.pushChat);
  const chatSeed = useStore((s) => s.chatSeed);
  const seedChat = useStore((s) => s.seedChat);
  const modelOptions = useStore((s) => s.modelOptions);
  const selectedModel = useStore((s) => s.selectedModel);
  const setSelectedModel = useStore((s) => s.setSelectedModel);

  const modelGroups = useMemo(() => {
    const groups = new Map<string, typeof modelOptions>();
    for (const m of modelOptions) {
      const list = groups.get(m.provider);
      if (list) list.push(m);
      else groups.set(m.provider, [m]);
    }
    return [...groups.entries()];
  }, [modelOptions]);

  const onPickModel = (value: string): void => {
    if (value === "") return;
    const picked = modelOptions.find((m) => `${m.provider}/${m.modelId}` === value);
    if (!picked) return;
    const next = { provider: picked.provider, modelId: picked.modelId };
    setSelectedModel(next); // 乐观更新，服务端 model_set 回执最终确认
    send({ type: "set_model", ...next });
  };

  const [draft, setDraft] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [cmdClosed, setCmdClosed] = useState(false);
  const streamRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const commands = useMemo(() => loadCommands(), []);
  const ctx: CommandContext = useMemo(
    () => ({
      clearSession: () => send({ type: "clear" }),
      addSystemMessage: (text: string) => pushChat({ kind: "assistant", text }),
    }),
    [pushChat]
  );
  const suggestions = useMemo(
    () => (draft.startsWith("/") && !/\s/.test(draft) && !cmdClosed ? filterCommands(commands, draft) : []),
    [draft, commands, cmdClosed]
  );
  useEffect(() => {
    setSelectedIndex(0);
  }, [draft]);

  const executeCommand = (command: SlashCommand, args = ""): void => {
    command.handler?.(ctx, args);
    setDraft("");
    setCmdClosed(false);
  };

  // 流式输出时保持贴底
  useEffect(() => {
    const el = streamRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat]);

  // 空模型 CTA / 示例 prompt：填入输入框并聚焦
  useEffect(() => {
    if (!chatSeed) return;
    setDraft(chatSeed.text);
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [chatSeed]);

  const onSend = () => {
    const text = draft.trim();
    if (!text) return;
    // 斜杠命令本地执行，不发给 agent；未匹配的照常作为 prompt 发送
    const parsed = parseSlashCommand(text, commands);
    if (parsed) {
      executeCommand(parsed.command, parsed.args);
      return;
    }
    pushChat({ kind: "user", text });
    send({ type: "prompt", text });
    setDraft("");
  };

  return (
    <>
      <div className="chat-stream" ref={streamRef}>
        {chat.length === 0 && (
          <div className="chat-empty">
            <span className="t-caption t-subtle">
              向 agent 描述你的建模意图（Cmd/Ctrl + Enter 发送），或点一条示例指令：
            </span>
            <div className="chat-sample-list">
              {SAMPLE_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  className="prompt-pill chat-sample-pill"
                  title="填入输入框并聚焦"
                  onClick={() => seedChat(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}
        {chat.map((item, i) => (
          <ChatRow key={i} item={item} />
        ))}
        <BatchApplyBar />
      </div>

      {agentStatus === "running" && (
        <div className="chat-status t-micro">RUNNING…</div>
      )}

      {agentStatus === "error" && (
        <div className="chat-error-banner" role="alert">
          <span className="sev-badge sev-error">E</span>
          <div className="chat-error-body">
            <div className="chat-error-title t-caption-strong">错误</div>
            <div className="chat-error-message t-caption">
              {agentStatusMessage ?? "未知错误"}
            </div>
          </div>
        </div>
      )}

      <div className="chat-composer">
        {suggestions.length > 0 && (
          <div className="command-suggestions" role="listbox" aria-label="斜杠命令">
            {suggestions.map((cmd, i) => (
              <button
                key={cmd.name}
                type="button"
                role="option"
                aria-selected={i === selectedIndex}
                className={`command-item${i === selectedIndex ? " command-item-active" : ""}`}
                onMouseEnter={() => setSelectedIndex(i)}
                onClick={() => executeCommand(cmd)}
              >
                <span className="t-mono command-name">/{cmd.name}</span>
                <span className="t-caption t-muted">{cmd.description}</span>
              </button>
            ))}
          </div>
        )}
        <div className="chat-model-bar">
          <label className="chat-model-label t-caption t-muted" htmlFor="chat-model-select">
            模型
          </label>
          <select
            id="chat-model-select"
            className="chat-model-select t-mono"
            value={selectedModel ? `${selectedModel.provider}/${selectedModel.modelId}` : ""}
            disabled={modelOptions.length === 0}
            title="指定 agent 使用的模型"
            onChange={(e) => onPickModel(e.target.value)}
          >
            <option value="" disabled>
              {modelOptions.length === 0 ? "无可用模型" : "选择模型"}
            </option>
            {modelGroups.map(([provider, items]) => (
              <optgroup key={provider} label={provider}>
                {items.map((m) => (
                  <option key={`${m.provider}/${m.modelId}`} value={`${m.provider}/${m.modelId}`}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <textarea
          ref={inputRef}
          className="chat-input"
          value={draft}
          placeholder="给 agent 的指令…（输入 / 查看命令）"
          onChange={(e) => {
            setDraft(e.target.value);
            setCmdClosed(false);
          }}
          onKeyDown={(e) => {
            if (suggestions.length > 0) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIndex((i) => Math.min(i + 1, suggestions.length - 1));
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIndex((i) => Math.max(i - 1, 0));
                return;
              }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                e.preventDefault();
                const picked = suggestions[selectedIndex];
                if (picked) executeCommand(picked);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setCmdClosed(true);
                return;
              }
            }
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              onSend();
            }
          }}
        />
        <div className="chat-hint t-caption">
          <span>⌘/Ctrl + Enter 发送</span>
          <span className="chat-actions">
            {agentStatus === "running" && (
              <button
                type="button"
                className="button-small chat-stop"
                title="中止当前 agent 运行（abort）"
                onClick={() => send({ type: "abort" })}
              >
                Stop
              </button>
            )}
            <button type="button" className="button-small" onClick={onSend}>
              发送
            </button>
          </span>
        </div>
      </div>
    </>
  );
}
