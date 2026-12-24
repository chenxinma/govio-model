/**
 * pi AgentSession 单例（照 govio-map server/agent.ts 收敛后的最小版）。
 *
 * 与 govio-map 的差异（govio-model 的裁决）：
 *   · 不装 pi-subagents / 全局扩展（noExtensions/noSkills/noContextFiles）——
 *     本应用的工具经 customTools 注入，治理约束经 appendSystemPrompt 注入，不靠全局资源。
 *   · tools 白名单只放 read + 三个 govio 工具：**Agent 不能绕开 draft 模型直接写盘**
 *     （edit/write/bash 不在白名单里），模型修改只能走 proposal → 用户 Apply。
 *   · 会话懒创建（首次 prompt 才建）：模型未配置时画布/校验链不受影响，chat 栏降级提示。
 */
import { join } from "node:path";
import type {
  AgentSession, ToolDefinition, DefaultResourceLoader, SessionManager,
} from "@earendil-works/pi-coding-agent";
import { REPO_ROOT } from "./project.ts";

/** 治理约束注入（appendSystemPrompt）：draft 模型 + 三态纪律 + 工具用法 */
const GOVIO_APPEND_SYSTEM_PROMPT = [
  "你是 govio-model 数据建模治理工作台里的建模 Agent。",
  "工程真源是 DBML + model.yaml；你的修改**只能**经 govio_upsert_table / govio_set_metadata / govio_remove_table 产出提案，由用户确认后进入 draft——绝不直接用 edit/write/bash 改模型文件。",
  "三态纪律：证据不足就省略该 metadata 键（规则会降 unknown 进人工清单），绝不编造取值；工具返回的 error/warn findings 是你修正参数的依据。",
  "metadata 键的权威是 §4 注册表：未知键会被拒绝，不要自造键名。",
].join("\n");

let session: AgentSession | null = null;
let pending: Promise<AgentSession> | null = null;

async function create(tools: ToolDefinition[]): Promise<AgentSession> {
  // 动态 import：pi 运行时只在首次 prompt 时加载（dev/serve 启动不等模型配置）。
  // cwd 固定仓库根：dev 形态下 vite 的 cwd 是 web/，不能用 process.cwd()。
  const {
    createAgentSession, DefaultResourceLoader, SessionManager, getAgentDir,
  } = await import("@earendil-works/pi-coding-agent");
  const cwd = REPO_ROOT;
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir: getAgentDir(),
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    appendSystemPrompt: [GOVIO_APPEND_SYSTEM_PROMPT],
  });
  await resourceLoader.reload();
  const sessionManager = SessionManager.create(cwd, join(cwd, ".govio-model", "sessions"));
  const { session: s } = await createAgentSession({
    cwd,
    resourceLoader,
    sessionManager,
    customTools: tools,
    // 白名单：read（看工程文件）+ 三个 govio 工具；写盘类工具一律不给
    tools: ["read", "govio_upsert_table", "govio_set_metadata", "govio_remove_table"],
  });
  session = s;
  return s;
}

export async function getOrCreateSession(tools: ToolDefinition[]): Promise<AgentSession> {
  if (session) return session;
  pending ??= create(tools).catch((e) => {
    pending = null; // 创建失败允许下次重试（模型配置补上后）
    throw e;
  });
  return pending;
}

export function getSession(): AgentSession | null {
  return session;
}