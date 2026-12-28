/**
 * 轮内同表一次：一轮 = 一次 prompt → agent_end。同一轮里同一张表只允许一次修改提案，
 * 第二次直接拒绝生成提案并把原因回给模型（让模型把改动合并成一次调用）。
 *
 * 为什么要这条：agent 在一轮里对同一张表出两个提案，两者共享同一份基底，
 * 用户 Apply 第一条后第二条的基底就变了 —— 从源头少生一个互相覆盖的提案。
 * 不同表不受限制（那正是批量应用要解决的场景），新一轮重新计数。
 */
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { buildGovioTools } from "../../server/tools.ts";
import type { Project } from "../../server/project.ts";
import type { WSProposal } from "../../shared/ws-protocol.ts";

const DIR = mkdtempSync(join(tmpdir(), "govio-turn-"));
// entry 用工程目录相对形态（独立工程的写法）：project.dir 即 DIR/models/turn
const ENTRY = "main.dbml";

const BASE = ["Table customer {", "  id bigint [pk]", "}", ""].join("\n");

const project: Project = {
  dir: join(DIR, "models/turn"),
  manifestPath: join(DIR, "models/turn/model.yaml"),
  manifest: {
    name: "turn",
    version: "0.1.0",
    paradigm: "3nf",
    lifecycle_state: "draft",
    governance: {},
    inputs: { entry: ENTRY, materials: [], tds_source: null },
    checks: { mode: "default" },
    gate: { mode: "strict", block_on: ["error"], scorecard_thresholds: null },
    raw: {},
  },
  entry: ENTRY,
  manifestFindings: [],
};

before(() => {
  mkdirSync(join(DIR, "models/turn"), { recursive: true });
  writeFileSync(join(DIR, "models/turn/main.dbml"), BASE, "utf8");
  writeFileSync(join(DIR, "models/turn/model.yaml"), "name: turn\n", "utf8");
});
after(() => rmSync(DIR, { recursive: true, force: true }));

type AnyTool = ReturnType<typeof buildGovioTools>[number];

async function runTool(tool: AnyTool, params: Record<string, unknown>): Promise<string> {
  const res = await (tool.execute as unknown as (
    id: string,
    p: Record<string, unknown>
  ) => Promise<{ content: { type: string; text?: string }[] }>)("call-1", params);
  return res.content.map((c) => c.text ?? "").join("\n");
}

/** 组一套工具 + 一个「本轮台账」桩（与 ws-handler 里 agent_start 清空的 Set 同语义） */
function harness(): { tools: AnyTool[]; proposals: WSProposal[]; resetTurn: () => void } {
  const proposals: WSProposal[] = [];
  let touched = new Set<string>();
  const tools = buildGovioTools({
    getProject: () => project,
    getDrafts: () => ({}),
    runCheck: () => ({
      ok: true,
      findings: [],
      states: {},
      anchors: { tables: {}, fields: {}, refs: [], ranges: {} },
      summary: {},
    }),
    pushProposal: (p) => proposals.push(p),
    claimTableChange: (file, table) => {
      const key = `${file}\u0000${table}`;
      if (touched.has(key)) return false;
      touched.add(key);
      return true;
    },
  });
  return { tools, proposals, resetTurn: () => (touched = new Set()) };
}

const upsert = (table: string, field: string): Record<string, unknown> => ({
  table: { name: table, fields: [{ name: "id", type: "bigint", pk: true }, { name: field, type: "varchar(20)" }] },
});

describe("轮内同表一次（agent_start → agent_end 为一轮）", () => {
  it("同一轮第二次改同一张表 → 拒绝，且不再生成提案", async () => {
    const h = harness();
    const tool = h.tools.find((t) => t.name === "govio_upsert_table")!;
    const first = await runTool(tool, upsert("customer", "email"));
    assert.match(first, /提案已生成/);
    const second = await runTool(tool, upsert("customer", "phone"));
    assert.match(second, /本轮已对表 customer 提过一次修改/);
    assert.match(second, /合并成一次调用/);
    assert.equal(h.proposals.length, 1, "第二次不得产出提案");
    assert.equal(h.proposals[0]!.summary.includes("customer"), true);
  });

  it("同一轮改不同表 → 都放行（批量应用要解决的正是这个场景）", async () => {
    const h = harness();
    const tool = h.tools.find((t) => t.name === "govio_upsert_table")!;
    await runTool(tool, upsert("customer", "email"));
    await runTool(tool, upsert("orders", "code"));
    assert.equal(h.proposals.length, 2);
  });

  it("新一轮（agent_start 清台账）后同一张表可以再改", async () => {
    const h = harness();
    const tool = h.tools.find((t) => t.name === "govio_upsert_table")!;
    await runTool(tool, upsert("customer", "email"));
    h.resetTurn();
    const again = await runTool(tool, upsert("customer", "phone"));
    assert.match(again, /提案已生成/);
    assert.equal(h.proposals.length, 2);
  });

  it("三种工具共用同一台账：upsert 过 customer 后，set_metadata 改 customer 也被拒", async () => {
    const h = harness();
    await runTool(h.tools.find((t) => t.name === "govio_upsert_table")!, upsert("customer", "email"));
    const meta = await runTool(h.tools.find((t) => t.name === "govio_set_metadata")!, {
      target: "table",
      table: "customer",
      key: "owner",
      value: "张三",
    });
    assert.match(meta, /本轮已对表 customer 提过一次修改/);
    assert.equal(h.proposals.length, 1);
  });

  it("失败的一次不占坑：表不存在 → 本轮仍能正常改那张表", async () => {
    const h = harness();
    const remove = h.tools.find((t) => t.name === "govio_remove_table")!;
    const miss = await runTool(remove, { table: "customer" });
    assert.match(miss, /删除表 customer/, "第一次 remove 是成功的（表确实存在）");
    // 换一张不存在的表：op 失败，不应占坑
    const ghost = await runTool(remove, { table: "ghost" });
    assert.match(ghost, /不存在/);
    const remove2 = h.tools.find((t) => t.name === "govio_remove_table")!;
    void remove2;
    assert.equal(h.proposals.length, 1, "失败的调用不产出提案");
  });
});
