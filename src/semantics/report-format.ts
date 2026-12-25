/**
 * findings 的文本导出（A7）。
 *
 * 一期只保留这一种导出格式（A7 的"聚合契约"半条随 Star 延后，D29）：
 *   `path:line:code:message`
 * 也就是 GitHub/GitLab PR 行内评论可以直接吃的一行一条 —— 评审承载外包给 Git PR（D13）。
 *
 * 纪律：
 *   · **纯函数**：无时钟、无随机、不读环境变量（A1）。同一 findings → 同一字节。
 *   · **确定性排序**：导出前一律按 `severity → code → path → line → column` 重排，
 *     调用方给什么顺序都不影响输出（`compareFindings` 是全局唯一排序键）。
 *   · 格式一旦进 golden 就不要再改（tests/semantics/golden/pr-comments.txt）：
 *     CODEOWNERS 派单、CI 注释、Agent 回喂循环都按 `path:line:code:` 做正则解析。
 */
import type { Finding } from "../dsl/types.ts";
import { compareFindings } from "../dsl/types.ts";

/** 单条 finding → `path:line:code:message`（不含列号：PR 评论只需要行级定位） */
export function formatPrComment(f: Finding): string {
  return `${f.path}:${f.line}:${f.code}:${f.message}`;
}

/** 多条 findings → 每行一条，已排序；空输入给空串（不产出孤行） */
export function formatPrComments(findings: readonly Finding[]): string {
  return [...findings].sort(compareFindings).map(formatPrComment).join("\n");
}

/** 阻塞清单（门槛用）的文本，供 PR 评论正文/说明书第 11 节直接贴 */
export function formatBlocking(findings: readonly Finding[]): string {
  const blocking = findings.filter((f) => f.severity === "error");
  return formatPrComments(blocking);
}
