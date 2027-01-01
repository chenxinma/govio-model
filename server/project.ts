/**
 * 工程装载 + 工程管理（列表 / 新建 / 打开）：model.yaml → manifest + 闭包文件清单 + 保存守卫。
 *
 * 路径纪律：manifest 的 inputs.entry 是**数据根相对**路径（样例：models/sample/main.dbml），
 * 数据根 = GOVIO_HOME ?? 启动 server 的 cwd（dev 从仓库根启动时两者重合）；
 * 对外（ws / 工具参数）一律用工程相对路径，落盘前经 resolveInProject 守卫。
 *
 * 资产与数据分家：web/dist、config/、skills/ 按 REPO_ROOT（安装包内，不可挪）；
 * models/ 与 .govio-model/sessions/ 按 DATA_ROOT（用户数据，随 cwd/GOVIO_HOME 走）。
 *
 * 工程管理（studio 欢迎页 / 新建 / 切换）：
 *   · 唯一来源 = 扫描 `models/<slug>/model.yaml`（不维护 recent.json / 排序字段；按 name 排序，确定性）；
 *   · 新建目录固定 `models/<slug>`（slug 由 name 规范化；重名报错不覆盖）；
 *   · 打开仅允许 `models/*` 直接子目录（resolve + realpath 前缀检查，防 `..` 与符号链接越界）。
 *   · 新建的 model.yaml 键序固定、LF、无时间戳（A1 确定性）；校验失败回滚刚创建的目录。
 */
import {
  existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadManifest } from "../src/project/manifest.ts";
import type { ModelManifest } from "../src/project/manifest.ts";
import { collectSources, isAbsoluteSourcePath, normalizeSourcePath, parseModel } from "../src/dsl/parse.ts";
import type { DslSource } from "../src/dsl/types.ts";
import type { Finding } from "../src/dsl/types.ts";
import type { NewProjectSource, ProjectSummary } from "../shared/ws-protocol.ts";
import { yamlScalar } from "../shared/yaml-scalar.ts";

export interface Project {
  /** 工程目录绝对路径（model.yaml 所在） */
  dir: string;
  manifestPath: string;
  manifest: ModelManifest;
  /** 数据根相对的入口路径（manifest.inputs.entry 原样；entry 归一后可能为绝对路径） */
  entry: string;
  manifestFindings: Finding[];
}

/** 仓库根（server/ 的上一级，= 安装包根）；只用于**资产**（web/dist、config/、skills/） */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * 数据根：models/ 与 .govio-model/sessions/ 的落盘处。GOVIO_HOME 显式指定，否则启动 cwd。
 * npx 下 cwd 是用户工作目录（数据不落进 npx 缓存，清缓存不丢工程/会话）；
 * dev 从仓库根启动时与 REPO_ROOT 重合，行为与改动前一致。
 */
export const DATA_ROOT = process.env.GOVIO_HOME?.trim()
  ? resolve(process.env.GOVIO_HOME.trim())
  : process.cwd();

/** 允许的工程根目录：`<数据根>/models/`（list / create / open 的唯一合法范围） */
export const MODELS_ROOT = resolve(DATA_ROOT, "models");

/** 工程管理失败（ws-handler 映射成 `project_error`，code 见 shared/ws-protocol.ts） */
export class ProjectError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ProjectError";
    this.code = code;
  }
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const toPosix = (p: string): string => p.split("\\").join("/");

/**
 * 对外路径形态：数据根内用数据根相对 POSIX（models/x/model.yaml），数据根外
 * （npx 包内样例工程等）用绝对 POSIX。清单、ready.projectDir 都走它 —— 同一规则
 * 才能让客户端重连合并（store-merge 按 projectDir 判同一工程）稳定。
 */
export function dataClientPath(absPath: string): string {
  const rel = toPosix(relative(DATA_ROOT, absPath));
  if (rel !== "" && !rel.startsWith("..") && !rel.startsWith("/") && !/^[A-Za-z]:/.test(rel)) return rel;
  return toPosix(absPath);
}

/** 清单路径对外形态（= dataClientPath；保留名字，ws-handler 语义上就是清单） */
export function manifestClientPath(manifestPath: string): string {
  return dataClientPath(manifestPath);
}

