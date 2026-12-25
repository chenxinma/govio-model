/**
 * src/tds/adapter.ts（M3）：外部输入的降级契约（D28）。
 *
 * 断言：成功回执带 snapshot 与数据源显式给的 fetched_at；第二次 get 命中缓存；
 * loader 抛错/返回 null → unavailable 且**不抛**、不重试；adapter 自己不产生时间。
 */
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createGraphAdapter, createSnapshotAdapter, createTdsAdapter, fileSnapshotSource, unavailable } from "../../src/tds/adapter.ts";
import type { GraphSnapshot, TdsSnapshot } from "../../src/tds/types.ts";

describe("snapshot adapter（async + 缓存 + 降级）", () => {
  it("成功：snapshot + fetched_at 来自数据源；第二次命中缓存（loader 只跑一次）", async () => {
    let calls = 0;
    const adapter = createSnapshotAdapter<TdsSnapshot>({
      key: "tds.stub",
      load: async () => {
        calls++;
        return { standards: [{ standard_id: "STD_A" }], fetched_at: "2026-12-20T00:00:00Z" };
      },
    });
    const first = await adapter.get();
    assert.equal(first.status, "ok");
    assert.equal(first.fetched_at, "2026-12-20T00:00:00Z");
    assert.equal(first.cacheHit, false);
    const second = await adapter.get();
    assert.equal(second.cacheHit, true);
    assert.equal(second.fetched_at, "2026-12-20T00:00:00Z");
    assert.equal(calls, 1);
    assert.equal(adapter.peek()!.status, "ok");
    assert.deepEqual(adapter.peek()!.snapshot, second.snapshot);
  });

  it("loader 抛错 → unavailable，不抛、不重试（第二次仍是缓存结果）", async () => {
    let calls = 0;
    const adapter = createSnapshotAdapter<TdsSnapshot>({
      key: "tds.down",
      load: async () => {
        calls++;
        throw new Error("connect timeout");
      },
    });
    const r = await adapter.get();
    assert.equal(r.status, "unavailable");
    assert.match(r.error ?? "", /connect timeout.*不重试/);
    const again = await adapter.get();
    assert.equal(again.status, "unavailable");
    assert.equal(again.cacheHit, true);
    assert.equal(calls, 1);
  });

  it("loader 返回 null → unavailable（数据源明确不可用）", async () => {
    const r = await createTdsAdapter({ key: "tds.null", load: async () => null }).get();
    assert.equal(r.status, "unavailable");
    assert.equal(r.snapshot, undefined);
  });

  it("adapter 不产生时间：无 fetched_at 的数据源 → 回执里没有 fetched_at", async () => {
    const r = await createGraphAdapter({ key: "graph.stub", load: async () => ({ cde: ["a.b"] }) }).get();
    assert.equal(r.status, "ok");
    assert.equal("fetched_at" in r, false);
  });

  it("fileSnapshotSource：好文件读快照，坏文件/缺文件 = 不可用（不抛）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "govio-tds-"));
    try {
      const good = join(dir, "tds.json");
      writeFileSync(good, JSON.stringify({ fetched_at: "2026-12-20T00:00:00Z", standards: [] }), "utf8");
      const ok = await createTdsAdapter(fileSnapshotSource<TdsSnapshot>(good)).get();
      assert.equal(ok.status, "ok");
      assert.equal(ok.fetched_at, "2026-12-20T00:00:00Z");

      const bad = join(dir, "bad.json");
      writeFileSync(bad, "{not json", "utf8");
      const broken = await createTdsAdapter(fileSnapshotSource<TdsSnapshot>(bad)).get();
      assert.equal(broken.status, "unavailable");

      const missing = await createGraphAdapter(fileSnapshotSource<GraphSnapshot>(join(dir, "nope.json"))).get();
      assert.equal(missing.status, "unavailable");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("unavailable() 助手给固定形状", () => {
    const r = unavailable<GraphSnapshot>("图谱不可达");
    assert.equal(r.status, "unavailable");
    assert.match(r.error ?? "", /图谱不可达/);
  });
});
