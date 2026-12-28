/**
 * 提案应用的纯逻辑：过期判定（版本链）+ 单条重放 + 批量应用。
 * store（zustand action）只做接线，判断全在这里 —— 与 store-merge.ts 同一套路，
 * tests/web/ 的 node:test 可以直接 import 断言，不需要 React/浏览器。
 *
 * 为什么不是「baseText 全文等值」：agent 一轮里对多张表的提案共享同一个旧基底，
 * 用户 Apply 第一条后 buffer 就变了，第二条必然被判过期。真正要防的是**外部改动**
 * （用户手改、换工程后重载）被整篇覆盖，而不是我们自己刚 Apply 出来的变化。
 * 因此判定改成「基底是否在本会话自己 Apply 出来的文本链上」：
 *   · fresh —— 基底就是当前文本；
 *   · chain —— 基底在链上，且当前文本正是链尾（起点之后的差异全部来自我们自己的 op）→ 可重放；
 *   · stale —— 其余一律拒绝。
 */
import { applyDslOp } from "../../src/dsl/render.ts";
import type { WSProposal } from "../../shared/ws-protocol.ts";

/** 行尾归一（CRLF/CR → LF）：按「逻辑行」比较，不因行尾判不同 */
export function normalizeEol(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/**
 * 某个文件的应用链：`[起点文本, 第 1 次 Apply 后的文本, 第 2 次…, …]`。
 * 只有「我们自己 Apply 出来的」文本才进链；外部改动会让当前文本不再是链尾，链随即失效。
 */
export type ApplyChain = readonly string[];

/** 链长上限：超长会话里避免无界增长；丢最旧的只会让很早的提案退回 stale（安全方向） */
const CHAIN_LIMIT = 64;

export const STALE_MESSAGE = "提案已过期（目标文件在提案后已变化），请让 Agent 重新提案";
export const NO_CHANGE_MESSAGE =
  "提案缺少结构化变更（旧服务端），而目标文件在提案后已变化，拒绝整篇覆盖；请让 Agent 重新提案";

export type StaleVerdict = "fresh" | "chain" | "stale";

/**
 * 入参提案：baseText 显式允许 undefined（旧服务端缺省 / 调用方想跳过过期判定时传 undefined）。
 * 单靠 `WSProposal["baseText"]?: string` 在 exactOptionalPropertyTypes 下写不进 undefined。
 */
export type ProposalInput = Omit<WSProposal, "baseText"> & { baseText?: string | undefined };

/** 过期判定（见文件头注释）。baseText 缺省 = 旧服务端，维持原行为不拦。 */
export function staleVerdict(baseText: string | undefined, current: string, chain: ApplyChain): StaleVerdict {
  if (baseText === undefined) return "fresh";
  const base = normalizeEol(baseText);
  const cur = normalizeEol(current);
  if (base === cur) return "fresh";
  if (chain.length === 0) return "stale";
  // 当前文本不是链尾 = 中间有外部改动，链的前提已破，只能走严格等值
  if (normalizeEol(chain[chain.length - 1]!) !== cur) return "stale";
  return chain.some((t) => normalizeEol(t) === base) ? "chain" : "stale";
}

export type ApplyOneResult =
  | { ok: true; text: string; chain: string[] }
  | { ok: false; reason: "stale" | "no-change" | "op-failed"; message: string };

/**
 * 在当前文本上应用一条提案，返回新文本与新链。
 * 有 `change` 就在**当前文本**上重放结构化变更（多个提案不会互相覆盖）；无 `change`
 * 的旧提案只能整篇写 newText，因此一旦基底已变就拒绝（否则会抹掉中间那几次 Apply）。
 */
export function applyOneProposal(p: ProposalInput, current: string, chain: ApplyChain): ApplyOneResult {
  const verdict = staleVerdict(p.baseText, current, chain);
  if (verdict === "stale") return { ok: false, reason: "stale", message: STALE_MESSAGE };

  let next = p.newText;
  if (p.change) {
    const r = applyDslOp(current, p.change);
    if (!r.ok) return { ok: false, reason: "op-failed", message: r.error };
    next = r.text;
  } else if (verdict === "chain") {
    return { ok: false, reason: "no-change", message: NO_CHANGE_MESSAGE };
  }

  // 续链还是重开：当前文本是链尾 → 接着长；否则（外部改过 / 换过基底）从当前文本重开
  const continues = chain.length > 0 && normalizeEol(chain[chain.length - 1]!) === normalizeEol(current);
  const out = continues ? [...chain] : [current];
  if (normalizeEol(out[out.length - 1]!) !== normalizeEol(next)) out.push(next);
  // 超长只丢最旧的一环（安全方向：更早的提案退回 stale）
  return { ok: true, text: next, chain: out.length > CHAIN_LIMIT ? out.slice(-CHAIN_LIMIT) : out };
}

export type BatchItemStatus = "applied" | "stale" | "failed";

export interface BatchApplyItem {
  id: string;
  status: BatchItemStatus;
  /** 未应用时的原因（stale/failed 才有） */
  message?: string;
}

export interface BatchApplyOutcome {
  /** 应用后的文件文本（只含被动过的 path） */
  texts: Record<string, string>;
  /** 应用后的链（只含被动过的 path） */
  chains: Record<string, string[]>;
  items: BatchApplyItem[];
}

/**
 * 批量应用：按传入顺序（调用方给到达序）逐条在同一份运行文本上重放。
 * 中途某条过期/失败只标记它自己，不阻断其余（多处修改一次性更新的意义就在于此）。
 *
 * 「同一表在一轮内仅做一次修改」不在这里去重：那由服务端工具层保证（一轮内第二次改同一张表
 * 直接拒绝生成提案），跨轮对同一张表的两次修改是合法的，链式重放能正确串行应用。
 */
export function applyProposalBatch(
  proposals: readonly WSProposal[],
  texts: Readonly<Record<string, string>>,
  chains: Readonly<Record<string, ApplyChain>>
): BatchApplyOutcome {
  const outTexts: Record<string, string> = {};
  const outChains: Record<string, string[]> = {};
  const items: BatchApplyItem[] = [];

  for (const p of proposals) {
    const current = outTexts[p.path] ?? texts[p.path];
    if (current === undefined) {
      items.push({ id: p.id, status: "failed", message: `目标文件不在当前工程闭包内：${p.path}` });
      continue;
    }
    const chain = outChains[p.path] ?? chains[p.path] ?? [];
    const r = applyOneProposal(p, current, chain);
    if (!r.ok) {
      items.push({ id: p.id, status: r.reason === "stale" ? "stale" : "failed", message: r.message });
      continue;
    }
    outTexts[p.path] = r.text;
    outChains[p.path] = r.chain;
    items.push({ id: p.id, status: "applied" });
  }
  return { texts: outTexts, chains: outChains, items };
}
