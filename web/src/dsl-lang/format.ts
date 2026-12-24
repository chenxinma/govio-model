/**
 * DBML 保守格式化：只动缩进、空白与空行，不重排/不增删 token，不动注释与 Note 内容。
 *
 * 为什么不用 @dbml/core 的 DbmlExporter：parse→export 往返会丢注释、改键序，
 * 且样例工程里有手写结构注释；格式化必须是「可逆的排版」而不是重新渲染。
 *
 * 规则：
 *   · CRLF → LF；行尾空白删除；连续空行压成 1 行；首尾空行删除。
 *   · `{ }` 块（Table / Enum / TableGroup / Project）内部 2 空格缩进，`}` 回到块首列。
 *   · 跨行 `[...]` 属性块内追加一级缩进。
 *   · `''' ... '''` 多行 Note 与 `/* ... *\/` 块注释内部原样保留（不改内容）。
 *   · 普通行把引号/注释外的连续空白压成单个空格。
 */
interface ScanResult {
  text: string;
  braceDelta: number;
  attrDelta: number;
  entersTriple: boolean;
  entersBlockComment: boolean;
}

function scanLine(line: string): ScanResult {
  let i = 0;
  let prevSpace = false;
  let result = "";
  let braceDelta = 0;
  let attrDelta = 0;
  let inTriple = false;
  let inBlockComment = false;

  while (i < line.length) {
    if (inBlockComment) {
      const end = line.indexOf("*/", i);
      if (end < 0) {
        result += line.slice(i);
        break;
      }
      inBlockComment = false;
      result += line.slice(i, end + 2);
      i = end + 2;
      continue;
    }
    if (inTriple) {
      const end = line.indexOf("'''", i);
      if (end < 0) {
        result += line.slice(i);
        break;
      }
      inTriple = false;
      result += line.slice(i, end + 3);
      i = end + 3;
      continue;
    }
    const ch = line[i]!;
    if (ch === "'" && line.startsWith("'''", i)) {
      inTriple = true;
      result += "'''";
      i += 3;
      continue;
    }
    if (ch === "/" && line[i + 1] === "/") {
      const comment = line.slice(i).replace(/\s+$/, "");
      result = result.replace(/\s+$/, "");
      if (result !== "") result += " ";
      result += comment;
      break;
    }
    if (ch === "/" && line[i + 1] === "*") {
      inBlockComment = true;
      result += "/*";
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\") j += 2;
        else if (line[j] === quote) { j++; break; }
        else j++;
      }
      result += line.slice(i, j);
      i = j;
      prevSpace = false;
      continue;
    }
    if (ch === "{") {
      // `Table x{` → `Table x {`
      if (result !== "" && !result.endsWith(" ")) result += " ";
      result += ch;
      braceDelta++;
      i++;
      prevSpace = false;
      continue;
    }
    if (ch === "[" || ch === "(") {
      result += ch;
      if (ch === "[") attrDelta++;
      i++;
      prevSpace = false;
      continue;
    }
    if (ch === "}" || ch === "]") {
      result += ch;
      if (ch === "}") braceDelta--;
      if (ch === "]") attrDelta--;
      i++;
      prevSpace = false;
      continue;
    }
    if (ch === ")") {
      result += ch;
      i++;
      prevSpace = false;
      continue;
    }
    if (ch === " " || ch === "\t") {
      if (!prevSpace && result !== "") {
        result += " ";
        prevSpace = true;
      }
      i++;
      continue;
    }
    result += ch;
    prevSpace = false;
    i++;
  }

  return { text: result, braceDelta, attrDelta, entersTriple: inTriple, entersBlockComment: inBlockComment };
}

export function formatDbml(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let braceDepth = 0;
  let attrDepth = 0;
  let inTriple = false;
  let inBlockComment = false;
  let pendingBlank = false;
  let seenContent = false;

  for (const raw of lines) {
    // 多行 Note / 块注释内部原样保留（不 trim 行尾，避免改字符串内容）
    if (inTriple || inBlockComment) {
      if (inTriple && countTriple(raw) % 2 === 1) inTriple = false;
      if (inBlockComment && raw.includes("*/")) inBlockComment = false;
      out.push(raw);
      continue;
    }

    const trimmedRight = raw.replace(/\s+$/, "");
    if (trimmedRight.trim() === "") {
      if (seenContent) pendingBlank = true;
      continue;
    }

    const trimmedStart = trimmedRight.trimStart();
    const leadingBraceClose = trimmedStart.startsWith("}");
    const leadingAttrClose = trimmedStart.startsWith("]");
    if (pendingBlank && out.length > 0) out.push("");
    pendingBlank = false;

    const scanned = scanLine(trimmedStart);
    const depth = Math.max(0, braceDepth - (leadingBraceClose ? 1 : 0));
    const extra = attrDepth > 0 && !leadingAttrClose ? 1 : 0;
    out.push("  ".repeat(depth + extra) + scanned.text);
    seenContent = true;

    braceDepth = Math.max(0, braceDepth - (leadingBraceClose ? 1 : 0) + scanned.braceDelta);
    attrDepth = Math.max(0, attrDepth + scanned.attrDelta);
    if (scanned.entersTriple) inTriple = true;
    if (scanned.entersBlockComment) inBlockComment = true;
  }

  return out.join("\n") + "\n";
}

function countTriple(line: string): number {
  let count = 0;
  let i = 0;
  while ((i = line.indexOf("'''", i)) >= 0) {
    count++;
    i += 3;
  }
  return count;
}
