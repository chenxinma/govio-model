/** govio_check：只读评审工具（先拿真实 findings，再白话解释） */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadProject, projectSources } from "../../server/project.ts";
import { runCheck } from "../../server/check-bridge.ts";
import { buildGovioTools } from "../../server/tools.ts";
import type { WSProposal } from "../../shared/ws-protocol.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

type AnyTool = ReturnType<typeof buildGovioTools>[number];
async function runTool(tool: AnyTool, params: Record<string, unknown>): Promise<string> {
  const res = await (
    tool.execute as unknown as (id: string, p: Record<string, unknown>) => Promise<{
      content: { text?: string }[];
    }>
  )("call-1", params);
  return res.content.map((p) => p.text ?? "").join("\n");
}

describe("dev 绝对入口路径：提案 path 与客户端闭包 key 一致", () => {
  it("upsert 新表 / set_metadata / remove_table 的 proposal.path 都能在 ready.files 找到", async () => {
    const base = loadProject(join(ROOT, "models/sample"));
    const absEntry = resolve(ROOT, "models/sample/main.dbml").split("\\").join("/");
    const devProject = {
      ...base,
      entry: absEntry,
      manifest: { ...base.manifest, inputs: { ...base.manifest.inputs, entry: absEntry } },
    };
    const keys = new Set(projectSources(devProject).map((s) => s.path));
    const proposals: WSProposal[] = [];
    const drafts: Record<string, string> = {};
    const tools = buildGovioTools({
      getProject: () => devProject,
      getDrafts: () => drafts,
      runCheck: (d) => runCheck(devProject, d),
      pushProposal: (p) => proposals.push(p),
    });
    const tool = (name: string) => tools.find((t) => t.name === name)!;

    await runTool(tool("govio_upsert_table"), {
      file: "models/sample/crm.dbml",
      table: { name: "audit_demo", fields: [{ name: "id", type: "bigint", pk: true, definition: "主键" }], metadata: { definition: "演示表" } },
    });
    await runTool(tool("govio_set_metadata"), { target: "table", table: "customer", key: "definition", value: "客户" });
    await runTool(tool("govio_remove_table"), { table: "product_category" });

    assert.ok(proposals.length >= 3, `应生成 3 个提案，实际 ${proposals.length}`);
    for (const p of proposals) assert.ok(keys.has(p.path), `proposal.path=${p.path} 不在客户端闭包 keys 中`);
  });
});

describe("govio_check（只读评审工具）", () => {
  const project = loadProject(join(ROOT, "models/sample"));
  const proposals: WSProposal[] = [];
  const tools = buildGovioTools({
    getProject: () => project,
    getDrafts: () => ({}),
    runCheck: (drafts) => runCheck(project, drafts),
    pushProposal: (p) => proposals.push(p),
  });
  const tool = tools.find((t) => t.name === "govio_check")!;

  it("工具已注册，且不产生提案/不写盘", async () => {
    assert.ok(tool, "缺少 govio_check 工具");
    const text = await runTool(tool, { limit: 50 });
    assert.equal(proposals.length, 0, "只读工具不得产生提案");
    assert.match(text, /校验结果：解析通过/);
    assert.match(text, /必须修 2/);
  });

  it("check 结果路径与 ready files / manifest 路径一致（Windows 绝对入口不出现不可点 finding）", () => {
    const result = runCheck(project, {});
    const fileKeys = new Set(projectSources(project).map((s) => s.path));
    const dbmlPaths = result.findings.map((f) => f.path).filter((p) => p.endsWith(".dbml"));
    assert.ok(dbmlPaths.length > 0, "样例应有 DBML findings");
    for (const p of dbmlPaths) {
      assert.ok(!p.includes("\\"), `finding 路径含反斜杠：${p}`);
      assert.ok(fileKeys.has(p), `finding 路径 ${p} 不在 files keys 中：${[...fileKeys].join(", ")}`);
    }
    const manifestPaths = result.findings.map((f) => f.path).filter((p) => p.endsWith("model.yaml"));
    for (const p of manifestPaths) assert.ok(!p.includes("\\"), `manifest finding 路径含反斜杠：${p}`);
  });

  it("返回白话标题、问题、为什么、怎么改与示例", async () => {
    const text = await runTool(tool, { severity: "error" });
    assert.match(text, /N3-003/);
    assert.match(text, /传递依赖/);
    assert.match(text, /为什么/);
    assert.match(text, /怎么改/);
    assert.match(text, /示例/);
    assert.doesNotMatch(text, /\b[DR]\d{2}\b|§\s?\d+|降 unknown/, "不应把内部代号/机制词回给用户");
  });

  it("severity 过滤与 limit 生效", async () => {
    const text = await runTool(tool, { severity: "error", limit: 1 });
    assert.match(text, /显示 1 \/ 2 条/);
    assert.match(text, /还有 1 条未列出/);
    const none = await runTool(tool, { severity: "info", limit: 0 });
    assert.match(none, /提示|没有/);
  });

  it("Agent 工具白名单包含 govio_check（否则 pi 不会把它交给模型）", () => {
    const src = readFileSync(join(ROOT, "server/agent.ts"), "utf8");
    const line = src.split("\n").find((l) => l.includes("tools: [\"read\""));
    assert.ok(line, "找不到 tools 白名单");
    assert.match(line, /"govio_check"/);
  });

  it("无工程时拒绝并提示", async () => {
    const empty = buildGovioTools({
      getProject: () => null,
      getDrafts: () => ({}),
      runCheck: () => { throw new Error("should not run"); },
      pushProposal: () => undefined,
    }).find((t) => t.name === "govio_check")!;
    assert.match(await runTool(empty, {}), /当前没有打开的工程/);
  });
});