export function loadProject(dirArg: string): Project {
  const dir = resolve(dirArg);
  const manifestPath = join(dir, "model.yaml");
  const loaded = loadManifest(manifestPath);
  if (!loaded.manifest)
    throw new Error(
      `工程清单加载失败：${loaded.findings.map((f) => `${f.code} ${f.message}`).join("；")}`
    );

  // entry 多形态归一：样例写**数据根相对**（models/sample/main.dbml），独立工程写
  // **工程目录相对**（smoke.dbml），dev 形态下 cwd 又是 web/。按 cwd → 工程目录 →
  // 数据根 → 仓库根（npx 包内样例）顺序找真实存在的那个，改写为绝对路径——内核从此 cwd 无关。
  let manifest = loaded.manifest;
  let entry = manifest.inputs.entry;
  const candidates = [
    resolve(entry), resolve(dir, entry), resolve(DATA_ROOT, entry), resolve(REPO_ROOT, entry),
  ];
  const hit = candidates.find((c) => existsSync(c));
  if (hit && hit !== resolve(entry)) {
    entry = hit;
    manifest = { ...manifest, inputs: { ...manifest.inputs, entry } };
  }

  // 工程入口是 Studio 闭包的一部分，不能借绝对入口路径逃出工程目录。
  const entryAbs = resolve(entry);
  if (!isInsideDir(dir, entryAbs) || entryAbs === dir) {
    throw new ProjectError("PROJECT_ENTRY_INVALID", `工程入口越出工程目录：${entry}`);
  }

  // 加载期 findings 的 path 统一成对外形态，与 ready.manifest.path / 设置面板过滤规则对齐
  const displayManifestPath = toPosix(relative(dir, manifestPath));
  return {
    dir,
    manifestPath,
    manifest,
    entry,
    manifestFindings: loaded.findings.map((f) =>
      f.path === manifestPath ? { ...f, path: displayManifestPath } : f
    ),
  };
}

/** 工程内文件键：始终为工程相对 POSIX，与数据根在工程内外无关。 */
export function projectClientPath(project: Project, path: string): string | null {
  const abs = resolveInProject(project, path);
  if (!abs || resolve(abs) === resolve(project.dir)) return null;
  return toPosix(relative(project.dir, abs));
}

/** Studio 的入口键；磁盘上的 manifest.inputs.entry 仍保持原样。 */
export function projectEntryKey(project: Project): string {
  const key = projectClientPath(project, project.entry);
  if (key === null) throw new ProjectError("PROJECT_ENTRY_INVALID", "工程入口越出工程目录");
  return key;
}

/** 草稿入参兼容绝对/相对写法，但出参始终是工程相对键；同一文件不得有两份冲突草稿。 */
export function normalizeProjectDrafts(project: Project, drafts: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  const seen = new Map<string, { key: string; text: string }>();
  for (const [key, text] of Object.entries(drafts)) {
    const abs = resolveInProject(project, key);
    const canonical = projectClientPath(project, key);
    if (!abs || canonical === null) throw new ProjectError("PROJECT_OUT_OF_SCOPE", `草稿路径越出工程目录：${key}`);
    const identity = process.platform === "win32" ? resolve(abs).toLowerCase() : resolve(abs);
    const previous = seen.get(identity);
    if (previous && previous.text !== text) {
      throw new ProjectError("PROJECT_PATH_CONFLICT", `同一文件存在多个草稿键：${previous.key} / ${key}，请保留一个键`);
    }
    seen.set(identity, { key, text });
    out[canonical] = text;
  }
  return out;
}

/**
 * finding 的展示路径。绝对路径直接按物理目录边界判断，相对路径只在已知源/清单中归一；
 * 不能把工程外的 config/... 猜成工程内文件，也不能只转换 manifest 而漏掉 DBML。
 */
