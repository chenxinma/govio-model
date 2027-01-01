/**
 * pi AgentSession 单例（照 govio-map server/agent.ts 收敛后的最小版）。
 *
 * 与 govio-map 的差异（govio-model 的裁决）：
 *   · 不装 pi-subagents / 全局扩展（noExtensions/noSkills/noContextFiles）——
 *     本应用的工具经 customTools 注入，治理约束经 appendSystemPrompt 从 config/APPEND_SYSTEM.md 注入，不靠全局资源。
 *   · tools 白名单只放 read + govio_* 工具（只读检查/提案/逆向）：**Agent 不能绕开 draft 模型直接写盘**
 *     （edit/write/bash 不在白名单里），模型修改只能走 proposal → 用户 Apply。
 *   · 会话懒创建（首次 prompt 才建）：模型未配置时画布/校验链不受影响，chat 栏降级提示。
 *   · 会话按工程隔离：目录 `<数据根>/.govio-model/sessions/<project-key>/`（数据根 = GOVIO_HOME ??
 *     启动 cwd，与 govio-map 的 `<cwd>/.govio/sessions/` 分目录，互不相干）；打开工程时从该目录
 *     最近会话文件回放历史到 chat（`loadProjectHistory`，不需要加载 pi 运行时/模型配置），
 *     首次 prompt 时用 `SessionManager.continueRecent` 续写同一会话。
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import type {
  AgentSession, ToolDefinition, DefaultResourceLoader, SessionManager,
} from "@earendil-works/pi-coding-agent";
import { DATA_ROOT, REPO_ROOT } from "./project.ts";
import type { Project } from "./project.ts";
import type { WSChatHistoryItem } from "../shared/ws-protocol.ts";

/**
 * 技能根目录（spec §10 的 `skills/`，M6）：整个 `skills/` 挂上去 ——
 * `govio-model` 本仓编写，`govio*` 由外部同步、`dbml-authoring` 也放这里（noSkills 仍开着，
 * 不引用户全局技能）。pi 只把 frontmatter 注入 system prompt，模型按 description 需要时才读 SKILL.md。
 */
const SKILLS_DIR = join(REPO_ROOT, "skills");

export const APPEND_SYSTEM_PROMPT_PATH = join(REPO_ROOT, "config", "APPEND_SYSTEM.md");

/** Studio 的治理约束与运行边界从 Markdown 注入；缺文件或空文件直接失败，不能静默丢失约束。 */
export function loadAppendSystemPrompt(path = APPEND_SYSTEM_PROMPT_PATH): string {
  try {
    const prompt = readFileSync(path, "utf8");
    if (prompt.trim() === "") throw new Error("文件为空");
    return prompt;
  } catch (e) {
    throw new Error(`Studio 系统提示词读取失败（${path}）：${e instanceof Error ? e.message : String(e)}`);
  }
}

let session: AgentSession | null = null;
let pending: Promise<AgentSession> | null = null;
/** 会话代际：resetSession 自增，使切换前发起但未完成的 create 不落成单例 */
let generation = 0;

/** 工程专属 session 目录：数据根内用数据根相对路径做 key，数据根外用绝对路径 hash */
export function projectSessionDir(project: Project): string {
  const rel = relative(DATA_ROOT, project.dir).split("\\").join("/");
  const inside = rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  const key = inside
    ? rel.replace(/[^a-zA-Z0-9._-]+/g, "__")
    : "abs-" + createHash("sha256").update(project.dir).digest("hex").slice(0, 12);
  return join(DATA_ROOT, ".govio-model", "sessions", key);
}

interface PiMessageLike {
  role?: string;
  content?: unknown;
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
}

/** assistant content 块：thinking / text / toolCall 三种（pi session jsonl 实际形状） */
interface PiContentBlock {
  type?: string;
  text?: unknown;
  thinking?: unknown;
  id?: unknown;
  name?: unknown;
  arguments?: unknown;
}

