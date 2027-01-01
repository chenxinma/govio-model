/**
 * 提案应用：过期判定（版本链）+ 单条重放 + 批量应用。
 *
 * 核心回归是用户实测的那条：agent 一轮里对多张表各出一个提案（共享同一份旧基底），
 * 逐条 Apply 时第二条曾被判「已过期」。现在同一批/同一链上的提案必须都能应用，
 * 而**外部改动**（用户手改 buffer）仍必须拦住 —— 这两条一起断言，防修一个坏一个。
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { DslOp } from "../../src/dsl/render.ts";
import type { WSProposal } from "../../shared/ws-protocol.ts";
import {
  applyOneProposal,
  applyProposalBatch,
  staleVerdict,
  STALE_MESSAGE,
} from "../../web/src/proposal-apply.ts";

const BASE = ["Table customer {", "  id bigint [pk]", "  name varchar(50)", "}", ""].join("\n");

/** 造一条 upsert_table 提案：base = 提案时的全文，change = 结构化变更 */
function proposal(id: string, base: string, tableName: string, extraField: string): WSProposal {
  const op: DslOp = {
    kind: "upsert_table",
    table: {
      name: tableName,
      fields: [
        { name: "id", type: "bigint", pk: true },
        { name: extraField, type: "varchar(50)" },
      ],
    },
  };
  return {
    id,
    tool: "govio_upsert_table",
    op: "update",
    path: "models/sample/main.dbml",
    baseHash: "unused",
    baseText: base,
    newText: `${base}// ${id} 的整篇结果（重放时不应被直接使用）\n`,
    change: op,
    block: "",
    findings: [],
    summary: `${tableName} + ${extraField}`,
  };
}

/** 三条同基底、改不同表的提案（用户实测的场景） */
function threeProposals(): WSProposal[] {
  return [
    proposal("p1", BASE, "customer", "email"),
    proposal("p2", BASE, "orders", "code"),
    proposal("p3", BASE, "product", "sku"),
  ];
}

const TEXTS = { "models/sample/main.dbml": BASE };

test("staleVerdict：基底==当前 → fresh；外部改动 → stale", () => {
  assert.equal(staleVerdict(BASE, BASE, []), "fresh");
  assert.equal(staleVerdict(BASE, `${BASE}// 用户手改\n`, []), "stale");
  // 基底缺省（旧服务端）：维持原行为，不拦
  assert.equal(staleVerdict(undefined, `${BASE}// 任意\n`, []), "fresh");
});

