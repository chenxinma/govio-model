import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Value } from "typebox/value";
import { buildGovioTools } from "../../server/tools.ts";
import type { Project } from "../../server/project.ts";
import type { WSProposal } from "../../shared/ws-protocol.ts";

interface Fixture {
  root: string;
  project: Project;
}

function fixture(files: Record<string, string>): Fixture {
  const root = mkdtempSync(join(tmpdir(), "govio-model-targets-"));
  const dir = join(root, "model");
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, "utf8");
  writeFileSync(join(dir, "model.yaml"), "name: p\nversion: 1\nparadigm: 3nf\ninputs:\n  entry: main.dbml\n", "utf8");
  const project: Project = {
    dir,
    manifestPath: join(dir, "model.yaml"),
    entry: "main.dbml",
    manifest: {
      name: "p",
      version: "1",
      paradigm: "3nf",
      lifecycle_state: "draft",
      governance: {},
      inputs: { entry: "main.dbml", materials: [], tds_source: null },
      checks: { mode: "default" },
      gate: { mode: "strict", block_on: ["error"], scorecard_thresholds: null },
      raw: {},
    },
    manifestFindings: [],
  };
  return { root, project };
}

function harness(project: Project, drafts: Record<string, string> = {}): {
  upsert: ReturnType<typeof buildGovioTools>[number];
  proposals: WSProposal[];
} {
  const proposals: WSProposal[] = [];
  const tools = buildGovioTools({
    getProject: () => project,
    getDrafts: () => drafts,
    runCheck: () => ({
      ok: true,
      findings: [],
      states: {},
      anchors: { tables: {}, fields: {}, refs: [], ranges: {} },
      summary: {},
    }),
    pushProposal: (proposal) => proposals.push(proposal),
  });
  return { upsert: tools.find((tool) => tool.name === "govio_upsert_table")!, proposals };
}

async function run(tool: ReturnType<typeof buildGovioTools>[number], params: Record<string, unknown>): Promise<string> {
  const result = await (tool.execute as unknown as (
    id: string,
    args: Record<string, unknown>
  ) => Promise<{ content: { text?: string }[] }>)("call", params);
  return result.content.map((part) => part.text ?? "").join("\n");
}

const BASE = {
  "main.dbml": "use * from './detail.dbml'\nuse * from './header.dbml'\n",
  "detail.dbml": "use * from './header.dbml'\nTable detail {\n  id bigint\n  header_id bigint\n}\n",
  "header.dbml": "Table header {\n  id bigint\n}\n",
};

