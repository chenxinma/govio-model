/**
 * 单端口服务：静态托管 web/dist（构建产物）+ `/ws` 通道。
 *
 * dev：vite（5173）把 /ws 代理到本端口；prod：`npm run serve` 直接开本端口。
 * 用法：node server/serve.ts [--project models/sample] [--port 5175]
 */
import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "./project.ts";
import { setupWebSocket } from "./ws-handler.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const DIST_DIR = join(REPO_ROOT, "web", "dist");

const argv = process.argv.slice(2);
const argOf = (name: string, dflt: string): string => {
  const i = argv.indexOf(`--${name}`);
  const v = i >= 0 ? argv[i + 1] : undefined;
  return v === undefined ? dflt : v;
};
const PROJECT = argOf("project", "models/sample");
const PORT = Number(argOf("port", "5175"));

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
  const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
  let file = resolve(join(DIST_DIR, pathname));
  if (!file.startsWith(DIST_DIR + sep) && file !== DIST_DIR) {
    res.writeHead(403).end("forbidden");
    return;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST_DIR, "index.html"); // SPA fallback
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}

const project = loadProject(PROJECT);
const server = createServer(serveStatic);
setupWebSocket(server, project);
server.listen(PORT, () => {
  console.log(`[serve] govio-model studio → http://localhost:${PORT}（project: ${project.manifest.name} · entry: ${project.entry}）`);
});