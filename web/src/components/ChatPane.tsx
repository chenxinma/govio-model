/**
 * 右栏 chat：消息流 + proposal 卡片（Apply/Discard）+ 输入框。
 * user = sans 卡片；assistant = serif 流式正文；tool_start = mono 小行。
 * Apply 把提案文本写入 draft buffer（baseHash 比对，过期二次确认）→ 触发 check；
 * 永不直接写盘。
 */
import { useEffect, useRef, useState } from "react";
import { severityClass, severityLetter } from "../severity.ts";
import { useStore, type ChatItem } from "../store.ts";
import { send } from "../ws.ts";
import type { WSProposal } from "../../../shared/ws-protocol.ts";

function ProposalCard({ proposal }: { proposal: WSProposal }) {
  const applyProposal = useStore((s) => s.applyProposal);
  const discardProposal = useStore((s) => s.discardProposal);
  const outcome = useStore((s) => s.handledProposals[proposal.id]);
  const [stalePending, setStalePending] = useState(false);

  const onApply = async () => {
    const r = await applyProposal(proposal);
    setStalePending(r === "stale");
  };

  const onApplyConfirm = async () => {
    await applyProposal(proposal, true);
    setStalePending(false);
  };

  return (
    <div className="proposal-card">
      <div className="proposal-head t-caption t-mono">
        <span>{proposal.tool}</span>
        <span className="proposal-path" title={proposal.path}>
          {proposal.path}
        </span>
      </div>
      <pre className="proposal-block">{proposal.block}</pre>
      {proposal.findings.length > 0 && (
        <div className="proposal-chips">
          {proposal.findings.map((f, i) => (
            <span key={`${f.code}:${i}`} className="proposal-chip">
              <span className={`sev-badge ${severityClass(f.severity)}`}>
                {severityLetter(f.severity)}
              </span>
              {f.code}
            </span>
          ))}
        </div>
      )}
      <div className="proposal-summary">{proposal.summary}</div>

      {outcome === undefined ? (
        stalePending ? (
          <div className="proposal-stale">
            <span>基于旧版本：文件在你编辑后提案才到达，直接覆盖可能冲掉你的改动。</span>
            <span className="proposal-actions">
              <button type="button" className="button-small" onClick={onApplyConfirm}>
                仍要应用
              </button>
              <button type="button" className="button-small" onClick={() => setStalePending(false)}>
                取消
              </button>
            </span>
          </div>
        ) : (
          <div className="proposal-actions">
            <button type="button" className="button-small" onClick={() => void onApply()}>
              Apply
            </button>
            <button type="button" className="button-small" onClick={() => discardProposal(proposal.id)}>
              Discard
            </button>
          </div>
        )
      ) : (
        <span className="proposal-handled t-caption">
          {outcome === "applied" ? "已应用到 draft（未写盘）" : "已丢弃"}
        </span>
      )}
    </div>
  );
}

function ChatRow({ item }: { item: ChatItem }) {
  if (item.kind === "user") return <div className="chat-user">{item.text}</div>;
  if (item.kind === "assistant") return <div className="chat-assistant">{item.text}</div>;
  if (item.kind === "tool") return <div className="chat-tool t-mono t-caption">→ {item.name}</div>;
  return <ProposalCard proposal={item.proposal} />;
}

export function ChatPane() {
  const chat = useStore((s) => s.chat);
  const agentStatus = useStore((s) => s.agentStatus);
  const agentStatusMessage = useStore((s) => s.agentStatusMessage);
  const pushChat = useStore((s) => s.pushChat);

  const [draft, setDraft] = useState("");
  const streamRef = useRef<HTMLDivElement>(null);

  // 流式输出时保持贴底
  useEffect(() => {
    const el = streamRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat]);

  const onSend = () => {
    const text = draft.trim();
    if (!text) return;
    pushChat({ kind: "user", text });
    send({ type: "prompt", text });
    setDraft("");
  };

  return (
    <>
      <div className="chat-stream" ref={streamRef}>
        {chat.length === 0 && (
          <span className="t-caption t-subtle">向 agent 描述你的建模意图（Cmd/Ctrl + Enter 发送）。</span>
        )}
        {chat.map((item, i) => (
          <ChatRow key={i} item={item} />
        ))}
      </div>

      {agentStatus !== "idle" && (
        <div className="chat-status t-micro">
          {agentStatus === "running" ? "RUNNING…" : `ERROR${agentStatusMessage ? ` · ${agentStatusMessage}` : ""}`}
        </div>
      )}

      <div className="chat-composer">
        <textarea
          className="chat-input"
          value={draft}
          placeholder="给 agent 的指令…"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              onSend();
            }
          }}
        />
        <div className="chat-hint t-caption">
          <span>⌘/Ctrl + Enter 发送</span>
          <button type="button" className="button-small" onClick={onSend}>
            发送
          </button>
        </div>
      </div>
    </>
  );
}