test("已有表自动写回实际定义文件，省略 file 也不追加到 main.dbml", async () => {
  const f = fixture(BASE);
  try {
    const h = harness(f.project);
    await run(h.upsert, { table: { name: "detail", fields: [{ name: "id", type: "bigint", pk: true }] } });
    assert.equal(h.proposals.length, 1);
    assert.equal(h.proposals[0]!.path, "detail.dbml");
    assert.match(h.proposals[0]!.newText, /Table detail/);
    assert.match(h.proposals[0]!.baseText ?? "", /Table detail/);
    assert.ok(!h.proposals.some((p) => p.path === "main.dbml"));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("显式 file 与已有表定义冲突时拒绝，不在 main 生成重复表", async () => {
  const f = fixture(BASE);
  try {
    const h = harness(f.project);
    const text = await run(h.upsert, { file: "main.dbml", table: { name: "detail", fields: [{ name: "id", type: "bigint" }] } });
    assert.match(text, /定义在 detail\.dbml/);
    assert.equal(h.proposals.length, 0);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("跨域 Ref 按 FK 端点分文件：> 左端所属，不写 main 且补直接 use", async () => {
  const f = fixture({
    "main.dbml": "use * from './detail.dbml'\nuse * from './header.dbml'\n",
    "detail.dbml": "Table detail {\n  id bigint\n  header_id bigint\n}\n",
    "header.dbml": "Table header {\n  id bigint\n}\n",
  });
  try {
    const h = harness(f.project);
    await run(h.upsert, {
      table: { name: "header", fields: [{ name: "id", type: "bigint", pk: true }] },
      refs: [{ from: { table: "detail", field: "header_id" }, to: { table: "header", field: "id" }, relation: ">" }],
    });
    assert.deepEqual(h.proposals.map((p) => p.path).sort(), ["detail.dbml", "header.dbml"]);
    const ref = h.proposals.find((p) => p.path === "detail.dbml")!;
    assert.match(ref.newText, /use \* from '\.\/header\.dbml'/);
    assert.match(ref.newText, /Ref: detail\.header_id > header\.id/);
    assert.doesNotMatch(h.proposals.find((p) => p.path === "header.dbml")!.newText, /Ref:/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("govio_upsert_table 参数 schema 接受复合 fields，且兼容单列 field", () => {
  const f = fixture(BASE);
  try {
    const h = harness(f.project);
    const common = { table: { name: "detail", fields: [{ name: "id", type: "bigint" }] } };
    assert.equal(Value.Check(h.upsert.parameters, {
      ...common,
      refs: [{
        from: { table: "detail", fields: ["id", "header_id"] },
        to: { table: "header", fields: ["id", "code"] },
        relation: ">",
      }],
    }), true);
    assert.equal(Value.Check(h.upsert.parameters, {
      ...common,
      refs: [{ from: { table: "detail", field: "header_id" }, to: { table: "header", field: "id" } }],
    }), true);
    assert.equal(Value.Check(h.upsert.parameters, {
      ...common,
      refs: [{ from: { table: "detail" }, to: { table: "header" } }],
    }), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("用户给出的四对五复合 Ref 可由 govio 工具按原文写入提案", async () => {
  const f = fixture({
    "main.dbml": "use * from './detail.dbml'\nuse * from './header.dbml'\n",
    "detail.dbml": "use * from './header.dbml'\nTable bill_revenue_detail {\n  bill_period varchar\n  comp_no varchar\n  org_code varchar\n  dept_no varchar\n}\n",
    "header.dbml": "Table bill_revenue_header {\n  bill_period varchar\n  src varchar\n  comp_no varchar\n  org_code varchar\n  dept_no varchar\n}\n",
  });
  try {
    const h = harness(f.project);
    await run(h.upsert, {
      table: {
        name: "bill_revenue_detail",
        fields: [
          { name: "bill_period", type: "varchar" }, { name: "comp_no", type: "varchar" },
          { name: "org_code", type: "varchar" }, { name: "dept_no", type: "varchar" },
        ],
      },
      refs: [{
        from: { table: "bill_revenue_detail", fields: ["bill_period", "comp_no", "org_code", "dept_no"] },
        to: { table: "bill_revenue_header", fields: ["bill_period", "src", "comp_no", "org_code", "dept_no"] },
        relation: ">",
      }],
    });
    const ref = h.proposals.find((p) => p.path === "detail.dbml")!;
    assert.match(ref.newText, /Ref: bill_revenue_detail\.\(bill_period, comp_no, org_code, dept_no\) > bill_revenue_header\.\(bill_period, src, comp_no, org_code, dept_no\)/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("schema 限定表与复合列按完整标识符渲染，单列接口仍兼容", async () => {
  const f = fixture({
    "main.dbml": "use * from './detail.dbml'\nuse * from './header.dbml'\n",
    "detail.dbml": "Table \"smu_dwd\".\"detail\" {\n  a bigint\n  b bigint\n}\n",
    "header.dbml": "Table \"smu_dwd\".\"header\" {\n  a bigint\n  c bigint\n}\n",
  });
  try {
    const h = harness(f.project);
    await run(h.upsert, {
      table: { name: "header", fields: [{ name: "a", type: "bigint" }, { name: "c", type: "bigint" }] },
      refs: [{
        from: { table: "detail", fields: ["a", "b"] },
        to: { table: "header", fields: ["a", "c"] },
        relation: ">",
      }],
    });
    const ref = h.proposals.find((p) => p.path === "detail.dbml")!;
    assert.match(ref.newText, /Ref: \"smu_dwd\"\.\"detail\"\.\(a, b\) > \"smu_dwd\"\.\"header\"\.\(a, c\)/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
