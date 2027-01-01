/**
 * 脚本共用的「模型入口」收集（verify:ddl / verify:determinism）。
 *
 * 为什么要抽出来：两个 verify 脚本都必须跑**同一组输入**，否则「DDL 在内存 DuckDB 跑通」
 * 和「DDL 双跑字节一致」覆盖的模型会不一致 —— 漏掉的模型在两个判据里都是静默通过。
 *
 * 入口 = 未被任何其它 `.dbml` `use * from` 引用的文件（M1 实测 F6：`use` 不传递，必须按闭包挂载）。
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { resolveUse } from "../../src/dsl/parse.ts";
import { DIALECTS } from "../../src/ddl/dialects.ts";
import type { Dialect } from "../../src/ddl/dialects.ts";
import { loadManifest } from "../../src/project/manifest.ts";

/** 路径归一：Windows 反斜杠 → `/`（确定性纪律：输出与平台无关） */
export const normPath = (p: string): string => p.split("\\").join("/");

/** 相对 cwd 的路径（脚本输出用） */
export const relPath = (p: string): string => normPath(relative(process.cwd(), p));

const USE_RE = /^\s*use\s+\*\s+from\s+['"]([^'"]+)['"]/gm;

/** 递归收集目录下所有 .dbml（读取顺序已排序 —— 确定性纪律） */
export function collectDbml(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...collectDbml(full));
    else if (name.endsWith(".dbml")) out.push(full);
  }
  return out;
}

/** 目录下的 DSL 工程：入口文件 + 全部文件 + 被 import 的文件集合 */
export function entryFiles(root: string): { entries: string[]; all: string[]; imported: Set<string> } {
  const all = collectDbml(root).map(relPath);
  const imported = new Set<string>();
  for (const f of all) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(USE_RE)) {
      const spec = m[1];
      if (!spec) continue; // 捕获组可能为 undefined（noUncheckedIndexedAccess）
      imported.add(resolveUse(f, spec));
    }
  }
  const entries = all.filter((f) => !imported.has(f)).sort();
  return { entries, all, imported };
}

/** 一个入口要按哪些方言校验（model.yaml 的 `targets`，可多选） */
export interface TargetResolution {
  /** 实际要校验的方言（固定顺序、已去重）；未声明 = 全部支持方言 */
  dialects: Dialect[];
  /** model.yaml 是否显式声明了 targets */
  declared: boolean;
  /** 找到的工程清单路径（夹具这类单文件工程没有清单） */
  manifestPath?: string;
  /**
   * 清单有 error 时的说明（含 targets 写错，如 `[postgre]`）。
   * 此时 dialects 退回全部方言 —— 调用方**必须**把这条报出来：静默退回会把
   * 「方言名写错」伪装成一堆 trino/duckdb 校验失败，指错方向。
   */
  manifestError?: string;
}

/**
 * 从入口文件向上找工程清单，**只在 `models/` 树内**：工程目录就是 `models/<slug>/`，
 * 不会也不该继承仓库根的某个 model.yaml。
 */
function findProjectManifest(entry: string): string | null {
  let dir = dirname(resolve(entry));
  for (;;) {
    const probe = join(dir, "model.yaml");
    if (existsSync(probe)) return probe;
    const parent = dirname(dir);
    if (parent === dir || basename(dir) === "models") return null;
    dir = parent;
  }
}

/**
 * 入口文件 → 要校验的目标方言。
 *
 *   · `models/` 的工程入口（closure=true）→ 读该工程 model.yaml 的 `targets`；
 *   · 夹具这类单文件工程（closure=false）→ 没有清单，视为**未声明**；
 *   · 未声明 → 全部支持方言（DIALECTS 五方言），与加这个字段之前的行为一致。
 */
export function resolveTargets(entry: string, closure: boolean): TargetResolution {
  const all = [...DIALECTS];
  if (!closure) return { dialects: all, declared: false };

  const manifestPath = findProjectManifest(entry);
  if (manifestPath === null) return { dialects: all, declared: false };

  const loaded = loadManifest(manifestPath);
  const errors = loaded.findings.filter((f) => f.severity === "error");
  if (!loaded.manifest) {
    return {
      dialects: all,
      declared: false,
      manifestPath: relPath(manifestPath),
      manifestError:
        errors.length > 0
          ? errors.map((f) => `${f.code} ${f.message}`).join("；")
          : "清单加载失败（未给出 error 原因）",
    };
  }

  const targets = loaded.manifest.targets;
  if (targets === undefined) return { dialects: all, declared: false, manifestPath: relPath(manifestPath) };
  // 去重 + 固定顺序：用户写 [trino, duckdb, trino] 也只按 DIALECTS 顺序各校验一次
  const picked = DIALECTS.filter((d) => targets.includes(d));
  return { dialects: [...picked], declared: true, manifestPath: relPath(manifestPath) };
}
