/** DBML 路径与文件删除的纯函数（兼容 POSIX / Windows 分隔符） */
import { removeUseImports } from "../../src/dsl/imports.ts";

export function basename(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i >= 0 ? path.slice(i + 1) : path;
}

export function dirnameOf(path: string): string {
  const norm = path.split("\\").join("/");
  const i = norm.lastIndexOf("/");
  return i > 0 ? norm.slice(0, i) : "";
}

export function normalizeDbmlPath(path: string): string {
  const raw = path.split("\\").join("/");
  const drive = /^[A-Za-z]:/.exec(raw)?.[0] ?? "";
  const absolute = raw.startsWith("/");
  const start = drive ? raw.slice(drive.length) : raw;
  const stack: string[] = [];
  for (const part of start.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") stack.pop();
      else if (!absolute && drive === "") stack.push("..");
    } else stack.push(part);
  }
  if (drive) return `${drive}/${stack.join("/")}`;
  return `${absolute ? "/" : ""}${stack.join("/")}`;
}

export function sameDbmlPath(a: string, b: string): boolean {
  const left = normalizeDbmlPath(a);
  const right = normalizeDbmlPath(b);
  if (left === right) return true;
  return /^[A-Za-z]:\//.test(left) && /^[A-Za-z]:\//.test(right) && left.toLowerCase() === right.toLowerCase();
}

export function resolveDbmlPath(fromFile: string, spec: string): string {
  const raw = spec.split("\\").join("/");
  const absolute = raw.startsWith("/") || /^[A-Za-z]:\//.test(raw);
  const dir = dirnameOf(fromFile);
  const joined = absolute ? raw : (dir === "" ? raw : `${dir}/${raw}`);
  const normalized = normalizeDbmlPath(joined);
  return normalized.toLowerCase().endsWith(".dbml") ? normalized : `${normalized}.dbml`;
}

/** UI 层保守禁用；服务端仍按实际绝对路径与 manifest entry 做权威守卫。 */
export function isProtectedDbmlFile(path: string, entry: string): boolean {
  if (basename(path).toLowerCase() === "main.dbml") return true;
  if (entry === "") return false;
  return sameDbmlPath(path, entry) || basename(path).toLowerCase() === basename(entry).toLowerCase();
}

export function removeUseToFile(text: string, fromFile: string, deletedFile: string): string {
  return removeUseImports(text, (spec) => sameDbmlPath(resolveDbmlPath(fromFile, spec), deletedFile));
}
