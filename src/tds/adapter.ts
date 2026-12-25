/**
 * 外部输入 stub adapter（M3 · D28 / D33 / R17）。
 *
 * 三条硬纪律（与清单 §0 的降级契约一致）：
 *   1. **async + 缓存**：一次运行里同一 key 只拉一次；后续命中缓存（`cacheHit: true`）。
 *   2. **不抛、不重试、不阻断**：loader 抛错或返回 null → `status: "unavailable"` +
 *      `error`，调用方据此把相关判据降 `unknown`（不猜、不报错阻塞）。
 *   3. **拉取时间只来自数据源**：adapter 自己**不读时钟**（A1）。stub 从 JSON 内容里读
 *      `fetched_at`；M7 的真实 adapter 在那一步显式写入并标注。
 *
 * M7 接真数据时只换 `load`（SQL adapter 经 govio-cli 只读拉取，CSV adapter 走 R18 降级），
 * 规则与说明书一行不改（D33：下游只认标准结构）。
 */
import { readFileSync } from "node:fs";
import type { ExternalResult, GraphSnapshot, TdsSnapshot } from "./types.ts";

export interface SnapshotSource<T> {
  /** 数据源标识（缓存键；同一运行里同源只拉一次） */
  key: string;
  /** 拉取函数：返回 snapshot，或 null 表示不可用；抛错也按不可用处理 */
  load: () => Promise<T | null>;
}

export interface SnapshotAdapter<T> {
  get(): Promise<ExternalResult<T>>;
  /** 已缓存的回执（同步；编辑器里没有 await 也能拿到上次结果） */
  peek(): ExternalResult<T> | undefined;
}

/**
 * 建一个快照 adapter。失败结果同样进缓存（**不重试**：一次校验里同一个不可达数据源
 * 只提示一次，避免 30 条规则各显一遍同样的网络错误）。
 */
export function createSnapshotAdapter<T>(source: SnapshotSource<T>): SnapshotAdapter<T> {
  let cached: ExternalResult<T> | undefined;
  let inflight: Promise<ExternalResult<T>> | undefined;

  const run = async (): Promise<ExternalResult<T>> => {
    try {
      const snapshot = await source.load();
      if (snapshot === null) return { status: "unavailable", error: `${source.key} 不可用（loader 返回 null）`, cacheHit: false };
      const fetched_at = (snapshot as { fetched_at?: string }).fetched_at;
      return { status: "ok", snapshot, ...(fetched_at !== undefined ? { fetched_at } : {}), cacheHit: false };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return { status: "unavailable", error: `${source.key} 拉取失败：${message}（不重试、不阻断，相关判据降 unknown）`, cacheHit: false };
    }
  };

  return {
    async get(): Promise<ExternalResult<T>> {
      if (cached !== undefined) return { ...cached, cacheHit: true };
      inflight ??= run().then((r) => {
        cached = r;
        inflight = undefined;
        return r;
      });
      return await inflight;
    },
    peek: () => cached,
  };
}

/** 不可用的回执（规则在缺输入时直接用它，不必构造 adapter） */
export function unavailable<T>(reason: string): ExternalResult<T> {
  return { status: "unavailable", error: reason, cacheHit: false };
}

/** 从 JSON 文件读快照（fixtures / CSV adapter 降级路径用；失败 = 不可用，不抛） */
export function fileSnapshotSource<T>(path: string, key = path): SnapshotSource<T> {
  return {
    key,
    load: async () => {
      try {
        const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
        return parsed !== null && typeof parsed === "object" ? (parsed as T) : null;
      } catch {
        return null;
      }
    },
  };
}

export const createTdsAdapter = (source: SnapshotSource<TdsSnapshot>): SnapshotAdapter<TdsSnapshot> =>
  createSnapshotAdapter(source);

export const createGraphAdapter = (source: SnapshotSource<GraphSnapshot>): SnapshotAdapter<GraphSnapshot> =>
  createSnapshotAdapter(source);
