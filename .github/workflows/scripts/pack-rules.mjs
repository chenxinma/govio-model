/**
 * govio-model「发布产物」口径的单一事实源。
 *
 * 两个调用方共用这套规则：
 *  - verify-pack-contents.mjs：发布前读 `npm pack --dry-run --json`；
 *  - verify-published-package.mjs：发布后读线上 tarball 的路径清单。
 *
 * 本包按 tsconfig.build.json 在 .ts 旁就地生成 .js；运行时走 .js，源码一并保留。
 * 因此产物里允许 src/server/shared 的 .ts，但每个 .ts 必须有对应 .js。
 */

export const REQUIRED_FILES = [
  "package.json",
  "LICENSE",
  "README.md",
  "bin/govio-model.js",
  "server/serve.js",
  "server/project.js",
  "server/ws-handler.js",
  "server/ws-origin.js",
  "server/tools.js",
  "server/agent.js",
  "server/check-bridge.js",
  "src/dsl/parse.js",
  "src/semantics/engine.js",
  "src/semantics/checks.default.yaml",
  "shared/canvas.js",
  "config/APPEND_SYSTEM.md",
  "config/naming.default.yaml",
  "skills/govio-model/SKILL.md",
  "skills/dbml-authoring/SKILL.md",
  "models/sample/main.dbml",
  "models/sample/model.yaml",
  "web/dist/index.html",
];

/** 绝不能出现的前缀（[前缀, 原因]）。 */
export const FORBIDDEN_PREFIXES = [
  ["node_modules/", "node_modules 不得随包"],
  ["tests/", "测试不进包"],
  ["scripts/", "仓库验证脚本不进包"],
  [".github/", "GitHub 配置不进包"],
  [".git/", "Git 元数据不得随包"],
  [".govio-model/", "本地会话/运行状态不得随包"],
  ["web/src/", "Web 源码不进包（只分发 web/dist）"],
  ["web/node_modules/", "Web 依赖不得随包"],
  [".agents/", "技能已迁入 skills/，不应再出现 .agents/"],
  ["coverage/", "覆盖率产物不进包"],
  [".nyc_output/", "覆盖率产物不进包"],
  ["tmp/", "临时目录不进包"],
  [".tmp/", "临时目录不进包"],
];

/** 任何位置都不得出现的路径模式。 */
export const FORBIDDEN_ANYWHERE = [
  [/(^|\/)\.env(\..*)?$/, "凭据（.env）"],
  [/(^|\/)\.npmrc$/, "本机 npm 凭据配置"],
  [/(^|\/)pilot-log\.jsonl$/, "本地 pilot-log"],
  [/\.tgz$/, "打包产物自身"],
  [/(^|\/)\.claude\//, "本地助手状态（.claude/）"],
  [/(^|\/)\.codex\//, "本地助手状态（.codex/）"],
  [/(^|\/)\.ssh\//, "凭据（.ssh/）"],
];

/** 合理性上限（防误把 data/ 或构建缓存打进来）。 */
export const MAX_FILES = 400;
export const MAX_BYTES = 20 * 1024 * 1024;

/**
 * 对一份包内路径清单评级。
 *
 * @param {string[]} paths 包内相对路径（正斜杠，已去掉 tar 的 `package/` 前缀）
 * @param {{ size?: number, entryCount?: number }} [meta] 体积与条目数（可选；用于上限判定）
 * @returns {{ problems: string[], notes: string[] }}
 */
export function evaluatePack(paths, meta = {}) {
  const files = paths.map((p) => String(p).replaceAll("\\", "/"));
  const set = new Set(files);
  const has = (p) => set.has(p);
  const anyUnder = (prefix) => files.filter((p) => p.startsWith(prefix));
  const problems = [];
  const notes = [];

  for (const file of REQUIRED_FILES) {
    if (!has(file)) problems.push(`缺少必需文件：${file}`);
  }

  const tsSources = files.filter((p) => /^(server|src|shared)\/.+\.ts$/.test(p));
  if (tsSources.length === 0) problems.push("缺少 server/src/shared 的 TypeScript 源文件");
  for (const ts of tsSources) {
    const js = ts.replace(/\.ts$/, ".js");
    if (!has(js)) problems.push(`缺少编译产物：${js}（对应 ${ts}）`);
  }
  notes.push(`服务端/内核 TypeScript ${tsSources.length} 个，均有对应 .js`);

  const webJs = files.filter((p) => /^web\/dist\/assets\/.+\.js$/.test(p));
  const webCss = files.filter((p) => /^web\/dist\/assets\/.+\.css$/.test(p));
  if (webJs.length === 0) problems.push("web/dist/assets 缺少前端 JS 构建产物");
  if (webCss.length === 0) problems.push("web/dist/assets 缺少前端 CSS 构建产物");

  const skillDirs = new Set(
    files
      .filter((p) => p.startsWith("skills/") && p.endsWith("/SKILL.md"))
      .map((p) => p.split("/")[1])
  );
  notes.push(`包内技能目录：${[...skillDirs].sort().join(", ") || "(无)"}`);

  for (const [prefix, reason] of FORBIDDEN_PREFIXES) {
    const hit = anyUnder(prefix);
    if (hit.length) problems.push(`${reason}：出现 ${hit.length} 个文件，例如 ${hit[0]}`);
  }
  for (const [pattern, label] of FORBIDDEN_ANYWHERE) {
    const hit = files.filter((p) => pattern.test(p));
    if (hit.length) problems.push(`疑似${label}入包：${hit.slice(0, 3).join(", ")}`);
  }

  const total = meta.entryCount ?? files.length;
  if (total > MAX_FILES) {
    problems.push(`包内文件数 ${total} 超过上限 ${MAX_FILES}（疑似打进了不该进包的目录）`);
  }
  if (typeof meta.size === "number" && meta.size > MAX_BYTES) {
    problems.push(`包体积 ${(meta.size / 1024 / 1024).toFixed(1)} MB 超过上限 ${MAX_BYTES / 1024 / 1024} MB`);
  }
  notes.push(
    `共 ${total} 个文件${typeof meta.size === "number" ? `，tgz ${(meta.size / 1024).toFixed(0)} KB` : ""}`
  );

  return { problems, notes };
}