test("链式：第一条 Apply 后，同基底的第二条仍可应用（用户实测的过期误伤）", () => {
  const [p1, p2] = threeProposals();
  const r1 = applyOneProposal(p1!, BASE, []);
  assert.ok(r1.ok, r1.ok ? "" : r1.message);
  assert.notEqual(r1.text, BASE, "第一条确实改了文本");

  // 旧实现在这里判 stale（baseText !== 当前 buffer）
  const r2 = applyOneProposal(p2!, r1.text, r1.chain);
  assert.ok(r2.ok, r2.ok ? "" : r2.message);
  assert.match(r2.text, /Table orders \{/, "第二条的结构化变更在当前文本上重放了");
  assert.match(r2.text, /email/, "第一条的结果没被第二条抹掉");
});

test("外部改动仍然拦得住：Apply 后用户手改，同基底提案必须报过期", () => {
  const [p1, p2] = threeProposals();
  const r1 = applyOneProposal(p1!, BASE, []);
  assert.ok(r1.ok);
  const handEdited = `${r1.text}// 我手动加了一行\n`;
  const r2 = applyOneProposal(p2!, handEdited, r1.chain);
  assert.equal(r2.ok, false);
  assert.equal(r2.ok === false && r2.message, STALE_MESSAGE);
});

test("链断了之后重新提案（基底==当前文本）照样能应用，并重开一条新链", () => {
  const [p1] = threeProposals();
  const r1 = applyOneProposal(p1!, BASE, []);
  assert.ok(r1.ok);
  const handEdited = `${r1.text}// 我手动加了一行\n`;
  // agent 基于手改后的新文本重新提案 → fresh
  const fresh = proposal("p4", handEdited, "orders", "code");
  const r2 = applyOneProposal(fresh, handEdited, r1.chain);
  assert.ok(r2.ok, r2.ok ? "" : r2.message);
  assert.equal(r2.chain[0], handEdited, "新链从当前文本起算，不接旧链");
});

test("无 change 的旧提案：基底没变可整篇写；基底已变则拒绝（否则抹掉中间几次 Apply）", () => {
  const legacy: WSProposal = { ...proposal("legacy", BASE, "orders", "code") };
  delete (legacy as { change?: DslOp }).change;
  const r = applyOneProposal(legacy, BASE, []);
  assert.ok(r.ok && r.text === legacy.newText);

  const [p1] = threeProposals();
  const r1 = applyOneProposal(p1!, BASE, []);
  assert.ok(r1.ok);
  const r2 = applyOneProposal(legacy, r1.text, r1.chain);
  assert.equal(r2.ok, false);
  assert.equal(r2.ok === false && r2.reason, "no-change");
});

test("批量应用：三条同基底不同表一次全中，且互不覆盖", () => {
  const out = applyProposalBatch(threeProposals(), TEXTS, {});
  assert.deepEqual(out.items.map((i) => i.status), ["applied", "applied", "applied"]);
  const text = out.texts["models/sample/main.dbml"]!;
  for (const t of ["customer", "orders", "product"]) assert.match(text, new RegExp(`Table ${t} \\{`), t);
  assert.match(text, /email/);
  assert.match(text, /code/);
  assert.match(text, /sku/);
  assert.equal(out.chains["models/sample/main.dbml"]!.length, 4, "起点 + 三次 Apply");
});

test("批量应用：中途某条过期只标记自己，其余照常应用", () => {
  const [p1, p2] = threeProposals();
  const stale = proposal("p9", `${BASE}// 另一份基底\n`, "ghost", "x");
  const out = applyProposalBatch([p1!, stale, p2!], TEXTS, {});
  assert.deepEqual(out.items.map((i) => i.status), ["applied", "stale", "applied"]);
  assert.equal(out.items[1]!.message, STALE_MESSAGE);
  assert.match(out.texts["models/sample/main.dbml"]!, /Table orders \{/);
});

test("批量应用：目标文件不在闭包内 → failed，不凭空建文件", () => {
  const p = { ...proposal("px", BASE, "t", "f"), path: "models/sample/ghost.dbml" };
  const out = applyProposalBatch([p], TEXTS, {});
  assert.equal(out.items[0]!.status, "failed");
  assert.deepEqual(out.texts, {});
});

test("批量应用：续用已有链（分两次点「应用全部」也能接上）", () => {
  const [p1, p2, p3] = threeProposals();
  const first = applyProposalBatch([p1!, p2!], TEXTS, {});
  const path = "models/sample/main.dbml";
  const second = applyProposalBatch([p3!], { [path]: first.texts[path]! }, first.chains);
  assert.deepEqual(second.items.map((i) => i.status), ["applied"]);
  assert.match(second.texts[path]!, /Table product \{/);
});

test("复合 Ref 的 upsert_refs 提案在目标文件重放，不退回 main.dbml", () => {
  const path = "models/sample/detail.dbml";
  const current = "Table detail {\n  a bigint\n  b bigint\n}\n";
  const p: WSProposal = {
    ...proposal("composite", current, "detail", "unused"),
    path,
    change: {
      kind: "upsert_refs",
      uses: ["./header.dbml"],
      refs: [{
        from: { table: "detail", fields: ["a", "b"] },
        to: { table: "header", fields: ["a", "c"] },
        relation: ">",
      }],
    },
  };
  const result = applyOneProposal(p, current, []);
  assert.ok(result.ok);
  assert.match(result.text, /use \* from '\.\/header\.dbml'/);
  assert.match(result.text, /Ref: detail\.\(a, b\) > header\.\(a, c\)/);
});