export function projectFindingPath(project: Project, path: string, sourceKeys?: ReadonlySet<string>): string {
  const normalized = normalizeSourcePath(path);
  const manifestAbs = normalizeSourcePath(project.manifestPath);
  const isManifest = normalized === manifestAbs || normalized.toLowerCase() === "model.yaml";
  if (isManifest) return projectClientPath(project, project.manifestPath) ?? manifestClientPath(project.manifestPath);
  if (isAbsoluteSourcePath(normalized)) {
    const abs = resolve(normalized);
    const rel = toPosix(relative(project.dir, abs));
    if (isInsideDir(project.dir, abs) && rel !== "") return rel;
    return dataClientPath(abs);
  }
  if (sourceKeys?.has(normalized)) return projectClientPath(project, normalized) ?? normalized;
  return normalized;
}

/** 解析闭包：键始终工程相对，显式 project.dir 才是相对键的读盘根。 */
export function projectSources(project: Project, drafts?: Readonly<Record<string, string>>): DslSource[] {
  return collectSources(projectEntryKey(project), drafts ? normalizeProjectDrafts(project, drafts) : undefined, { baseDir: project.dir });
}

/**
 * 扫描 `models/<slug>/model.yaml` 列出工程（唯一来源，不维护登记文件）。
 * `dir` 统一为数据根相对 POSIX 路径（`models/<slug>`）；按 `name` 排序（同 name 按 dir）。
 * 清单不可读/非法的目录跳过（不猜默认值，不影响其余工程）。
 */
export function listProjects(): ProjectSummary[] {
  let entries: string[];
  try {
    entries = readdirSync(MODELS_ROOT).sort();
  } catch {
    return [];
  }
  const out: ProjectSummary[] = [];
  for (const folder of entries) {
    const abs = join(MODELS_ROOT, folder);
    const manifestPath = join(abs, "model.yaml");
    try {
      if (!statSync(abs).isDirectory()) continue;
    } catch {
      continue;
    }
    if (!existsSync(manifestPath)) continue;
    // 符号链接越界（models/x -> 外部目录）不进列表，与 openProject 守卫一致
    if (!isDirectModelsChild(abs)) continue;
    const loaded = loadManifest(manifestPath);
    if (!loaded.manifest) continue;
    out.push({
      name: loaded.manifest.name,
      dir: `models/${folder}`,
      entry: loaded.manifest.inputs.entry,
    });
  }
  out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
  return out;
}

/** 模型名 → 目录 slug（小写、非 ASCII 字母数字折成 `-`）；空串 = 无法规范化 */
export function projectSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface CreateProjectInput {
  name: string;
  entry: string;
  source: NewProjectSource;
}

/**
 * 新建工程：固定写到 `models/<slug>`（重名报错不覆盖），写 model.yaml + 入口 DBML。
 * 校验（manifest 加载 + 入口 DBML 解析）失败时回滚刚创建的目录并抛 ProjectError。
 */
export function createProject(input: CreateProjectInput): Project {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name === "" || /[\r\n]/.test(name))
    throw new ProjectError("PROJECT_NAME_INVALID", "工程名不能为空，且不能含换行");
  const slug = projectSlug(name);
  if (slug === "")
    throw new ProjectError(
      "PROJECT_NAME_INVALID",
      `工程名无法规范化为目录名（需含 ASCII 字母或数字）：${JSON.stringify(name)}`
    );

  const entry = normalizeEntry(input.entry);
  const source = normalizeSource(input.source);

  const projectDir = join(MODELS_ROOT, slug);
  const dirRel = `models/${slug}`;
  if (existsSync(projectDir))
    throw new ProjectError("PROJECT_EXISTS", `工程目录已存在，拒绝覆盖：${dirRel}`);
  mkdirSync(MODELS_ROOT, { recursive: true });

  let created = false;
  try {
    try {
      mkdirSync(projectDir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST")
        throw new ProjectError("PROJECT_EXISTS", `工程目录已存在，拒绝覆盖：${dirRel}`);
      throw e;
    }
    created = true;

    const entryAbs = resolve(projectDir, entry);
    const dirPrefix = projectDir.endsWith(sep) ? projectDir : projectDir + sep;
    if (entryAbs === projectDir || !entryAbs.startsWith(dirPrefix))
      throw new ProjectError("PROJECT_ENTRY_INVALID", `入口文件越出工程目录：${input.entry}`);
    mkdirSync(dirname(entryAbs), { recursive: true });

    const entryRel = `${dirRel}/${entry}`;
    writeFileSync(join(projectDir, "model.yaml"), renderManifestYaml(name, entryRel), "utf8");
    writeFileSync(
      entryAbs,
      source.kind === "blank" ? renderBlankEntry(name) : source.text,
      "utf8"
    );

    let project: Project;
    try {
      project = loadProject(projectDir);
    } catch (e) {
      throw new ProjectError("PROJECT_LOAD_FAILED", `新建工程校验失败：${errMsg(e)}`);
    }
    const parsed = parseModel(projectSources(project), projectEntryKey(project));
    if (!parsed.ok)
      throw new ProjectError(
        "PROJECT_LOAD_FAILED",
        `入口 DBML 解析失败：${formatFindings(parsed.findings)}`
      );
    return project;
  } catch (e) {
    if (created) rmSync(projectDir, { recursive: true, force: true });
    if (e instanceof ProjectError) throw e;
    throw new ProjectError("PROJECT_CREATE_FAILED", `新建工程失败：${errMsg(e)}`);
  }
}