function blocksOf(content: unknown): PiContentBlock[] {
  return Array.isArray(content) ? (content.filter((b) => b && typeof b === "object") as PiContentBlock[]) : [];
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return blocksOf(content)
    .filter((b) => b.type === "text")
    .map((b) => String(b.text ?? ""))
    .filter(Boolean)
    .join("\n");
}

/** assistant 消息里的 thinking 块合并为一段（多块按出现顺序拼接） */
function thinkingOf(content: unknown): string {
  return blocksOf(content)
    .filter((b) => b.type === "thinking")
    .map((b) => String(b.thinking ?? "").trim())
    .filter(Boolean)
    .join("\n\n");
}

/** 去掉 ws-handler 注入的项目上下文前缀，回放出用户原文 */
function stripContextPrefix(text: string): string {
  return text.replace(/^\[govio-model · project [^\]]*\]\s*/, "");
}

/** 列出当前有效凭证的可用模型（模型选择器数据源） */
export async function listAvailableModels() {
  const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
  const runtime = await ModelRuntime.create();
  try {
    const models = await runtime.getAvailable();
    return models.map((m) => ({ provider: String(m.provider), modelId: m.id, name: m.name || m.id }));
  } finally {
    await runtime.dispose().catch(() => undefined);
  }
}

/** 给已创建会话切换模型（不存在/无凭证时报错，由 ws-handler 回给前端） */
export async function setSessionModel(provider: string, modelId: string): Promise<void> {
  if (!session) throw new Error("会话尚未创建（先发一条消息或重新设置模型）");
  const model = session.modelRuntime.getModel(provider, modelId);
  if (!model) throw new Error(`Model not found: ${provider}/${modelId}`);
  await session.setModel(model);
}

/** 当前会话使用的模型（未创建会话时 undefined） */
export function currentSessionModel(): { provider: string; modelId: string } | undefined {
  const m = session?.model;
  return m ? { provider: String(m.provider), modelId: m.id } : undefined;
}

/** 读取工程最近一次 agent 会话并投影为 chat 历史（文件不存在/损坏返回 []） */
export function loadProjectHistory(project: Project): WSChatHistoryItem[] {
  const dir = projectSessionDir(project);
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  } catch {
    return [];
  }
  if (files.length === 0) return [];
  const latest = files
    .map((f) => ({ f, mtime: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => (b.mtime - a.mtime) || (a.f < b.f ? -1 : a.f > b.f ? 1 : 0))[0];
  if (!latest) return [];

  let raw: string;
  try {
    raw = readFileSync(join(dir, latest.f), "utf8");
  } catch {
    return [];
  }

  // 先扫一遍 toolCall 块拿入参（toolResult 只带 toolCallId，不带 args）
  const argsByCallId = new Map<string, unknown>();
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    let entry: { type?: string; message?: PiMessageLike };
    try {
      entry = JSON.parse(line) as { type?: string; message?: PiMessageLike };
    } catch {
      continue;
    }
    if (entry.type !== "message" || entry.message?.role !== "assistant") continue;
    for (const b of blocksOf(entry.message.content)) {
      if (b.type === "toolCall" && typeof b.id === "string") argsByCallId.set(b.id, b.arguments);
    }
  }

  const out: WSChatHistoryItem[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    let entry: { type?: string; message?: PiMessageLike };
    try {
      entry = JSON.parse(line) as { type?: string; message?: PiMessageLike };
    } catch {
      continue;
    }
    if (entry.type !== "message" || !entry.message) continue;
    const m = entry.message;
    if (m.role === "user") {
      const text = stripContextPrefix(textOf(m.content)).trim();
      if (text !== "") out.push({ kind: "user", text });
    } else if (m.role === "assistant") {
      // thinking 先于正文（与运行态顺序一致）；回放后客户端默认折叠，可展开
      const thinking = thinkingOf(m.content);
      if (thinking !== "") out.push({ kind: "thinking", text: thinking });
      const text = textOf(m.content).trim();
      if (text !== "") out.push({ kind: "assistant", text });
    } else if (m.role === "toolResult" && typeof m.toolName === "string") {
      const args = typeof m.toolCallId === "string" ? argsByCallId.get(m.toolCallId) : undefined;
      out.push({
        kind: "tool",
        name: m.toolName,
        ...(m.isError ? { status: "failure" as const } : { status: "success" as const }),
        ...(args !== undefined ? { args } : {}),
      });
    }
  }
  return out;
}

