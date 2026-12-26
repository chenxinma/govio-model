// server/static-path.ts 单元测试（P0：静态托管的 URL 裁决）
//
// 关键契约：
//   · `/%`（非法百分号）→ 400，而不是 URIError 打穿 createServer 杀进程；
//   · 解码后越出 rootDir → 403（含 `%2e%2e` 编码形态，这是真正能过 URL 规范化的穿越向量）；
//   · 产物里不存在的路径 / 目录请求 → SPA fallback 到 index.html（200）。
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { resolveStaticPath } from "../../server/static-path.ts";

describe("resolveStaticPath：dist 目录裁决", () => {
  let root = "";
  before(() => {
    root = mkdtempSync(join(tmpdir(), "govio-static-"));
    writeFileSync(join(root, "index.html"), "<html>studio</html>", "utf8");
    writeFileSync(join(root, "app.js"), "console.log('app');\n", "utf8");
    mkdirSync(join(root, "assets"));
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  it("非法百分号编码 → 400（不抛 URIError）", () => {
    assert.deepEqual(resolveStaticPath(root, "/%"), { status: 400 });
  });

  it("解码后越出 rootDir → 403", () => {
    assert.deepEqual(resolveStaticPath(root, "/../../x"), { status: 403 });
  });

  it("编码形态的穿越（%2e%2e）同样被拒 → 403", () => {
    assert.deepEqual(resolveStaticPath(root, "/%2e%2e/%2e%2e/x"), { status: 403 });
  });

  it("/index.html → 200 且命中真实文件", () => {
    assert.deepEqual(resolveStaticPath(root, "/index.html"), { status: 200, file: join(root, "index.html") });
  });

  it("/sub/../index.html → 200（规范化后仍在 root 内）", () => {
    assert.deepEqual(resolveStaticPath(root, "/sub/../index.html"), { status: 200, file: join(root, "index.html") });
  });

  it("既有文件的路径原样返回（app.js）；目录与缺失路径落回 index.html", () => {
    assert.deepEqual(resolveStaticPath(root, "/app.js"), { status: 200, file: join(root, "app.js") });
    const dir = resolveStaticPath(root, "/assets");
    assert.equal(dir.status, 200);
    assert.equal(dir.file, join(root, "index.html"));
    const missing = resolveStaticPath(root, "/chat/room/1");
    assert.equal(missing.status, 200);
    assert.equal(missing.file, join(root, "index.html"));
  });
});