/**
 * 打开已有工程：仅允许 `models/*` 直接子目录（`..` / 绝对路径越界 / 符号链接逃逸一律拒绝）。
 * 目录不存在或缺 model.yaml → PROJECT_NOT_FOUND；清单加载失败 → PROJECT_LOAD_FAILED。
 */
export function openProject(dirArg: string): Project {
  if (typeof dirArg !== "string" || dirArg.trim() === "")
    throw new ProjectError("PROJECT_OUT_OF_SCOPE", "project_open 拒绝：工程目录不能为空");
  const raw = dirArg.trim().split("\\").join("/");
  const abs = resolve(DATA_ROOT, raw);
  const rel = toPosix(relative(DATA_ROOT, abs));
  const segs = rel.split("/");
  if (
    segs.length !== 2 || segs[0] !== "models" ||
    segs[1] === undefined || segs[1] === "" || segs[1] === "." || segs[1] === ".."
  )
    throw new ProjectError("PROJECT_OUT_OF_SCOPE", `project_open 拒绝：${dirArg} 不在 models/* 工程目录内`);

  if (!isDirectModelsChild(abs))
    throw new ProjectError("PROJECT_OUT_OF_SCOPE", `project_open 拒绝：${dirArg} 解析后不在 models/* 工程目录内`);
  if (!existsSync(join(abs, "model.yaml")))
    throw new ProjectError("PROJECT_NOT_FOUND", `工程不存在（缺 model.yaml）：${rel}`);
  try {
    return loadProject(abs);
  } catch (e) {
    throw new ProjectError("PROJECT_LOAD_FAILED", `工程加载失败：${errMsg(e)}`);
  }
}

/** resolve + realpath 双检查：abs 必须是 MODELS_ROOT 的直接子目录（防符号链接逃逸） */
function isDirectModelsChild(abs: string): boolean {
  let realModels: string;
  let realAbs: string;
  try {
    realModels = realpathSync(MODELS_ROOT);
    realAbs = realpathSync(abs);
  } catch {
    return false;
  }
  const realRel = toPosix(relative(realModels, realAbs));
  if (realRel === "" || isAbsolute(realRel) || realRel.startsWith("..") || realRel.includes("/")) return false;
  return realRel !== "." && realRel !== "..";
}

function normalizeEntry(entryArg: string): string {
  if (typeof entryArg !== "string")
    throw new ProjectError("PROJECT_ENTRY_INVALID", "entry 必须是入口文件名（如 main.dbml）");
  const entry = entryArg.trim().split("\\").join("/");
  const segs = entry.split("/");
  if (
    entry === "" || entry.startsWith("/") || /^[A-Za-z]:/.test(entry) || entry.includes("\0") ||
    segs.some((s) => s === "" || s === "." || s === "..")
  )
    throw new ProjectError("PROJECT_ENTRY_INVALID", `入口文件路径非法：${JSON.stringify(entryArg)}`);
  if (!entry.endsWith(".dbml"))
    throw new ProjectError("PROJECT_ENTRY_INVALID", `入口文件名须以 .dbml 结尾：${entry}`);
  return entry;
}

