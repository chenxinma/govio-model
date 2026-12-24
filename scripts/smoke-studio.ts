/**
 * verify:studio —— 三栏工作台服务端的端到端冒烟（draft 模型全链）。
 *
 * 起一个临时工程（不碰仓库真源），跑：ready → check（磁盘）→ check（drafts 覆盖）
 * → save（唯一写盘路径 + 路径穿越守卫）→ save 后 check 仍命中。
 * 任何一步不符 → 退出码 1。
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import type { WSServerMessage } from "../shared/ws-protocol.ts";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = 5199;

class SmokeError extends Error {}
function fail(msg: string): never {
  throw new SmokeError(msg);
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "govio-studio-"));
  // 端口占用 = 上一轮孤儿进程：宁可报错也不连到旧代码的服务端
  const occupied = await new Promise<boolean>((res) => {
    const sock = createConnection(PORT, "127.0.0.1", () => { sock.end(); res(true); });
    sock.on("error", () => res(false));
  });
  if (occupied) { console.error(`✗ 端口 ${PORT} 被占（孤儿 serve 进程？）`); process.exit(1); }
  writeFileSync(join(dir, "model.yaml"), [
    "name: smoke", "version: \"1.0.0\"", "paradigm: 3nf",
    "inputs:", "  entry: smoke.dbml", "",
  ].join("\n"), "utf8");
  writeFileSync(join(dir, "smoke.dbml"), "Table customer {\n  id int [pk, definition: \"客户ID\"]\n}\n", "utf8");

  let server: ChildProcess | null = spawn(
    process.execPath,
    [join(REPO_ROOT, "server", "serve.ts"), "--project", dir, "--port", String(PORT)],
    { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"] }
  );
  // 转发服务端 stderr：冒烟失败时能直接看到服务端视角（GOVIIO_DEBUG=1 加详）
  server.stderr?.on("data", (d: Buffer) => process.stderr.write(d));
  const cleanup = (): void => { server?.kill(); rmSync(dir, { recursive: true, force: true }); };
  cleanupRef.fn = cleanup;

  // 等端口起来
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((res) => {
      const sock = createConnection(PORT, "127.0.0.1", () => { sock.end(); res(true); });
      sock.on("error", () => res(false));
    });
    if (up) break;
    await new Promise((r) => setTimeout(r, 200));
    if (i === 49) fail("server 起不来");
  }

  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const inbox: WSServerMessage[] = [];
  const waiters: { type: string; resolve: (m: WSServerMessage) => void }[] = [];
  // 有等待者就直接交给等待者（不进 inbox），否则入 inbox 备用。
  // 否则 waiter 消费过的消息会留在 inbox 被下一次 next() 重复取到（实测踩坑）。
  ws.on("message", (data) => {
    const msg = JSON.parse(String(data)) as WSServerMessage;
    const i = waiters.findIndex((w) => w.type === msg.type);
    if (i >= 0) {
      const [w] = waiters.splice(i, 1);
      w!.resolve(msg);
    } else {
      inbox.push(msg);
    }
  });
  const next = (type: string, timeoutMs = 15000): Promise<WSServerMessage> => {
    const i = inbox.findIndex((m) => m.type === type);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]!);
    return new Promise((resolve, reject) => {
      const w = { type, resolve };
      waiters.push(w);
      setTimeout(() => reject(new Error(`等 ${type} 超时`)), timeoutMs);
    });
  };

  await new Promise<void>((res, rej) => { ws.on("open", () => res()); ws.on("error", rej); });

  // 1) ready：闭包文件 + 工程名
  const ready = await next("ready") as Extract<WSServerMessage, { type: "ready" }>;
  if (ready.project !== "smoke") fail(`ready.project 错：${ready.project}`);
  const file = ready.files.find((f) => f.path.endsWith("smoke.dbml"));
  if (!file) fail("ready.files 缺 smoke.dbml");
  console.log("✓ ready：闭包 1 文件");

  // 2) check（磁盘）：无违规
  ws.send(JSON.stringify({ type: "check", drafts: {} }));
  const r1 = await next("check_result") as Extract<WSServerMessage, { type: "check_result" }>;
  if (!r1.result.ok) fail(`check 不 ok：${r1.result.findings.map((f) => f.message).join(";")}`);
  if (!r1.result.anchors.tables.customer) fail("anchors 缺 customer 表");
  if (!r1.result.anchors.ranges.customer) fail("ranges 缺 customer 表块范围");
  console.log(`✓ check（磁盘）：ok，tables=${Object.keys(r1.result.anchors.tables).length}，ranges 有 endLine=${r1.result.anchors.ranges.customer.endLine !== undefined}`);

  // 3) check（drafts 覆盖）：黑名单表 tmp 应命中 CM-004（draft 不落盘也生效）
  ws.send(JSON.stringify({ type: "check", drafts: { [file.path]: "Table tmp {\n  id int [pk, definition: \"x\"]\n}\n" } }));
  const r2 = await next("check_result") as Extract<WSServerMessage, { type: "check_result" }>;
  if (!r2.result.findings.some((f) => f.code === "CM-004")) fail(`drafts 覆盖未生效（应命中 CM-004）：${r2.result.findings.map((f) => f.code).join(",")}`);
  console.log("✓ check（drafts 覆盖）：CM-004 命中 tmp");

  // 4) save：唯一写盘路径
  ws.send(JSON.stringify({ type: "save", path: file.path, text: "Table saved_ok {\n  id int [pk, definition: \"x\"]\n}\n" }));
  await next("saved");
  const disk = readFileSync(join(dir, "smoke.dbml"), "utf8");
  if (!disk.includes("Table saved_ok")) fail("save 未落盘");
  console.log("✓ save：落盘成功");

  // 5) save 后 check 仍命中（磁盘态）
  ws.send(JSON.stringify({ type: "check", drafts: {} }));
  const r3 = await next("check_result") as Extract<WSServerMessage, { type: "check_result" }>;
  if (!r3.result.ok || !r3.result.anchors.tables.saved_ok) fail("save 后 check 异常");
  console.log("✓ save 后 check：ok");

  // 6) 路径穿越守卫
  ws.send(JSON.stringify({ type: "save", path: "../../evil.dbml", text: "x" }));
  const err = await next("error");
  if (!/越出/.test((err as Extract<WSServerMessage, { type: "error" }>).message)) fail("路径穿越未被拒绝");
  console.log("✓ save 路径穿越守卫：拒绝");

  // 7) 未知消息类型 → error、连接不断
  ws.send(JSON.stringify({ type: "nope" }));
  const err2 = await next("error");
  if (!/未知消息类型/.test((err2 as Extract<WSServerMessage, { type: "error" }>).message)) fail("未知类型未回 error");
  if (ws.readyState !== WebSocket.OPEN) fail("未知消息后连接被断");
  console.log("✓ 未知消息：回 error、连接保持");

  ws.close();
  cleanup();
  console.log("\n✓ verify:studio 全链通过");
}

// fail() 抛错路径也要杀服务端/清临时目录，否则孤儿进程占端口污染下一轮
const cleanupRef: { fn: (() => void) | null } = { fn: null };
process.on("exit", () => cleanupRef.fn?.());

main()
  .catch((e) => {
    cleanupRef.fn?.();
    console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  })
  .then(() => cleanupRef.fn?.());