import { readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import {
  findTableBlocks, renderTableBlock,
  type RefEndpointSpec, type RefSpec, type TableSpec,
} from "../src/dsl/render.ts";
import { useImportPaths } from "../src/dsl/imports.ts";
import { resolveInProject, projectSources, type Project } from "./project.ts";

export interface ProjectFile {
  file: string;
  abs: string;
  text: string;
}

export interface TableLocation extends ProjectFile {
  header: string;
}

export interface RefFileGroup {
  target: ProjectFile;
  refs: RefSpec[];
  uses: string[];
}

export type TableTargetResult =
  | { ok: true; target: ProjectFile; location?: TableLocation; files: ProjectFile[] }
  | { ok: false; error: string };

function sameFile(a: string, b: string): boolean {
  const left = resolve(a);
  const right = resolve(b);
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/** 当前 drafts 覆盖后的闭包 + 客户端新建文件；绝对路径只作身份，展示 key 保持工程相对。 */
export function projectFiles(project: Project, drafts: Readonly<Record<string, string>>): ProjectFile[] {
  const out = new Map<string, ProjectFile>();
  const add = (file: string, text: string): void => {
    const rawAbs = resolveInProject(project, file);
    if (!rawAbs) return;
    const abs = resolve(rawAbs);
    if (abs === resolve(project.dir)) return;
    const prev = out.get(abs);
    out.set(abs, { file: prev?.file ?? file, abs, text });
  };
  const entryAbs = resolveInProject(project, project.entry);
  const sources = projectSources({ ...project, entry: entryAbs ?? project.entry });
  for (const source of sources) {
    let file = source.path;
    if (isAbsolute(source.path)) {
      if (entryAbs && sameFile(source.path, entryAbs)) file = project.entry;
      else {
        const rel = relative(project.dir, source.path).split(sep).join("/");
        file = rel !== "" && !rel.startsWith("..") && !isAbsolute(rel) ? rel : source.path;
      }
    }
    add(file, source.text);
  }
  for (const [file, text] of Object.entries(drafts)) add(file, text);
  return [...out.values()].sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
}

export function canonicalTarget(
  project: Project,
  drafts: Readonly<Record<string, string>>,
  raw: string
): ProjectFile | null {
  const rawAbs = resolveInProject(project, raw);
  if (!rawAbs) return null;
  const abs = resolve(rawAbs);
  if (abs === resolve(project.dir)) return null;
  const hit = projectFiles(project, drafts).find((f) => sameFile(f.abs, abs));
  if (hit) return hit;
  let text = "";
  try {
    text = readFileSync(abs, "utf8");
  } catch {
    // 新建表的显式目标可以尚未落盘；越界仍在上面拒绝。
  }
  return { file: raw, abs, text };
}

export function findTableLocations(files: readonly ProjectFile[], table: string): TableLocation[] {
  const out: TableLocation[] = [];
  for (const file of files) {
    for (const block of findTableBlocks(file.text, table)) {
      out.push({ ...file, header: block.header });
    }
  }
  return out;
}

/** 修改已有表时固定到真实定义文件；新表才允许显式 file 或 manifest entry。 */
export function resolveTableTarget(
  project: Project,
  drafts: Readonly<Record<string, string>>,
  table: string,
  rawFile: string | undefined,
  allowCreate: boolean
): TableTargetResult {
  const files = projectFiles(project, drafts);
  const explicit = rawFile !== undefined ? canonicalTarget(project, drafts, rawFile) : null;
  if (rawFile !== undefined && !explicit) return { ok: false, error: `目标文件越出工程目录，拒绝：${rawFile}` };
  const matches = findTableLocations(files, table);
  if (matches.length > 1) {
    return { ok: false, error: `Table ${table} 同时存在于 ${matches.map((m) => m.file).join("、")}，请先消除重复定义` };
  }
  if (matches.length === 1) {
    const location = matches[0]!;
    if (explicit && !sameFile(explicit.abs, location.abs)) {
      return { ok: false, error: `Table ${table} 定义在 ${location.file}，不在指定的 ${explicit.file}；请使用真实定义文件` };
    }
    return { ok: true, target: location, location, files };
  }
  if (!allowCreate) return { ok: false, error: `Table ${table} 不存在于当前工程` };
  const target = explicit ?? canonicalTarget(project, drafts, project.entry);
  if (!target) return { ok: false, error: `目标文件越出工程目录，拒绝：${project.entry}` };
  return { ok: true, target, files };
}

function endpointOwner(ref: RefSpec): RefEndpointSpec | null {
  switch (ref.relation ?? "<") {
    case ">": return ref.from;
    case "<":
    case "-": return ref.to;
    case "<>": return null;
  }
}

function resolveImportAbs(fromAbs: string, spec: string): string {
  const abs = resolve(dirname(fromAbs), spec);
  return resolve(abs.toLowerCase().endsWith(".dbml") ? abs : `${abs}.dbml`);
}

function importSpec(fromAbs: string, toAbs: string): string {
  let spec = relative(dirname(fromAbs), toAbs).split(sep).join("/");
  if (!spec.startsWith(".")) spec = `./${spec}`;
  return spec;
}

function neededUses(target: ProjectFile, endpoints: readonly TableLocation[]): string[] {
  const out: string[] = [];
  for (const endpoint of endpoints) {
    if (sameFile(target.abs, endpoint.abs)) continue;
    const exists = useImportPaths(target.text).some((spec) => sameFile(resolveImportAbs(target.abs, spec), endpoint.abs));
    if (!exists) {
      const spec = importSpec(target.abs, endpoint.abs);
      if (!out.includes(spec)) out.push(spec);
    }
  }
  return out;
}

function withoutRouting(ref: RefSpec): RefSpec {
  const out = { ...ref };
  delete out.file;
  return out;
}

/**
 * Ref 按 FK 所属端点的定义文件分组；显式 file 可覆盖。端点表名解析为原声明的
 * schema 限定标识符，避免裸表名写进 Ref 后落到 public schema。
 */
export function planRefFileGroups(
  project: Project,
  drafts: Readonly<Record<string, string>>,
  tableSpec: TableSpec,
  tableTarget: ProjectFile,
  tableLocation: TableLocation | undefined,
  refs: readonly RefSpec[]
): RefFileGroup[] {
  const files = projectFiles(project, drafts);
  const current: TableLocation = {
    ...tableTarget,
    header: tableLocation?.header ?? tableSpec.name,
  };

  const locate = (name: string): TableLocation => {
    let matches = findTableLocations(files, name);
    if (!tableLocation) {
      const block = renderTableBlock(tableSpec, current.header);
      if (findTableBlocks(block, name).length > 0) matches = [...matches, current];
    }
    if (matches.length === 0) throw new Error(`Ref 端点 Table ${name} 不在当前工程，请先创建该表或使用完整限定名`);
    if (matches.length > 1) throw new Error(`Ref 端点 Table ${name} 有多处定义：${matches.map((m) => m.file).join("、")}`);
    return matches[0]!;
  };

  const groups = new Map<string, RefFileGroup>();
  for (const ref of refs) {
    const from = locate(ref.from.table);
    const to = locate(ref.to.table);
    let target: ProjectFile;
    if (ref.file !== undefined) {
      const explicit = canonicalTarget(project, drafts, ref.file);
      if (!explicit) throw new Error(`Ref 目标文件越出工程目录：${ref.file}`);
      if (!files.some((f) => sameFile(f.abs, explicit.abs)) && !sameFile(explicit.abs, tableTarget.abs))
        throw new Error(`Ref 目标文件不在当前工程闭包内：${ref.file}`);
      target = explicit;
    } else {
      const owner = endpointOwner(ref);
      target = owner === null ? tableTarget : sameFile(locate(owner.table).abs, from.abs) ? from : to;
    }
    const key = resolve(target.abs);
    const group = groups.get(key) ?? { target, refs: [], uses: [] };
    group.refs.push(withoutRouting({
      ...ref,
      from: { ...ref.from, table: from.header } as RefEndpointSpec,
      to: { ...ref.to, table: to.header } as RefEndpointSpec,
    }));
    for (const spec of neededUses(target, [from, to])) if (!group.uses.includes(spec)) group.uses.push(spec);
    groups.set(key, group);
  }
  return [...groups.values()];
}
