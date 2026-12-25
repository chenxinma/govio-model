/**
 * 秘密检测与脱敏（M3 · G4 定点移植，来源 govio-map `server/secret-guard.ts`）。
 *
 * **只移植与「素材/文档导入」注入面有关的部分**（D23：不整仓复制）：
 *   · 素材 CSV 的单元格可能带连接串或明文密码（归属表 `escalation`、术语 `definition`
 *     这类自由文本最常见）→ 导入即扫，命中则**脱敏后再落内存**，并报一条可定位诊断；
 *   · 日志出口统一过 `redactForLog`。
 * **刻意没移植**：会话 sidecar 审计（`<session>.secret-guard.jsonl`）。它写 `new Date()`
 * 时间戳，与 A1 的确定性纪律冲突；本仓的留痕一律由调用方显式给时间/指纹字段。
 *
 * 误伤权衡沿用参考实现：**宁可误拦不可漏拦**；拦截语义是「脱敏 + 报出」而非静默丢弃。
 */

export type SecretLeakCategory = "connection_string" | "password";

/** 一次命中：类别 + 原文位置 + 脱敏回显片段（**绝不含秘密明文**） */
export interface SecretLeakMatch {
  category: SecretLeakCategory;
  offset: number;
  length: number;
  snippet: string;
}

const REDACTED = "[REDACTED]";
const SNIPPET_MAX = 60;

/** 密码值形态：引号串优先，否则连续非空白/非句读字符（刻意宽，宁可多吞） */
const VALUE = String.raw`(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s<>，。；、,;{}()\[\]]+)`;
/** 密码键名：password / passwd / pwd，允许 `--`、引号键名与 = / : / ： 分隔 */
const PASSWORD_KEY = String.raw`(?:--)?["']?(?:password|passwd|pwd)["']?\s*[:=：]\s*`;
/** 中文明文密码形态：「密码是 xxx」「密码：xxx」 */
const PASSWORD_CN_KEY = String.raw`密码\s*(?:是|为|[:=：])\s*`;

const truncate = (text: string): string =>
  text.length > SNIPPET_MAX ? `${text.slice(0, SNIPPET_MAX - 1)}…` : text;

/**
 * 识别 content 中的秘密形态（纯函数，无时钟、无 IO）。
 * 覆盖：① `scheme://user:pass@host` 连接串；② `password=` / `--password ` / `"password":`
 * / 「密码是」四类明文赋值。返回按 offset 升序、互不重叠的命中列表。
 */
export function detectSecretLeaks(content: string): SecretLeakMatch[] {
  const found: SecretLeakMatch[] = [];
  const push = (category: SecretLeakCategory, m: RegExpMatchArray, snippet: string) => {
    found.push({ category, offset: m.index ?? 0, length: m[0].length, snippet: truncate(snippet) });
  };

  // 尾部整段都不吃标点（与参考实现的差别）：素材单元格里 URL 后面常直接跟着正文，
  // 只限定「末位不可是标点」会让贪婪的 `*` 把 `，其它文本` 一起吞掉 → 脱敏时误删正文。
  const connRe = new RegExp(
    String.raw`\b([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s:@'"` + "`" + String.raw`<>]+:)([^\s@'"` + "`" + String.raw`<>]+)(@[^\s'"` + "`" + String.raw`<>,.;:!?，。；、）)\]}>》」』]*)`,
    "g"
  );
  for (const m of content.matchAll(connRe))
    push("connection_string", m, `${m[1] ?? ""}${REDACTED}${m[3] ?? ""}`);

  const kvRe = new RegExp(`(${PASSWORD_KEY})(${VALUE})`, "gi");
  for (const m of content.matchAll(kvRe)) push("password", m, `${m[1] ?? ""}${REDACTED}`);

  const cliRe = new RegExp(`((?:--)(?:password|passwd|pwd)\\s+)(${VALUE})`, "gi");
  for (const m of content.matchAll(cliRe)) push("password", m, `${m[1] ?? ""}${REDACTED}`);

  const cnRe = new RegExp(`(${PASSWORD_CN_KEY})(${VALUE})`, "g");
  for (const m of content.matchAll(cnRe)) push("password", m, `${m[1] ?? ""}${REDACTED}`);

  // 归并：offset 升序、同起点长者优先，剔除重叠片段
  found.sort((a, b) => a.offset - b.offset || b.length - a.length);
  const merged: SecretLeakMatch[] = [];
  let end = -1;
  for (const m of found) {
    if (m.offset >= end) {
      merged.push(m);
      end = m.offset + m.length;
    }
  }
  return merged;
}

/** 命中片段替换为 `[REDACTED]`（纯函数）；无命中时原样返回 */
export function redactSecrets(content: string): string {
  const matches = detectSecretLeaks(content);
  if (matches.length === 0) return content;
  let out = content;
  for (const m of [...matches].sort((a, b) => b.offset - a.offset))
    out = out.slice(0, m.offset) + REDACTED + out.slice(m.offset + m.length);
  return out;
}

/** 日志脱敏出口：任意值序列化后过 `redactSecrets`（纯函数） */
export function redactForLog(value: unknown): string {
  if (typeof value === "string") return redactSecrets(value);
  try {
    return redactSecrets(JSON.stringify(value) ?? String(value));
  } catch {
    return "[unserializable]";
  }
}