function normalizeSource(source: NewProjectSource): NewProjectSource {
  const raw = source as unknown;
  if (typeof raw === "object" && raw !== null) {
    const rec = raw as Record<string, unknown>;
    if (rec.kind === "blank") return { kind: "blank" };
    if (rec.kind === "dbml" && typeof rec.text === "string") return { kind: "dbml", text: rec.text };
  }
  throw new ProjectError(
    "PROJECT_SOURCE_INVALID",
    'source 仅支持 {kind:"blank"} 或 {kind:"dbml", text:string}（不支持 SQL DDL）'
  );
}

/** 新建 model.yaml：键序固定、LF、无时间戳（A1）；字段与 models/sample/model.yaml 对齐 */
function renderManifestYaml(name: string, entryRel: string): string {
  return [
    "# 模型工程清单（govio-model studio 新建；键序固定 / LF / 无时间戳）",
    `name: ${yamlScalar(name)}`,
    'version: "1.0.0"',
    "paradigm: 3nf",
    "lifecycle_state: draft",
    "",
    "# 目标数据库方言（可多选；verify:ddl 只校验这里声明的库，不写则全部都校验）",
    "# 允许：postgres / mysql / oracle / duckdb / trino",
    "# targets: [duckdb]",
    "",
    "inputs:",
    `  entry: ${yamlScalar(entryRel)}`,
    "  materials: []",
    "  tds_source: null",
    "",
    "checks: default",
    "",
    "gate:",
    "  mode: strict",
    "  block_on: [error]",
    "  scorecard_thresholds: null",
    "",
  ].join("\n");
}

/** blank 来源的入口 DBML：仅注释头（可 parse，0 表） */
function renderBlankEntry(name: string): string {
  return [
    `// ${name} 模型入口（govio-model studio 新建）`,
    "//",
    "// 在此写 DBML 的 Table / Ref 定义；空文件 check 返回 0 表。",
    "",
  ].join("\n");
}

function formatFindings(findings: Finding[]): string {
  return findings
    .slice(0, 5)
    .map((f) => `${f.code} @ ${f.path}:${f.line}:${f.column} ${f.message}`)
    .join("；");
}

function isInsideDir(dir: string, abs: string): boolean {
  const rel = relative(dir, abs);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/**
 * 保存守卫：工程相对路径 → 绝对路径；越出工程目录返回 null（防路径穿越）。
 * 入参允许数据根相对（manifest entry 的形状）也允许工程内相对。
 */
export function resolveInProject(project: Project, rel: string): string | null {
  const norm = rel.split("\\").join("/");
  // 三个根都试：数据根（models/x 形态）、仓库根（旧样例形态）、工程目录本身；
  // 谁都逃不出下面的 project.dir 前缀守卫，多一个候选不多一分风险。
  const candidates = [resolve(DATA_ROOT, norm), resolve(REPO_ROOT, norm), resolve(project.dir, norm)];
  for (const abs of candidates) if (isInsideDir(project.dir, abs)) return abs;
  return null;
}

/**
 * `--project` 参数解析：cwd → 数据根（GOVIO_HOME）→ 仓库根（npx 包内样例工程）。
 * 都找不到时返回 cwd 形态，让 loadProject 按它报「清单不存在」。
 */
export function resolveProjectArg(arg: string): string {
  const candidates = [resolve(arg), resolve(DATA_ROOT, arg), resolve(REPO_ROOT, arg)];
  return candidates.find((c) => existsSync(join(c, "model.yaml"))) ?? resolve(arg);
}

/**
 * 工程目录在数据根内的相对前缀（`models/x/`）；不在数据根内（npx 包内样例）→ ""，
 * 调用方退回工程根相对。逆向提案路径的两处同形逻辑共用它。
 */
export function projectDirPrefix(dir: string): string {
  const rel = toPosix(relative(DATA_ROOT, dir));
  return rel === "" || rel.startsWith("..") || rel.startsWith("/") || /^[A-Za-z]:/.test(rel) ? "" : rel + "/";
}
