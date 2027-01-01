/**
 * Studio 接线（M6）：`govio_reverse_source` 工具。
 *
 * 为什么用工具而不是新开一条 ws 消息：一律「工具 → 提案 → 用户 Apply」的 draft 纪律
 * 已经有现成路径（server/tools.ts），逆向产物只是**另一类**提案来源。工具**不写盘**，
 * 只把提议区文本 + 证据台账 + findings 交给 Agent，由它决定要不要逐表 upsert。
 *
 * 这里直接调 tool.execute（不经 pi 运行时，不需要模型/凭据），CLI 通道用 stub。
 */
import { strict as assert } from "node:assert";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { buildGovioTools } from "../../server/tools.ts";
import type { Project } from "../../server/project.ts";
import { nodeScriptRunner } from "../../src/reverse/cli.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const STUB = join(ROOT, "tests/fixtures/reverse/govio-cli-stub.mjs");

const project: Project = {
  dir: join(ROOT, "models/sample"),
  manifestPath: join(ROOT, "models/sample/model.yaml"),
  manifest: {
    name: "sample-3nf",
    version: "0.1.0",
    paradigm: "3nf",
    lifecycle_state: "draft",
    governance: {},
    inputs: { entry: "models/sample/main.dbml", materials: [], tds_source: null },
    checks: { mode: "default" },
    gate: { mode: "strict", block_on: ["error"], scorecard_thresholds: null },
    raw: {},
  },
  entry: "models/sample/main.dbml",
  manifestFindings: [],
};

function toolsWithStub(): ReturnType<typeof buildGovioTools> {
  return buildGovioTools({
    getProject: () => project,
    getDrafts: () => ({}),
    runCheck: () => ({ ok: true, findings: [], states: {}, anchors: { tables: {}, fields: {}, refs: [], ranges: {} }, summary: {} }),
    pushProposal: () => undefined,
    reverseRunner: () => nodeScriptRunner(STUB),
  });
}

type AnyTool = ReturnType<typeof buildGovioTools>[number];

async function runTool(tool: AnyTool, params: Record<string, unknown>): Promise<string> {
  const res = await (tool.execute as unknown as (id: string, p: Record<string, unknown>) => Promise<{ content: { type: string; text?: string }[] }>)(
    "call-1",
    params
  );
  return res.content.map((c) => c.text ?? "").join("\n");
}

describe("govio_reverse_source（Studio 逆向入口，只读、不写盘）", () => {
  it("工具已注册在同一份 govio 工具表里（Agent 白名单可引用）", () => {
    const names = toolsWithStub().map((t) => t.name);
    assert.ok(names.includes("govio_reverse_source"), names.join(","));
    assert.deepEqual(names.includes("write" as never), false);
  });

  it("成功路径：返回提议区 DSL + 证据台账 + pending 提议，且明确 FX 基数 unknown", async () => {
    const tool = toolsWithStub().find((t) => t.name === "govio_reverse_source")!;
    const text = await runTool(tool, { datasource: "shop", schema: "sales", tables: ["customers", "orders"] });
    assert.match(text, /逆向完成（提议区，未写盘）：2 表 \/ 1 关系 → models\/sample\/reverse-shop\.dbml/);
    assert.match(text, /证据台账（3 条）/);
    assert.match(text, /info_schema:fk:fk_orders_customer/);
    assert.match(text, /提议区（3 条 pending/);
    assert.match(text, /FK 基数一律 unknown/);
    assert.match(text, /Table "sales"\."customers"/);
    assert.match(text, /cardinality: 'unknown'/);
    assert.match(text, /类型归一改写 8 处/);
  });

  it("失败路径：数据源未登记 → 如实报 finding，不编造表", async () => {
    const tool = toolsWithStub().find((t) => t.name === "govio_reverse_source")!;
    const text = await runTool(tool, { datasource: "nope", tables: [] });
    assert.match(text, /逆向未完成/);
    assert.match(text, /CFG-071/);
    assert.doesNotMatch(text, /Table "/);
  });

  it("无工程时拒绝（工具不跨工程执行）", async () => {
    const tools = buildGovioTools({
      getProject: () => null,
      getDrafts: () => ({}),
      runCheck: () => ({ ok: true, findings: [], states: {}, anchors: { tables: {}, fields: {}, refs: [], ranges: {} }, summary: {} }),
      pushProposal: () => undefined,
      reverseRunner: () => nodeScriptRunner(STUB),
    });
    const text = await runTool(tools.find((t) => t.name === "govio_reverse_source")!, { datasource: "shop", tables: [] });
    assert.match(text, /当前没有打开的工程/);
  });

  it("支持传入 dialect=duckdb 与省略 tables", async () => {
    const tool = toolsWithStub().find((t) => t.name === "govio_reverse_source")!;
    const text = await runTool(tool, { datasource: "shop", schema: "sales", dialect: "duckdb" });
    assert.match(text, /逆向完成（提议区，未写盘）/);
  });
});