/** 清空工程会话上下文：把顶层 *.jsonl 移到 archive/（不再被 loadProjectHistory 选中，留痕不删） */
export function archiveProjectHistory(project: Project): void {
  const dir = projectSessionDir(project);
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  } catch {
    return;
  }
  if (files.length === 0) return;
  const archive = join(dir, "archive");
  mkdirSync(archive, { recursive: true });
  for (const f of files) {
    try {
      renameSync(join(dir, f), join(archive, f));
    } catch {
      // 单个文件归档失败不阻断其余清理
    }
  }
}

async function create(tools: ToolDefinition[], project: Project, gen: number, modelSpec?: { provider: string; modelId: string }): Promise<AgentSession> {
  // 动态 import：pi 运行时只在首次 prompt 时加载（dev/serve 启动不等模型配置）。
  // cwd = 数据根：read 工具按 cwd 解析相对路径，必须与工程/会话的落盘处一致；
  // 数据根在 project.ts 加载时定格（= 启动 server 的 cwd 或 GOVIO_HOME），不是 vite 的 web/。
  // 边界：工程在数据根**之外**时（npx 用 --project 指包内样例、或 GOVIO_HOME 指别处），
  // pi 的 read 工具仍按 cwd（数据根）解相对路径 —— 读不到工程文件，要读需用绝对路径；
  // govio 三工具走 resolveInProject（按工程目录），不受这条限制。
  const {
    createAgentSession, DefaultResourceLoader, SessionManager, getAgentDir,
  } = await import("@earendil-works/pi-coding-agent");
  const cwd = DATA_ROOT;
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir: getAgentDir(),
    noExtensions: true,
    noSkills: true,
    additionalSkillPaths: [SKILLS_DIR],
    noContextFiles: true,
    appendSystemPrompt: [loadAppendSystemPrompt()],
  });
  await resourceLoader.reload();
  // 续写该工程最近一次会话（没有则新建）；session 文件按工程目录隔离
  const sessionManager = SessionManager.continueRecent(cwd, projectSessionDir(project));
  const { session: s } = await createAgentSession({
    cwd,
    resourceLoader,
    sessionManager,
    customTools: tools,
    // 白名单：read（看工程文件）+ govio 工具（只读检查/提案/逆向）；写盘类工具一律不给
    tools: ["read", "govio_check", "govio_upsert_table", "govio_set_metadata", "govio_remove_table", "govio_reverse_source"],
  });
  if (gen === generation) session = s;
  if (modelSpec) {
    const model = s.modelRuntime.getModel(modelSpec.provider, modelSpec.modelId);
    if (model) {
      try {
        await s.setModel(model);
      } catch {
        // 记忆的模型不可用（凭证变更）→ 保留会话默认模型，不阻塞建模
      }
    }
  }
  return s;
}

export async function getOrCreateSession(
  tools: ToolDefinition[],
  project: Project,
  modelSpec?: { provider: string; modelId: string }
): Promise<AgentSession> {
  if (session) return session;
  if (pending) return pending;
  const gen = generation;
  const created = create(tools, project, gen, modelSpec);
  const tracked = created.catch((e) => {
    // 创建失败允许下次重试（模型配置补上后）；代际变了不覆盖新 pending
    if (gen === generation && pending === tracked) pending = null;
    throw e;
  });
  pending = tracked;
  return tracked;
}

export function getSession(): AgentSession | null {
  return session;
}

/**
 * 丢弃会话单例（切换/新建工程时调用）：下次 prompt 按当前工程上下文重建（续写该工程最近会话）。
 * 旧会话对象由 ws-handler 取消订阅后交给 GC；不阻塞切换。
 */
export function resetSession(): void {
  generation++;
  session = null;
  pending = null;
}
