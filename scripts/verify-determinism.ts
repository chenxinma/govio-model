/**
 * verify:determinism —— A1「同一 DSL 两次导出字节一致」的可执行判据（路线图 §6.2）。
 *
 * 做法：找出 models/ 下所有**入口文件**（未被任何其它 .dbml `use * from` 引用的），
 * 对每个入口按其 `use` 闭包挂载全部源文件，跑 N 轮 parse + export，逐字节比对。
 * 任何一轮不一致 → 退出码 1，并打印首个差异位置。
 *
 * **M4 起覆盖五方言**（D25）：json（@dbml/core）+ postgres/mysql/oracle（DBML 原生，
 * 经 `emitDdl` 做 F4 的 definition→note 映射）+ duckdb/trino（emit-from-model 自研）。
 * 为什么不再直接调 `ModelExporter`：M4 的对外出口是 `emitDdl`（统一门面），
 * 双跑必须守**用户真正拿到的那份文本**，而不是它下面的一层调用。
 *
 * 为什么必须走闭包挂载（M1 实测 F6）：`use * from` **不传递**，单文件挂载会让
 * `models/sample/order.dbml` 这类跨域引用直接报 code 4001「Failed to resolve the
 * non-existent file」——旧版脚本就是这么崩的。
 *
 * 用法：node scripts/verify-determinism.ts [--runs 5] [--root models]
 */
import { ModelExporter } from "@dbml/core";
import { collectSources, parseModel } from "../src/dsl/parse.ts";
import type { ParsedModel } from "../src/dsl/parse.ts";
import { emitDdl } from "../src/ddl/index.ts";
import { DIALECTS } from "../src/ddl/dialects.ts";
import { entryFiles } from "./lib/entries.ts";

const argv = process.argv.slice(2);
const argOf = (name: string, dflt: string): string => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return dflt;
  const v = argv[i + 1];
  return v === undefined ? dflt : v;
};
const RUNS = Number(argOf("runs", "5"));
const ROOT = argOf("root", "models");

/** 导出一种产物：json 走原生 JSON 导出，其余五方言走统一门面（含 F4 映射） */
function exportOnce(parsed: ParsedModel, kind: string): string {
  if (kind === "json") return ModelExporter.export(parsed.database!, "json", { isNormalized: false } as never) as string;
  return emitDdl(parsed, kind as (typeof DIALECTS)[number]).text;
}

function firstDiff(a: string, b: string): { at: number; a: string; b: string } {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++)
    if (a[i] !== b[i]) return { at: i, a: a.slice(Math.max(0, i - 40), i + 40), b: b.slice(Math.max(0, i - 40), i + 40) };
  return { at: n, a: "<eof>", b: "<eof>" };
}

const KINDS = ["json", ...DIALECTS] as const;
const { entries, all, imported } = entryFiles(ROOT);

if (all.length === 0) {
  console.error(`✗ ${ROOT}/ 下没有 .dbml 文件`);
  process.exit(1);
}

let comparisons = 0;
const failures: string[] = [];
const t0 = performance.now();

for (const entry of entries) {
  const sources = collectSources(entry);
  const parsed = parseModel(sources, entry);

  if (!parsed.ok || !parsed.database || !parsed.json) {
    failures.push(`${entry} 解析失败，无法做确定性比对：` +
      parsed.findings.map((f) => `${f.code} ${f.path}:${f.line}:${f.column} ${f.message}`).join(" / "));
    continue;
  }

  console.log(`  · ${entry}  ← 闭包 ${sources.length} 文件（${sources.map((s) => s.path.split("/").pop()).join(", ")}）`);

  for (const kind of KINDS) {
    let baseline: string | null = null;
    for (let run = 0; run < RUNS; run++) {
      // 每轮都重新 parse：既测导出确定性，也测解析确定性
      const fresh = parseModel(sources, entry);
      if (!fresh.ok || !fresh.database) {
        failures.push(`${entry} [${kind}] 第 ${run} 轮重新解析失败：` +
          fresh.findings.map((f) => `${f.code} ${f.path}:${f.line} ${f.message}`).join(" / "));
        break;
      }
      const text = exportOnce(fresh, kind);
      if (baseline === null) baseline = text;
      comparisons++;
      if (text !== baseline) {
        const d = firstDiff(baseline, text);
        failures.push(`${entry} [${kind}] 第 ${run} 轮字节不一致（偏移 ${d.at}）\n    基准: ${JSON.stringify(d.a)}\n    本次: ${JSON.stringify(d.b)}`);
        break;
      }
    }
  }
}

const ms = performance.now() - t0;
console.log(`\nverify:determinism — ${entries.length} 个入口 × ${KINDS.length} 种导出（json + 五方言）× ${RUNS} 轮 = ${comparisons} 次比对，${ms.toFixed(0)}ms`);
console.log(`  （${ROOT}/ 下共 ${all.length} 个 .dbml，其中 ${imported.size} 个是被 import 的依赖，不作为入口重复跑）`);

if (failures.length > 0) {
  console.error(`\n✗ ${failures.length} 处失败：`);
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log("✓ 七种导出全部字节一致（A1：json + postgres/mysql/oracle/duckdb/trino；另一半「12 节说明书」在 M5）");
