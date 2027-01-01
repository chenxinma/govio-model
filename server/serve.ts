/**
 * 单端口服务：静态托管 web/dist（构建产物）+ `/ws` 通道。
 *
 * dev：vite（5173）把 /ws 代理到本端口；prod：`npm run serve` 直接开本端口。
 * 用法：node server/serve.ts [--project models/sample] [--port 5175] [--host 127.0.0.1]
 * 环境变量：GOVIO_HOME = 数据根（models/ 与 .govio-model/sessions/ 的落盘处），缺省 = 启动 cwd；
 * 资产（web/dist、config/、skills/）始终在安装包内，不随它移动。
 *
 * `--project` 可选（§9 裁决 #5）：不带时**不 loadProject**，直接进欢迎态
 * （无当前工程，等待客户端 project_create / project_open）；带了则行为与原先一致。
 *
 * `--host` 缺省 **127.0.0.1**（不回 0.0.0.0）：/ws 无鉴权，未显式开外网前不默认暴露。
 * 浏览器 /ws upgrade 仅接受本机 HTTP(S) Origin；非浏览器无 Origin 放行。此来源守卫不替代鉴权。
 * 静态路径裁决（解码失败 / 越界 / SPA fallback）全在 server/static-path.ts。
 */
import { createServer } from "node:http";
import { createReadStream, existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, resolveProjectArg } from "./project.ts";
import { resolveStaticPath } from "./static-path.ts";
import { setupWebSocket } from "./ws-handler.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const DIST_DIR = join(REPO_ROOT, "web", "dist");

const argv = process.argv.slice(2);
const argOf = (name: string, dflt: string): string => {
  const i = argv.indexOf(`--${name}`);
  const v = i >= 0 ? argv[i + 1] : undefined;
  return v === undefined ? dflt : v;
};
const PROJECT = argOf("project", "");
const PORT = Number(argOf("port", "5175"));
/** 缺省只环回网卡：/ws 无鉴权，外网暴露必须是显式决定（--host 0.0.0.0） */
const HOST = argOf("host", "127.0.0.1");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

function serveStatic(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse): void {
  if (!existsSync(join(DIST_DIR, "index.html"))) {
    res.writeHead(200, { "content-type": MIME[".html"] ?? "text/html" });
    res.end("<pre>web/dist 还没有构建产物：先 npm run build:web（dev 模式用 npm run dev:web）</pre>");
    return;
  }
  const { status, file } = resolveStaticPath(DIST_DIR, req.url ?? "/");
  if (status !== 200 || file === undefined) {
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8" }).end(status === 400 ? "bad request" : "forbidden");
    return;
  }
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  // 流错误必须监听：200 判定后文件被删（TOCTOU）会发 'error'，未处理直接 uncaughtException
  const stream = createReadStream(file);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(404);
    res.destroy();
  });
  stream.pipe(res);
}

// `--project` 解析顺序 cwd → 数据根（GOVIO_HOME）→ 包根（npx 样例工程），见 resolveProjectArg
const project = PROJECT ? loadProject(resolveProjectArg(PROJECT)) : null;
const server = createServer(serveStatic);
setupWebSocket(server, project);
server.listen(PORT, HOST, () => {
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : PORT;
  const desc = project
    ? `project: ${project.manifest.name} · entry: ${project.entry}`
    : "欢迎态：无当前工程（等待 project_create / project_open）";
  // 打印**实际**端口：--port 0 时由内核分配，冒烟/CI 据此免接固定端口
  console.log(`[serve] govio-model studio → http://${HOST}:${port}（${desc}）`);
});