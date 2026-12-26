/**
 * 静态托管的路径裁决（serve.ts 的 `web/dist` 分支唯一入口）。
 *
 * 三条约束决定了这里的写法：
 *   · **不抛**：URL 里一个非法百分号（`/%`）会让 decodeURIComponent 抛 URIError，
 *     裸着传进 createServer 就是进程级崩溃 —— 这里吞成 400；
 *   · **不越界**：解码后按 `join(root, pathname)` 拼再 resolve（不能直接 resolve 绝对化的
 *     `/x`，那会丢掉 root），越出 root 一律 403；
 *   · **不解析成 URL 对象**：WHATWG URL 会把 `..` 段规范化掉（`/../../x` → `/x`），
 *     越界守卫就再也看不到原始穿越意图；这里按原样剥掉 query/fragment 后解码再判定。
 *
 * SPA fallback：产物里不存在的路径与目录请求都交回 root/index.html（前端路由接管）。
 * 只读 fs（existsSync/statSync），不写盘、无全局状态 → 同输入同输出。
 */
import { existsSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";

export type StaticPathStatus = 200 | 400 | 403;

export interface StaticPathResult {
  /** 200 = 读 `file`；400 = 非法百分号编码；403 = 解析后越出 rootDir */
  status: StaticPathStatus;
  /** status=200 时的绝对文件路径（400/403 不带） */
  file?: string;
}

export function resolveStaticPath(rootDir: string, rawUrl: string): StaticPathResult {
  const root = resolve(rootDir);
  // query/fragment 先剥掉再解码：`%3F` 这类编码过的问号属于路径本身
  const rawPath = rawUrl.split("?")[0]!.split("#")[0]!;
  let pathname: string;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch {
    return { status: 400 };
  }
  const file = resolve(join(root, pathname));
  if (file !== root && !file.startsWith(root.endsWith(sep) ? root : root + sep)) return { status: 403 };
  // 缺失或目录 → SPA fallback（root 本身无 index.html 时由 serve.ts 先行拦截）。
  // existsSync + statSync 合成一个 try/catch：两者之间文件被删/权限变化会抛，
  // 这是 request handler 里未捕获就杀进程的口子（TOCTOU），一律当成「磁盘上没有」。
  try {
    if (!existsSync(file) || statSync(file).isDirectory()) return { status: 200, file: join(root, "index.html") };
  } catch {
    return { status: 200, file: join(root, "index.html") };
  }
  return { status: 200, file };
}
