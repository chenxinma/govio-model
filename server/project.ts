/**
 * 工程装载（serve 启动时一次）：model.yaml → manifest + 闭包文件清单 + 保存守卫。
 *
 * 路径纪律：manifest 的 inputs.entry 是**仓库根相对**路径（样例：models/sample/main.dbml），
 * 服务端 cwd = 仓库根；对外（ws / 工具参数）一律用工程相对路径，落盘前经 resolveInProject 守卫。
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadManifest } from "../src/project/manifest.ts";
import type { ModelManifest } from "../src/project/manifest.ts";
import { collectSources } from "../src/dsl/parse.ts";
import type { DslSource } from "../src/dsl/types.ts";
import type { Finding } from "../src/dsl/types.ts";

export interface Project {
  /** 工程目录绝对路径（model.yaml 所在） */
  dir: string;
  manifestPath: string;
  manifest: ModelManifest;
  /** 仓库根相对的入口路径（manifest.inputs.entry 原样） */
  entry: string;
  manifestFindings: Finding[];
}

export function loadProject(dirArg: string): Project {
  const dir = resolve(dirArg);
  const manifestPath = join(dir, "model.yaml");
  const loaded = loadManifest(manifestPath);
  if (!loaded.manifest)
    throw new Error(
      `工程清单加载失败：${loaded.findings.map((f) => `${f.code} ${f.message}`).join("；")}`
    );

  // entry 多形态归一：仓库样例写**仓库根相对**（models/sample/main.dbml），独立工程写
  // **工程目录相对**（smoke.dbml），dev 形态下 cwd 又是 web/。按 cwd → 工程目录 →
  // 仓库根顺序找真实存在的那个，改写为绝对路径——内核从此 cwd 无关。
  let manifest = loaded.manifest;
  let entry = manifest.inputs.entry;
  const candidates = [resolve(entry), resolve(dir, entry), resolve(REPO_ROOT, entry)];
  const hit = candidates.find((c) => existsSync(c));
  if (hit && hit !== resolve(entry)) {
    entry = hit;
    manifest = { ...manifest, inputs: { ...manifest.inputs, entry } };
  }

  return {
    dir,
    manifestPath,
    manifest,
    entry,
    manifestFindings: loaded.findings,
  };
}

/** 闭包文件（磁盘文本，已排序）；drafts 由调用方覆盖（collectSources 第二参） */
export function projectSources(project: Project): DslSource[] {
  return collectSources(project.entry);
}

/** 仓库根（server/ 的上一级）；serve 与工具解析相对路径都用它 */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * 保存守卫：工程相对路径 → 绝对路径；越出工程目录返回 null（防路径穿越）。
 * 入参允许仓库根相对（manifest entry 的形状）也允许工程内相对。
 */
export function resolveInProject(project: Project, rel: string): string | null {
  const norm = rel.split("\\").join("/");
  const candidates = [resolve(REPO_ROOT, norm), resolve(project.dir, norm)];
  for (const abs of candidates) {
    const prefix = project.dir.endsWith(sep) ? project.dir : project.dir + sep;
    if (abs === project.dir || abs.startsWith(prefix)) return abs;
  }
  return null;
}