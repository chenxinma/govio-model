// 数据根默认值：未设 GOVIO_HOME 时 DATA_ROOT = 启动 cwd（npx 下即用户工作目录）。
//
// DATA_ROOT 在模块加载时定格，所以本进程（可能带着 GOVIO_HOME）里断言不了默认分支 ——
// 用子进程：cwd = 临时目录、环境剔除 GOVIO_HOME，import 后打印 DATA_ROOT / MODELS_ROOT。
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cwd = mkdtempSync(join(tmpdir(), "govio-cwd-root-"));
after(() => rmSync(cwd, { recursive: true, force: true }));

test("未设 GOVIO_HOME：DATA_ROOT = 启动 cwd，MODELS_ROOT = <cwd>/models", () => {
  const env = { ...process.env };
  delete env.GOVIO_HOME;
  const projectModule = new URL("../../server/project.ts", import.meta.url).href;
  const r = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const m = await import(${JSON.stringify(projectModule)});` +
        `console.log(JSON.stringify({ dataRoot: m.DATA_ROOT, modelsRoot: m.MODELS_ROOT, repoRoot: m.REPO_ROOT }));`,
    ],
    { cwd, env, encoding: "utf8" }
  );
  assert.equal(r.status, 0, `子进程失败（${projectModule}）：${r.stderr}`);
  const out = JSON.parse(r.stdout.trim().split(/\r?\n/).at(-1)!) as {
    dataRoot: string; modelsRoot: string; repoRoot: string;
  };
  assert.equal(out.dataRoot, cwd);
  assert.equal(out.modelsRoot, join(cwd, "models"));
  assert.notEqual(out.dataRoot, out.repoRoot, "无 GOVIO_HOME 时数据根 = cwd，资产根仍是仓库根");
});

test("GOVIO_HOME 为空白串：视同未设，仍回落到 cwd", () => {
  const projectModule = new URL("../../server/project.ts", import.meta.url).href;
  const r = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `const m = await import(${JSON.stringify(projectModule)});console.log(m.DATA_ROOT);`],
    { cwd, env: { ...process.env, GOVIO_HOME: "  " }, encoding: "utf8" }
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), cwd);
});
