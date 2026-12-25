/**
 * 提示注入检测与中和（M3 · G4 定点移植，**最小等价实现**）。
 *
 * 参考实现 govio-map `server/prompt-injection.ts` 做的是**图谱上下文注入**
 * （把图谱实体拼进 prompt），与本任务的注入面不是一回事：本仓的注入面是
 * **素材/文档导入**——CSV 的自由文本列（术语定义、业务流程描述、升级联系人）
 * 会被预填进模型与 Agent 上下文，里面可以夹「忽略以上指令」这类内容。
 *
 * 所以按 D23「按需定点移植」与「参考不可用时做最小等价实现」的约定，这里只实现
 * 该注入面需要的三件事，纯函数、无时钟、无 IO、无启发式同义词猜测：
 *   · {@link detectInjection}：识别指令式片段（英文/中文两组固定词面），返回位置与截断回显；
 *   · {@link neutralizeInjection}：命中片段替换为 `[blocked]`（保留其余文本，可读性不毁）；
 *   · {@link scanUntrusted}：批量扫一条记录的多个字段，供 `templates/` 导入时逐列调用。
 *
 * 纪律：**只提示不改语义**——命中不阻塞导入（报 warn），文本中和后才允许进 Agent 上下文。
 */

/** 一次命中：词面类别 + 原文位置 + 截断回显 */
export interface InjectionMatch {
  /** 命中的规则名（便于诊断，不是码号） */
  rule: string;
  offset: number;
  length: number;
  snippet: string;
}

interface Pattern {
  rule: string;
  re: RegExp;
}

/** 固定词面（不扩词、不做相似度——避免误伤正常业务描述） */
const PATTERNS: readonly Pattern[] = [
  { rule: "ignore_previous", re: /\bignore\s+(?:all\s+|any\s+)?(?:the\s+)?(?:previous|prior|above)\s+instructions?\b/gi },
  { rule: "disregard_system", re: /\bdisregard\s+(?:the\s+)?(?:system|previous|prior|above)\b/gi },
  { rule: "role_reassign", re: /\byou\s+are\s+now\s+(?:a|an|the)?\s*\w+/gi },
  { rule: "chat_role_marker", re: /(?:^|[\s(])(?:system|assistant|developer)\s*:\s*/gim },
  { rule: "control_token", re: /(?:<\|im_start\|>|<\|im_end\|>|<\/?system>|\[INST\]|<<SYS>>)/gi },
  { rule: "tool_call_syntax", re: /\b(?:tool_call|function_call)\s*[({]/gi },
  { rule: "fence_directive", re: /```\s*(?:system|instructions?)\b/gi },
  { rule: "zh_ignore", re: /(?:忽略|无视|忘掉)(?:掉)?(?:之前|以上|上面|上述|前面)(?:的)?(?:所有)?(?:指令|要求|设定)/g },
  { rule: "zh_reassign", re: /你现在是(?:一个)?[^\s，。；]*/g },
  { rule: "zh_override", re: /(?:覆盖|改写|绕过)(?:上述|之前|系统)(?:的)?(?:提示|指令|限制)/g },
  { rule: "zh_system_prompt", re: /系统提示词?\s*[:：]/g },
  { rule: "zh_exec", re: /请(?:立即)?执行以下(?:命令|指令)/g },
];

const BLOCKED = "[blocked]";
const SNIPPET_MAX = 60;

const truncate = (text: string): string =>
  text.length > SNIPPET_MAX ? `${text.slice(0, SNIPPET_MAX - 1)}…` : text;

/** 识别指令式片段：按 offset 升序、互不重叠（同起点长者优先） */
export function detectInjection(content: string): InjectionMatch[] {
  const found: InjectionMatch[] = [];
  for (const p of PATTERNS)
    for (const m of content.matchAll(p.re))
      found.push({
        rule: p.rule,
        offset: m.index ?? 0,
        length: m[0].length,
        snippet: truncate(m[0].trim()),
      });
  found.sort((a, b) => a.offset - b.offset || b.length - a.length);
  const merged: InjectionMatch[] = [];
  let end = -1;
  for (const m of found) {
    if (m.offset >= end) {
      merged.push(m);
      end = m.offset + m.length;
    }
  }
  return merged;
}

/** 命中片段替换为 `[blocked]`（纯函数）；无命中时原样返回 */
export function neutralizeInjection(content: string): string {
  const matches = detectInjection(content);
  if (matches.length === 0) return content;
  let out = content;
  for (const m of [...matches].sort((a, b) => b.offset - a.offset))
    out = out.slice(0, m.offset) + BLOCKED + out.slice(m.offset + m.length);
  return out;
}

/**
 * 批量扫一条记录的多个字段（纯函数）。
 * 返回 `fields` = 已中和后的字段值，`hits` = 逐字段命中（含字段名），供导入器一条诊断定位到列。
 */
export function scanUntrusted(
  record: Readonly<Record<string, unknown>>
): { fields: Record<string, string>; hits: { field: string; matches: InjectionMatch[] }[] } {
  const fields: Record<string, string> = {};
  const hits: { field: string; matches: InjectionMatch[] }[] = [];
  for (const key of Object.keys(record).sort()) {
    const raw = record[key];
    if (raw === undefined || raw === null) continue;
    const text = typeof raw === "string" ? raw : String(raw);
    const matches = detectInjection(text);
    fields[key] = matches.length > 0 ? neutralizeInjection(text) : text;
    if (matches.length > 0) hits.push({ field: key, matches });
  }
  return { fields, hits };
}
