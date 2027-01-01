/** DBML 路径与文件删除的纯函数（兼容 POSIX / Windows 分隔符） */
import { removeUseImports } from "../../src/dsl/imports.ts";

export function basename(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i >= 0 ? path.slice(i + 1) : path;
}

export function dirnameOf(path: string): string {
  const norm = normalizeDbmlPath(path);
  if (norm === "/" || /^[A-Za-z]:\/$/.test(norm)) return norm;
  const i = norm.lastIndexOf("/");
  if (i < 0) return "";
  if (i === 0) return "/";
  const dir = norm.slice(0, i);
  return /^[A-Za-z]:$/.test(dir) ? `${dir}/` : dir;
}

export function normalizeDbmlPath(path: string): string {
  const raw = path.split("\\").join("/");
  const drive = /^[A-Za-z]:/.exec(raw)?.[0] ?? "";
  const absolute = drive !== "" || raw.startsWith("/");
  const start = drive ? raw.slice(drive.length) : raw;
  const stack: string[] = [];
  for (const part of start.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") stack.pop();
      else if (!absolute) stack.push("..");
    } else stack.push(part);
  }
  if (drive) return `${drive}/${stack.join("/")}`;
  if (raw.startsWith("//")) return `//${stack.join("/")}`;
  return `${absolute ? "/" : ""}${stack.join("/")}`;
}

export interface ProjectPathContext {
  /** 旧/新 ready 中的入口路径身份，可绝对、数据根相对或工程相对。 */
  entry: string;
  /** 入口在工程内的相对键；用于从旧绝对入口还原工程根。 */
  entryKey?: string | undefined;
  /** ready.projectDir：数据根相对目录或绝对目录，不是文件路径。 */
  projectDir?: string | undefined;
}

const absolutePath = (path: string): boolean => path.startsWith("/") || /^[A-Za-z]:\//.test(path);
const comparablePath = (path: string): string => /^[A-Za-z]:\//.test(path) ? path.toLowerCase() : path;

function relativeInside(root: string, path: string): string | null {
  const normalizedRoot = normalizeDbmlPath(root);
  if (normalizedRoot === "") return null;
  const prefix = normalizedRoot === "/" ? "/" : `${normalizedRoot.replace(/\/+$/, "")}/`;
  if (!comparablePath(path).startsWith(comparablePath(prefix))) return null;
  return path.slice(prefix.length);
}

function entryProjectRoot(entryDir: string, entryKeyDir: string): string {
  if (entryKeyDir === "" || absolutePath(entryKeyDir)) return entryDir;
  const suffix = `/${entryKeyDir}`;
  if (!comparablePath(entryDir).endsWith(comparablePath(suffix))) return entryDir;
  const root = entryDir.slice(0, -suffix.length);
  if (root === "") return "/";
  return /^[A-Za-z]:$/.test(root) ? `${root}/` : root;
}

/**
 * 消息接收边界的文件键归一。服务端是权威来源；此函数只兼容旧绝对/数据根相对键，
 * 不负责文件系统访问，也不会为闭包外的 config/... 猜测工程内路径。
 */
export function projectFileKey(path: string, context: ProjectPathContext): string {
  const normalized = normalizeDbmlPath(path);
  if (basename(normalized).toLowerCase() === "model.yaml") return "model.yaml";
  const entry = normalizeDbmlPath(context.entry);
  const entryKey = normalizeDbmlPath(context.entryKey ?? context.entry);
  const projectDir = normalizeDbmlPath(context.projectDir ?? "");
  if (!absolutePath(normalized) && !absolutePath(projectDir)) {
    const relative = relativeInside(projectDir, normalized);
    if (relative !== null) return relative;
  }
  if (!absolutePath(normalized)) return normalized;

  const roots: string[] = [];
  if (absolutePath(projectDir)) roots.push(projectDir);
  if (absolutePath(entry)) {
    const entryDir = dirnameOf(entry);
    const entryKeyDir = dirnameOf(entryKey);
    roots.push(entryProjectRoot(entryDir, entryKeyDir));
  }
  for (const root of roots) {
    const relative = relativeInside(root, normalized);
    if (relative !== null && relative !== "") return relative;
  }
  return normalized;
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
