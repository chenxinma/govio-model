import {
  existsSync, lstatSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { removeUseImports } from "../src/dsl/imports.ts";
import { ProjectError, resolveInProject, type Project } from "./project.ts";

interface DiskUpdate {
  abs: string;
  before: string;
  text: string;
}

export interface DeleteDbmlResult {
  targetAbs: string;
  updates: { abs: string; text: string }[];
}

function sameFile(a: string, b: string): boolean {
  const left = resolve(a);
  const right = resolve(b);
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function importTargetAbs(fromAbs: string, spec: string): string {
  const abs = resolve(dirname(fromAbs), spec);
  return resolve(abs.toLowerCase().endsWith(".dbml") ? abs : `${abs}.dbml`);
}

const DBML_SCAN_SKIP_DIRS = new Set(["node_modules", ".git"]);

function listDbmlFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = resolve(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (!DBML_SCAN_SKIP_DIRS.has(entry.name)) listDbmlFiles(abs, out);
    } else if (entry.isFile() && extname(entry.name).toLowerCase() === ".dbml") out.push(abs);
  }
}

function isInsideProject(dir: string, abs: string): boolean {
  const rel = relative(dir, abs);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/**
 * 确认后立即删除磁盘 DBML。main.dbml 与实际入口受保护；同步移除工程内其他 DBML 的
 * 直接 use。导入文件先备份，任一写入或 unlink 失败都回滚，避免留下半删除状态。
 */
export function deleteProjectDbml(project: Project, relPath: string): DeleteDbmlResult {
  const rawAbs = resolveInProject(project, relPath);
  if (!rawAbs) throw new ProjectError("FILE_DELETE_INVALID", `删除拒绝：${relPath} 越出工程目录`);
  const targetAbs = resolve(rawAbs);
  const entryRaw = resolveInProject(project, project.entry);
  const entryAbs = entryRaw ? resolve(entryRaw) : null;
  if (basename(targetAbs).toLowerCase() === "main.dbml" || (entryAbs && sameFile(targetAbs, entryAbs))) {
    throw new ProjectError("FILE_DELETE_PROTECTED", `${basename(targetAbs)} 是主文件或工程入口，不可删除`);
  }
  if (extname(targetAbs).toLowerCase() !== ".dbml") {
    throw new ProjectError("FILE_DELETE_INVALID", `只能删除 .dbml 文件：${relPath}`);
  }
  if (!existsSync(targetAbs)) throw new ProjectError("FILE_NOT_FOUND", `文件不存在：${relPath}`);
  const stat = lstatSync(targetAbs);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new ProjectError("FILE_DELETE_INVALID", `只能删除普通 DBML 文件：${relPath}`);
  }
  const projectReal = realpathSync(project.dir);
  const targetReal = realpathSync(targetAbs);
  if (!isInsideProject(projectReal, targetReal)) {
    throw new ProjectError("FILE_DELETE_INVALID", `删除拒绝：${relPath} 经符号链接越出工程目录`);
  }

  const files: string[] = [];
  listDbmlFiles(projectReal, files);
  const updates: DiskUpdate[] = [];
  for (const abs of files) {
    if (sameFile(abs, targetAbs)) continue;
    const before = readFileSync(abs, "utf8");
    const text = removeUseImports(before, (spec) => sameFile(importTargetAbs(abs, spec), targetAbs));
    if (text !== before) updates.push({ abs, before, text });
  }

  const written: DiskUpdate[] = [];
  try {
    for (const update of updates) {
      writeFileSync(update.abs, update.text, "utf8");
      written.push(update);
    }
    unlinkSync(targetAbs);
  } catch (e) {
    const rollbackErrors: string[] = [];
    for (const update of written.reverse()) {
      try {
        writeFileSync(update.abs, update.before, "utf8");
      } catch (rollback) {
        rollbackErrors.push(`${update.abs}: ${rollback instanceof Error ? rollback.message : String(rollback)}`);
      }
    }
    const message = e instanceof Error ? e.message : String(e);
    throw new ProjectError(
      "FILE_DELETE_FAILED",
      rollbackErrors.length === 0 ? `文件删除失败：${message}` : `文件删除失败：${message}；回滚失败：${rollbackErrors.join("；")}`
    );
  }
  return { targetAbs, updates: updates.map(({ abs, text }) => ({ abs, text })) };
}

/** 对内存草稿做同样的定点 use 删除，保留其他未保存编辑。 */
export function removeDeletedUseFromDrafts(
  drafts: Readonly<Record<string, string>>,
  targetAbs: string,
  resolveDraftAbs: (path: string) => string | null
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, text] of Object.entries(drafts)) {
    const abs = resolveDraftAbs(path);
    if (abs && sameFile(abs, targetAbs)) continue;
    out[path] = abs
      ? removeUseImports(text, (spec) => sameFile(importTargetAbs(abs, spec), targetAbs))
      : text;
  }
  return out;
}
