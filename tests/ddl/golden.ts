// DDL golden 快照工具（M4，A2 的 duckdb/trino 快照）。
// 与 tests/contracts/golden.mjs 同一套纪律（字节比对、CRLF 归一、UPDATE_GOLDEN=1 重生成），
// 但目录独立：A6 钉的是 @dbml/core 的上游行为，这里钉的是**自研 emitter**（D25）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "golden");
const UPDATE = process.env.UPDATE_GOLDEN === "1";
const lf = (s: string): string => s.replace(/\r\n/g, "\n");

/** 断言 actual 与 golden/<name> 字节一致 */
export function matchGolden(name: string, actual: string | unknown): { updated: boolean; path: string } {
  const file = join(DIR, name);
  const text = typeof actual === "string" ? actual : JSON.stringify(actual, null, 2) + "\n";
  if (UPDATE) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text, "utf8");
    return { updated: true, path: file };
  }
  if (!existsSync(file)) throw new Error(`golden 缺失: tests/ddl/golden/${name}（首次生成用 UPDATE_GOLDEN=1）`);
  const expected = lf(readFileSync(file, "utf8"));
  const actualText = lf(text);
  if (expected !== actualText) {
    const lines = actualText.split("\n");
    const at = expected.split("\n").findIndex((line: string, i: number) => line !== lines[i]);
    throw new Error(
      `golden 不匹配: tests/ddl/golden/${name}（首个差异在第 ${at + 1} 行）\n` +
        `--- expected ---\n${expected.split("\n").slice(Math.max(0, at - 2), at + 4).join("\n")}\n` +
        `--- actual ---\n${lines.slice(Math.max(0, at - 2), at + 4).join("\n")}`
    );
  }
  return { updated: false, path: file };
}

export const goldenDir = DIR;
