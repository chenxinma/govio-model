// 数据根契约（GOVIO_HOME ?? 启动 cwd）：models/ 与 .govio-model/sessions/ 必须落数据根，
// 资产（web/dist、config、skills）仍在仓库根 —— 数据可挪，安装包不能挪。
//
// 关键回归：GOVIO_HOME 指到别处时，manifest entry 形态的路径（models/x/main.dbml）
// 必须仍能被 resolveInProject 认出（候选根从仓库根换成数据根，见 server/project.ts）。
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "govio-home-"));
process.env.GOVIO_HOME = home;

// 必须先设环境变量再 import：DATA_ROOT 在模块加载时定格
const {
  DATA_ROOT, MODELS_ROOT, REPO_ROOT,
  createProject, listProjects, openProject, dataClientPath, projectDirPrefix,
  resolveInProject, resolveProjectArg,
} = await import("../../server/project.ts");
const { projectSessionDir } = await import("../../server/agent.ts");

after(() => rmSync(home, { recursive: true, force: true }));

const SLUG = "govio-data-root-home";

test("GOVIO_HOME 定格数据根；仓库根仍是资产根", () => {
  assert.equal(DATA_ROOT, home);
  assert.equal(MODELS_ROOT, join(home, "models"));
  assert.notEqual(DATA_ROOT, REPO_ROOT, "资产根不应跟着 GOVIO_HOME 走");
});

test("工程、会话、路径守卫全部落在数据根", () => {
  const project = createProject({ name: "Govio Data Root Home", entry: "main.dbml", source: { kind: "blank" } });

  assert.equal(project.dir, join(home, "models", SLUG));
  assert.ok(listProjects().some((p) => p.dir === `models/${SLUG}`), "project_list 应列出数据根工程");
  assert.equal(openProject(`models/${SLUG}`).dir, project.dir);

  // 对外路径：数据根内是 models/x 形态（客户端重连合并靠它判同一工程）
  assert.equal(dataClientPath(project.dir), `models/${SLUG}`);
  assert.equal(projectDirPrefix(project.dir), `models/${SLUG}/`);

  // entry 形态（manifest 里就是 models/x/main.dbml）必须解析进工程目录
  assert.equal(
    resolveInProject(project, `models/${SLUG}/main.dbml`),
    join(project.dir, "main.dbml")
  );

  // 会话目录：数据根下按工程 key 隔离，绝不在仓库根（npx 缓存）下
  const sess = projectSessionDir(project);
  assert.ok(sess.startsWith(join(home, ".govio-model", "sessions")), sess);
  assert.ok(!sess.startsWith(REPO_ROOT), sess);
});

test("resolveProjectArg：cwd → 数据根 → 仓库根，样例按 model.yaml 存在性认", () => {
  // 数据根形态（npx 下 cwd 无此目录时靠这一跳）
  assert.equal(resolveProjectArg(`models/${SLUG}`), join(home, "models", SLUG));
  // 绝对路径原样命中
  assert.equal(resolveProjectArg(join(home, "models", SLUG)), join(home, "models", SLUG));
  // 都不存在 → 回 cwd 形态，让 loadProject 按它报错
  const missing = resolveProjectArg("models/no-such-project-xyz");
  assert.ok(existsSync(missing) === false, missing);
  assert.ok(!missing.startsWith(home), missing);
});
