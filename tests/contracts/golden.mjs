// golden 快照工具（A6 契约测试用）。
// 更新：UPDATE_GOLDEN=1 node --test tests/contracts/
// 比对为字节级；读入时统一 CRLF→LF，避免 git autocrlf 造成假失败。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "golden");
const UPDATE = process.env.UPDATE_GOLDEN === "1";
const lf = (s) => s.replace(/\r\n/g, "\n");

/**
 * 断言 actual 与 golden/<name> 字节一致。
 * @returns {{updated: boolean, path: string}}
 */
export function matchGolden(name, actual) {
  const file = join(DIR, name);
  const text = typeof actual === "string" ? actual : JSON.stringify(actual, null, 2) + "\n";
  if (UPDATE) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text, "utf8");
    return { updated: true, path: file };
  }
  if (!existsSync(file))
    throw new Error(`golden 缺失: ${name}（首次生成用 UPDATE_GOLDEN=1）`);
  const expected = lf(readFileSync(file, "utf8"));
  if (expected !== lf(text)) {
    const firstDiff = expected.split("\n").findIndex((l, i) => l !== lf(text).split("\n")[i]);
    throw new Error(
      `golden 不匹配: ${name}（首个差异在第 ${firstDiff + 1} 行）\n` +
        `--- expected ---\n${expected.split("\n").slice(Math.max(0, firstDiff - 2), firstDiff + 4).join("\n")}\n` +
        `--- actual ---\n${lf(text).split("\n").slice(Math.max(0, firstDiff - 2), firstDiff + 4).join("\n")}`
    );
  }
  return { updated: false, path: file };
}

export const goldenDir = DIR;
