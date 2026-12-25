/**
 * 脚本共用的「模型入口」收集（verify:ddl / verify:determinism）。
 *
 * 为什么要抽出来：两个 verify 脚本都必须跑**同一组输入**，否则「DDL 在内存 DuckDB 跑通」
 * 和「DDL 双跑字节一致」覆盖的模型会不一致 —— 漏掉的模型在两个判据里都是静默通过。
 *
 * 入口 = 未被任何其它 `.dbml` `use * from` 引用的文件（M1 实测 F6：`use` 不传递，必须按闭包挂载）。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { resolveUse } from "../../src/dsl/parse.ts";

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
