/**
 * `ready` 合并（纯函数，无 store / 无 zustand 依赖，便于单测）。
 *
 * 约束来源：ws 断线重连（`ws.ts` 退避重连）后服务端会**再发一次 `ready`**，其 `files`
 * 是磁盘真源。若 `ingestReady` 直接据此重建 buffer，用户未 Save 的 draft 会被静默丢弃
 * —— 编辑中的行连同光标一起消失，且没有任何提示。所以同一工程的 `ready` 只做
 * 「磁盘 + 脏 buffer」合并，不重建。
 *
 * 工程身份：优先比 `projectDir`（数据根相对目录，稳定），旧服务端没有该字段时
 * 回退比 `project`（manifest name）。只比 name 会在两个方向出错：同名工程串 draft、
 * 改名后重连被判成换工程而丢 draft。
 *
 * 判定口径：
 *   · `text !== savedText` 即脏（见 store.ts 的 draft 纪律），脏 buffer 的 `text` 保留，
 *     `savedText` 换成**磁盘新文本** —— 磁盘若在此期间被改过，脏标记按新磁盘算，
 *     Save 仍会重写；不拿 buffer 与磁盘做「谁更新」的猜想来决定取舍。
 *   · 非脏（buffer 与旧 savedText 一致）一律用磁盘文本，不用 buffer。
 *   · 磁盘上已没有、但 buffer 里脏的文件（`createFile` 新建未 Save）同样保留：它的
 *     savedText 只可能来自本端（磁盘无对应文本），丢了就是不可恢复的草稿。
 *   · `model.yaml` 同理：同工程且脏时保 text、savedText 换磁盘；否则用磁盘。
 *   · 不同工程 = 切工程：磁盘全量为准，旧工程 dirty 不得带进新工程。
 *   · `proposals` / `handledProposals` 只在同一工程保留：切工程后服务端会话已换，
 *     旧提案的 `baseText` 属于旧工程文件，留着会让 Apply 打到错误的 buffer 上。
 *
 * 确定性：只做等值比较与拷贝，不读时间/随机数，同输入必同输出。
 */
import type { FileBuffer, ManifestBuffer, ProposalOutcome } from "./types.ts";
import type { WSProposal, WSServerMessage } from "../../shared/ws-protocol.ts";
import { projectFileKey, sameDbmlPath } from "./path.ts";

/** 合并前的 per-project 状态（`ingestReady` 从 store 里取的片段） */
export interface ReadyMergePrev {
  /** 当前工程名（空串 = 尚未进入任何工程） */
  project: string;
  /** 当前工程目录（数据根相对，空串 = 未知 / 旧服务端） */
  projectDir: string;
  /** 上次 ready 的入口身份；用于把旧绝对路径草稿迁到工程相对键。 */
  entry?: string;
  activePath?: string | null;
  files: Record<string, FileBuffer>;
  manifest: ManifestBuffer | null;
  proposals: WSProposal[];
  handledProposals: Record<string, ProposalOutcome>;
  /** 已确认删除的文件；旧调用可缺省 */
  deletedPaths?: string[];
}

/** 合并结果：`ingestReady` 直接写进 store 的四项 */
export interface ReadyMerge {
  files: Record<string, FileBuffer>;
  manifest: ManifestBuffer | null;
  proposals: WSProposal[];
  handledProposals: Record<string, ProposalOutcome>;
  deletedPaths: string[];
  /** 同工程旧路径别名内容冲突时给出明确提示；优先保留激活草稿。 */
  pathConflicts?: string[];
}

/** ready 消息（`files` 为磁盘真源） */
type ReadyMessage = Extract<WSServerMessage, { type: "ready" }>;

/** 同一工程判定：projectDir 优先（稳定），缺失时回退 project（旧服务端 / 空串） */
export function isSameProject(prev: ReadyMergePrev, msg: ReadyMessage): boolean {
  if (prev.projectDir !== "" && msg.projectDir !== undefined && msg.projectDir !== "")
    return prev.projectDir === msg.projectDir;
  return prev.project !== "" && prev.project === msg.project;
}

/**
 * 合并 `ready` 与当前 buffer。
 * 同工程：磁盘全量 + 脏 buffer 覆盖（保 draft）；不同工程：只取磁盘。
 */
export function mergeReadyFiles(prev: ReadyMergePrev, msg: ReadyMessage): ReadyMerge {
  const sameProject = isSameProject(prev, msg);
  const pathContext = sameProject
    ? { entry: prev.entry ?? msg.entry, entryKey: msg.entry, projectDir: msg.projectDir ?? prev.projectDir }
    : { entry: msg.entry, entryKey: msg.entry, projectDir: msg.projectDir };
  const normalizeKey = (path: string): string => projectFileKey(path, pathContext);
  const deletedPaths = msg.deletedPaths !== undefined
    ? msg.deletedPaths.map(normalizeKey)
    : (sameProject ? (prev.deletedPaths ?? []).map(normalizeKey) : []);
  const isDeleted = (path: string): boolean => deletedPaths.some((deleted) => sameDbmlPath(deleted, path));
  const previousFiles: Record<string, FileBuffer> = {};
  const origins = new Map<string, string>();
  const pathConflicts: string[] = [];

  if (sameProject) {
    for (const [path, buf] of Object.entries(prev.files)) {
      const key = normalizeKey(path);
      const existing = previousFiles[key];
      if (existing !== undefined) {
        if (existing.text !== buf.text || existing.savedText !== buf.savedText) {
          pathConflicts.push(`${origins.get(key) ?? key} / ${path}`);
        }
        const active = prev.activePath !== undefined && prev.activePath !== null && sameDbmlPath(prev.activePath, path);
        const existingPath = origins.get(key) ?? key;
        const existingActive = prev.activePath !== undefined && prev.activePath !== null && sameDbmlPath(prev.activePath, existingPath);
        if (!active && (existingActive || existing.text !== existing.savedText || buf.text === buf.savedText)) continue;
      }
      previousFiles[key] = { text: buf.text, savedText: buf.savedText };
      origins.set(key, path);
    }
  }

  const files: Record<string, FileBuffer> = {};
  for (const f of msg.files) {
    const key = normalizeKey(f.path);
    if (sameProject && isDeleted(key)) continue;
    const buf = sameProject ? previousFiles[key] : undefined;
    if (buf !== undefined && buf.text !== buf.savedText) {
      files[key] = { text: buf.text, savedText: f.text };
    } else {
      files[key] = { text: f.text, savedText: f.text };
    }
  }

  if (sameProject) {
    for (const [path, buf] of Object.entries(previousFiles)) {
      if (files[path] !== undefined || isDeleted(path) || buf.text === buf.savedText) continue;
      files[path] = { text: buf.text, savedText: buf.savedText };
    }
  }

  let manifest: ManifestBuffer | null = msg.manifest
    ? { path: normalizeKey(msg.manifest.path), text: msg.manifest.text, savedText: msg.manifest.text }
    : null;
  if (
    sameProject && manifest !== null && prev.manifest !== null &&
    normalizeKey(prev.manifest.path) === manifest.path && prev.manifest.text !== prev.manifest.savedText
  ) {
    manifest = { path: manifest.path, text: prev.manifest.text, savedText: manifest.text };
  }

  const proposals = sameProject
    ? prev.proposals.map((proposal) => ({ ...proposal, path: normalizeKey(proposal.path) }))
    : [];
  return sameProject
    ? { files, manifest, proposals, handledProposals: prev.handledProposals, deletedPaths, pathConflicts }
    : { files, manifest, proposals, handledProposals: {}, deletedPaths, pathConflicts };
}
