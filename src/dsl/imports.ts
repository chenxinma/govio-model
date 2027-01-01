/**
 * DBML `use * from` 的纯文本读写（无文件系统依赖，server 与 web 共用）。
 * 只处理独立 import 行，注释里的示例不参与匹配。
 */

const USE_LINE_RE = /^(\s*)use\s+\*\s+from\s+(['"])([^'"]+)\2\s*;?\s*$/;

/** 逐行屏蔽注释，保留字符串内容；返回等长文本，便于按原始行列处理 use。 */
function maskComments(line: string, startsInBlock: boolean): { text: string; inBlock: boolean } {
  let out = "";
  let inBlock = startsInBlock;
  let inString: "'" | '"' | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    const next = line[i + 1];
    if (inBlock) {
      if (ch === "*" && next === "/") {
        out += "  ";
        i++;
        inBlock = false;
      } else out += " ";
      continue;
    }
    if (inString) {
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i++;
      } else if (ch === inString) inString = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      inString = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      out += " ".repeat(line.length - i);
      break;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i++;
      inBlock = true;
      continue;
    }
    out += ch;
  }
  return { text: out, inBlock };
}

/** 对所有独立 use 行做替换；返回 null 表示删除该行。 */
export function transformUseImports(
  text: string,
  transform: (spec: string, line: string) => string | null
): string {
  let inBlock = false;
  return text.split("\n").map((line) => {
    const masked = maskComments(line, inBlock);
    inBlock = masked.inBlock;
    const match = USE_LINE_RE.exec(masked.text);
    const spec = match?.[3];
    return spec === undefined ? line : transform(spec, line);
  }).filter((line): line is string => line !== null).join("\n");
}

/** 返回文本中实际生效的 use 路径（不含注释）。 */
export function useImportPaths(text: string): string[] {
  const paths: string[] = [];
  transformUseImports(text, (spec, line) => {
    paths.push(spec);
    return line;
  });
  return paths;
}

/** 按条件删除 use 行，保留其他文本与原换行风格。 */
export function removeUseImports(text: string, shouldRemove: (spec: string) => boolean): string {
  return transformUseImports(text, (spec, line) => shouldRemove(spec) ? null : line);
}

/** 追加一条直接 import；相同路径已存在时保持原文。 */
export function upsertUseImport(text: string, spec: string): { text: string; created: boolean } {
  if (useImportPaths(text).includes(spec)) return { text, created: false };
  const line = `use * from '${spec.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  return { text: `${line}\n${text}`, created: true };
}

/** 把 use 的引用解析为工程相对路径：支持 ./x.dbml / ./x / x.dbml / ./sub/x.dbml。 */
export function resolveUse(fromFile: string, spec: string): string {
  const from = fromFile.split("\\").join("/");
  const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
  const raw = spec.split("\\").join("/");
  const joined = raw.startsWith("/") || /^[A-Za-z]:\//.test(raw)
    ? raw
    : `${dir === "" ? "" : `${dir}/`}${raw}`;
  const parts = joined.split("/");
  const prefix = parts[0] === "" ? "/" : "";
  const drive = /^[A-Za-z]:$/.test(parts[0] ?? "") ? parts.shift()! : "";
  const stack: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") stack.pop();
      else if (prefix === "") stack.push("..");
    } else stack.push(part);
  }
  const normalized = `${drive}${drive && !drive.endsWith("/") ? "/" : ""}${prefix}${stack.join("/")}`;
  return normalized.endsWith(".dbml") ? normalized : `${normalized}.dbml`;
}
