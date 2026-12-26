// model.yaml 保存契约（P1-a）：清单是工程真源，所以 save 对它有两条额外纪律 ——
//   1. **写盘前**必须 loadManifest 校验：非法清单返回 error（manifest 为 undefined），save 据此不落盘，
//      磁盘上保留上一份合法清单（否则工程直接起不来）；
//   2. **写盘后**必须 loadProject 重载：设置面板改的 paradigm / gate / targets 才会成为校验口径
//      （内存里的 manifest 不随磁盘自动更新）。
//
// 工程用 createProject 建在 `models/` 下（名字带 randomUUID 片段，防并行/残留冲突），finally 删目录，
// 不污染仓库真源。
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { describe, it } from "node:test";

import { createProject, loadProject } from "../../server/project.ts";
import { loadManifest } from "../../src/project/manifest.ts";

/** 在 models/ 下建临时工程（blank 入口，0 表），回调拿到绝对目录与清单路径，跑完删目录 */
function withTempProject(fn: (dir: string, manifestPath: string) => void): void {
  const project = createProject({
    name: `Manifest Save ${randomUUID().slice(0, 8)}`,
    entry: "main.dbml",
    source: { kind: "blank" },
  });
  try {
    fn(project.dir, project.manifestPath);
  } finally {
    rmSync(project.dir, { recursive: true, force: true });
  }
}

describe("model.yaml 保存前校验：非法清单报 error、不产出 manifest（save 据此不落盘）", () => {
  it("缺 paradigm → CFG-025 error", () => {
    withTempProject((_dir, manifestPath) => {
      writeFileSync(manifestPath, [
        "name: broken",
        'version: "1.0.0"',
        "",
        "inputs:",
        "  entry: main.dbml",
        "",
      ].join("\n"), "utf8");
      const checked = loadManifest(manifestPath);
      assert.equal(checked.manifest, undefined, "有 error 时不得产出 manifest（不猜默认档位）");
      const errs = checked.findings.filter((f) => f.severity === "error");
      assert.deepEqual(errs.map((f) => f.code), ["CFG-025"]);
      assert.match(errs[0]!.message, /paradigm/);
    });
  });

  it("YAML 语法错误 → CFG-021 error", () => {
    withTempProject((_dir, manifestPath) => {
      writeFileSync(manifestPath, "name: broken\n  bad indent: [\n", "utf8");
      const checked = loadManifest(manifestPath);
      assert.equal(checked.manifest, undefined);
      assert.ok(checked.findings.some((f) => f.code === "CFG-021" && f.severity === "error"));
    });
  });

  it("gate.mode 非法 → CFG-038 error（写盘前的门槛校验）", () => {
    withTempProject((_dir, manifestPath) => {
      const edited = readFileSync(manifestPath, "utf8").replace("  mode: strict", "  mode: loose");
      writeFileSync(manifestPath, edited, "utf8");
      const checked = loadManifest(manifestPath);
      assert.equal(checked.manifest, undefined);
      assert.ok(checked.findings.some((f) => f.code === "CFG-038" && f.severity === "error"));
    });
  });
});

describe("model.yaml 保存后重载：loadProject 读到新值（设置面板改动立即生效）", () => {
  it("targets: [trino] + gate.mode: reference_only 重载后生效", () => {
    withTempProject((dir, manifestPath) => {
      const before = loadProject(dir);
      assert.equal(before.manifest.targets, undefined, "新建工程不猜目标方言（PH 组据此降 unknown，D28）");
      assert.equal(before.manifest.gate.mode, "strict");

      const edited = readFileSync(manifestPath, "utf8")
        .replace("  mode: strict", "  mode: reference_only")
        .replace("checks: default", "checks: default\ntargets: [trino]");
      writeFileSync(manifestPath, edited, "utf8");
      assert.ok(loadManifest(manifestPath).manifest, "合法清单应通过保存前校验");

      const after = loadProject(dir);
      assert.deepEqual(after.manifest.targets, ["trino"]);
      assert.equal(after.manifest.gate.mode, "reference_only");
      assert.equal(after.dir, dir, "重载的是同一个工程目录");
      // entry 归一语义保留：重载不改变入口指向（本工程内真实存在的那个 .dbml）
      assert.equal(after.entry, before.entry);
    });
  });

  it("paradigm 改动体现在重载后的 manifest（决定加载哪套规则集）", () => {
    withTempProject((dir, manifestPath) => {
      const edited = readFileSync(manifestPath, "utf8").replace("paradigm: 3nf", "paradigm: star");
      writeFileSync(manifestPath, edited, "utf8");
      assert.equal(loadProject(dir).manifest.paradigm, "star");
    });
  });
});
