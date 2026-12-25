/**
 * findings 文本导出 golden（A7）。
 *
 * A7 一期只剩这一条判据：**findings 可导出 `path:line:code:message` PR 评论格式（golden file）**。
 * 所以这里刻意用 golden 文件而不是内联字符串 —— 格式一旦变了，PR 评论的解析方
 * （CODEOWNERS 派单脚本、CI 注释、Agent 回喂循环）会静默失效，必须靠字面比对拦住。
 *
 * 更新方式（改格式时必须连带改文档与解析方）：UPDATE_GOLDEN=1 node --test tests/semantics/report-format.test.ts
 */
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import type { Finding } from "../../src/dsl/types.ts";
import { formatBlocking, formatPrComment, formatPrComments } from "../../src/semantics/report-format.ts";
import { toPrComments } from "../../src/semantics/engine.ts";

const GOLDEN = fileURLToPath(new URL("./golden/pr-comments.txt", import.meta.url));

/** 故意打乱顺序 + 混入四态，验证导出前会按 severity → code → path → line → column 重排 */
const FINDINGS: Finding[] = [
  { code: "N3-005", severity: "error", path: "models/order/source.dbml", line: 31, column: 1, message: "FK 悬空：表 customer 在模型中不存在", source: "rule" },
  { code: "GL-002", severity: "warn", path: "models/crm/source.dbml", line: 9, column: 3, message: "customer.name 缺定义（definition）", source: "rule" },
  { code: "N3-003", severity: "error", path: "models/crm/source.dbml", line: 9, column: 3, message: "表 \"customer\" 存在传递依赖：city>region", source: "rule" },
  { code: "CM-005", severity: "info", path: "models/crm/source.dbml", line: 4, column: 1, message: "列名 \"code\" 跨 2 个主题域含义不同，但已分别挂 term_id 完成消歧", source: "rule" },
  { code: "N3-014", severity: "unknown", path: "models/crm/source.dbml", line: 4, column: 1, message: "表 \"customer\" 有 3 个非键属性但未声明 dependencies", source: "rule" },
  { code: "N3-003", severity: "error", path: "models/crm/source.dbml", line: 9, column: 2, message: "同表同码不同列（column 排序在后）", source: "rule" },
  { code: "DSL-3022", severity: "error", path: "models/crm/source.dbml", line: 2, column: 5, message: "Invalid edge", source: "syntax" },
];

describe("PR 评论格式（A7 golden）", () => {
  it("导出 `path:line:code:message`，一行一条，已按全局排序键重排（golden）", () => {
    const actual = formatPrComments(FINDINGS);
    if (process.env.UPDATE_GOLDEN === "1" || !existsSync(GOLDEN)) {
      mkdirSync(dirname(GOLDEN), { recursive: true });
      writeFileSync(GOLDEN, actual + "\n", "utf8");
    }
    assert.equal(actual, readFileSync(GOLDEN, "utf8").replace(/\r\n/g, "\n").replace(/\n$/, ""));
  });

  it("每条都符合 path:line:code:message 的正则（解析方可以照此写）", () => {
    for (const line of formatPrComments(FINDINGS).split("\n"))
      assert.match(line, /^[^\s:]+:\d+:[A-Z][A-Z0-9]{1,3}-\d{3,4}:.+$/, line);
  });

  it("单条格式化是纯函数：同输入同输出，且不依赖列号", () => {
    const f = FINDINGS[2]!;
    assert.equal(formatPrComment(f), "models/crm/source.dbml:9:N3-003:表 \"customer\" 存在传递依赖：city>region");
    assert.equal(formatPrComment(f), formatPrComment({ ...f, column: 99 }));
  });

  it("空输入给空串（不产出孤行），排序与输入顺序无关（A1 确定性）", () => {
    assert.equal(formatPrComments([]), "");
    assert.equal(formatPrComments([...FINDINGS].reverse()), formatPrComments(FINDINGS));
    assert.equal(formatPrComments(FINDINGS), formatPrComments(FINDINGS));
  });

  it("阻塞清单只含 error（门槛口径：一期唯一门槛 = error > 0 不得定稿）", () => {
    const lines = formatBlocking(FINDINGS).split("\n");
    assert.equal(lines.length, 4); // DSL-3022 + N3-003 ×2 + N3-005
    assert.ok(lines.some((l) => l.includes(":N3-005:")));
    assert.ok(lines.some((l) => l.includes(":DSL-3022:")));
    assert.ok(lines.every((l) => !l.includes(":GL-002:") && !l.includes(":CM-005:") && !l.includes(":N3-014:")));
  });

  it("engine.toPrComments 与 report-format 是同一份格式（不许两处各写一套）", () => {
    assert.equal(toPrComments(FINDINGS), formatPrComments(FINDINGS));
  });
});
