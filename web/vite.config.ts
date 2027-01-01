import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** 仓库根：config 打包后的临时文件在 web/ 下，上跳一级 */
const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

/**
 * dev 数据根：`npm run dev` 的 vite 进程 cwd 是 web/，若不管它，server/project.ts 的
 * DATA_ROOT（GOVIO_HOME ?? 启动 cwd）就落到 web/ —— models/ 扫空、会话与 agent cwd 挪进 web/。
 * 这里在**任何 ssrLoadModule 之前**（模块求值期）把数据根钉回仓库根，与改动前行为一致。
 * 显式设置的 GOVIO_HOME（指向别处的数据目录）保持不变。
 */
process.env.GOVIO_HOME ??= REPO_ROOT;

/**
 * 参考 govio-map 的 wsPlugin（server/index.ts）：configureServer 里把后端挂进
 * vite dev server，`vite` 单进程 = 前端 + 后端，`npm run dev` 一条命令拉起。
 *
 * 与 govio-map 的差异：govio-map 在 listening 时另起 port+1 的后端进程（双端口），
 * 前端靠 apiBaseFrom(origin)+1 推导后端地址；这里把 ws 直接 attach 到 vite 自己的
 * httpServer —— 同源 `/ws`，web/src/ws.ts 无需 dev/prod 分支，vite 也不需要 proxy。
 *
 * 后端模块经 server.ssrLoadModule 按**真实文件路径**加载（不走 config 打包），
 * server/*.ts 里的 import.meta.url 保持真实位置，REPO_ROOT / entry 归一不受影响。
 */
function govioBackend(): Plugin {
  return {
    name: "govio-backend-ws",
    apply: "serve",
    configureServer(server) {
      server.httpServer?.once("listening", () => {
        void (async () => {
          try {
            const fsId = (p: string): string => "/@fs/" + p.split("\\").join("/");
            const { loadProject } = await server.ssrLoadModule(
              fsId(resolve(REPO_ROOT, "server", "project.ts"))
            );
            const { setupWebSocket } = await server.ssrLoadModule(
              fsId(resolve(REPO_ROOT, "server", "ws-handler.ts"))
            );
            // 未设置 GOVIIO_PROJECT → 默认 models/sample；显式空串 → null 工程（欢迎页）
            const projectArg = process.env.GOVIIO_PROJECT;
            const project =
              projectArg === undefined
                ? loadProject(resolve(REPO_ROOT, "models/sample"))
                : projectArg === ""
                  ? null
                  : loadProject(resolve(REPO_ROOT, projectArg));
            // vite HMR 的 websocket 共用这个 httpServer（pathname `/`）：
            // 绝不能销毁非 /ws 的 upgrade，否则 HMR 断连 → 整页刷新死循环
            setupWebSocket(server.httpServer!, project, { destroyForeignUpgrades: false });
            const port = server.config.server.port ?? 5173;
            const desc = project ? `project: ${project.manifest.name}` : "欢迎态：无当前工程";
            console.log(`[dev] backend ws attached → ws://localhost:${port}/ws（${desc}）`);
          } catch (e) {
            // 后端挂不上不拖垮前端：画布/编辑仍可用，chat 降级
            console.error("[dev] backend attach failed:", e instanceof Error ? e.message : e);
          }
        })();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), govioBackend()],
  server: {
    port: 5173,
    // 允许 import ../shared/*.ts 与 ssrLoadModule 仓库根的 server/*.ts
    fs: { allow: [".."] },
  },
});