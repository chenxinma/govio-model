// /ws 健壮性回归（P0：坏消息可崩进程）
//
// 实测过的崩溃路径：`{type:"save"}` 缺 path → resolveInProject 里 `rel.split` TypeError
// → 未被捕获 → 进程 exit 1（整个 studio 挂掉）。同类还有 drafts 形状不对。
// 本测试用真子进程 + 真 ws 复现：坏消息 → 收到 type=error → 进程与连接都存活
// （随后再 check 仍能回 check_result 才算真的活着）。
// 端口：一律 `--port 0` 由内核分配、从 serve 的监听日志解析实际端口 —— 不接固定端口，
// 并行 job 也不会撞车（CI 直接跑 npm test 也能过）。
import { strict as assert } from "node:assert";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { it } from "node:test";

import { WebSocket } from "ws";

import { createProject } from "../../server/project.ts";
import type { WSServerMessage } from "../../shared/ws-protocol.ts";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** serve 监听日志里的实际端口：`[serve] … → http://127.0.0.1:54321（…）` */
const PORT_RE = /http:\/\/[^\s:]+:(\d+)/;

/** 等子进程打印监听日志（serve.ts 的 `→ http://<host>:<port>`）：比轮询端口更能判定「起的这份代码」 */
function waitForListen(child: ChildProcess, timeoutMs: number): Promise<number> {
  return new Promise((res, rej) => {
    let out = "";
    let err = "";
    const cleanup = (): void => {
      clearTimeout(timer);
      child.stdout?.off("data", onOut);
      child.stderr?.off("data", onErr);
      child.off("exit", onExit);
    };
    const onOut = (d: Buffer): void => {
      out += String(d);
      const m = PORT_RE.exec(out);
      if (m) { cleanup(); res(Number(m[1])); }
    };
    const onErr = (d: Buffer): void => { err += String(d); };
    const onExit = (code: number | null): void => {
      cleanup();
      rej(new Error(`serve 提前退出（code=${code}）：${out}${err}`));
    };
    const timer = setTimeout(() => {
      cleanup();
      rej(new Error(`${timeoutMs}ms 内未等到监听日志：${out}${err}`));
    }, timeoutMs);
    child.stdout?.on("data", onOut);
    child.stderr?.on("data", onErr);
    child.on("exit", onExit);
  });
}

interface Running {
  child: ChildProcess;
  port: number;
}

async function startServer(projectArg = "models/sample"): Promise<Running> {
  const child = spawn(
    process.execPath,
    [join(REPO_ROOT, "server", "serve.ts"), "--project", projectArg, "--port", "0"],
    { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"] }
  );
  try {
    return { child, port: await waitForListen(child, 8000) };
  } catch (e) {
    child.kill();
    throw e;
  }
}

function stop(child: ChildProcess): Promise<void> {
  return new Promise((res) => {
    if (child.exitCode !== null || child.signalCode !== null) { res(); return; }
    child.once("exit", () => res());
    child.kill();
  });
}

interface WsClient {
  ws: WebSocket;
  send(msg: unknown): void;
  next<T extends WSServerMessage["type"]>(
    type: T,
    timeoutMs?: number,
  ): Promise<Extract<WSServerMessage, { type: T }>>;
  close(): Promise<void>;
}

/** 连 /ws；message 处理器在 open 之前挂上（ready 可能与 open 同一轮到达） */
function connectWs(port: number): Promise<WsClient> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox: WSServerMessage[] = [];
  const waiters: { type: string; resolve: (m: WSServerMessage) => void }[] = [];
  ws.on("message", (data) => {
    const msg = JSON.parse(String(data)) as WSServerMessage;
    const i = waiters.findIndex((w) => w.type === msg.type);
    if (i >= 0) waiters.splice(i, 1)[0]!.resolve(msg);
    else inbox.push(msg);
  });
  const next = <T extends WSServerMessage["type"]>(
    type: T,
    timeoutMs = 8000,
  ): Promise<Extract<WSServerMessage, { type: T }>> => {
    type Out = Extract<WSServerMessage, { type: T }>;
    const i = inbox.findIndex((m) => m.type === type);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0] as Out);
    return new Promise<Out>((res, rej) => {
      const waiter = { type, resolve: (m: WSServerMessage): void => { clearTimeout(timer); res(m as Out); } };
      const timer = setTimeout(() => {
        const j = waiters.indexOf(waiter);
        if (j >= 0) waiters.splice(j, 1);
        rej(new Error(`等 ${type} 超时`));
      }, timeoutMs);
      waiters.push(waiter);
    });
  };
  return new Promise<WsClient>((res, rej) => {
    ws.on("open", () => res({
      ws,
      send: (msg: unknown) => ws.send(JSON.stringify(msg)),
      next,
      close: () => new Promise<void>((done) => { ws.once("close", () => done()); ws.close(); }),
    }));
    ws.on("error", rej);
  });
}

it("坏消息不杀进程：save 缺 path / drafts 形状非法 → error，随后 check 仍有结果", { timeout: 20000 }, async () => {
  const { child, port } = await startServer();
  let client: WsClient | null = null;
  try {
    client = await connectWs(port);
    await client.next("ready"); // --project models/sample：连接即 ready

    // 崩溃复现点 1：缺 path（历史上的 TypeError 源头）
    client.send({ type: "save" });
    const saveErr = await client.next("error");
    assert.match(saveErr.message, /save/, `save 参数校验未生效：${saveErr.message}`);
    assert.equal(child.exitCode, null, "坏 save 之后进程不应退出");
    assert.equal(client.ws.readyState, WebSocket.OPEN, "坏 save 之后连接不应被断");

    // 崩溃复现点 2：drafts 的值不是字符串（Object.keys / collectSources 都会吃错形状）
    client.send({ type: "check", drafts: { "models/sample/crm.dbml": 42 } });
    const draftsErr = await client.next("error");
    assert.match(draftsErr.message, /drafts/, `drafts 校验未生效：${draftsErr.message}`);
    assert.equal(child.exitCode, null, "坏 drafts 之后进程不应退出");

    // 进程仍能服务：hello（无回包）+ check 空 drafts → check_result
    client.send({ type: "hello" });
    client.send({ type: "check", drafts: {} });
    const result = await client.next("check_result");
    assert.equal(result.result.ok, true, "样例工程 check 应为 ok");
    assert.equal(child.exitCode, null, "check 之后进程仍应存活");
  } finally {
    await client?.close();
    await stop(child);
  }
});

it("delete_file：保护 main.dbml，确认删除子文件并清理 use/drafts，连接保持可用", { timeout: 25000 }, async () => {
  const project = createProject({
    name: `Ws Delete ${randomUUID().slice(0, 8)}`,
    entry: "main.dbml",
    source: { kind: "blank" },
  });
  writeFileSync(join(project.dir, "main.dbml"), "use * from './child.dbml'\nTable main_keep {\n  id bigint\n}\n", "utf8");
  writeFileSync(join(project.dir, "child.dbml"), "Table child {\n  id bigint\n}\n", "utf8");
  let child: ChildProcess | undefined;
  let client: WsClient | null = null;
  try {
    const boot = await startServer(project.dir);
    child = boot.child;
    client = await connectWs(boot.port);
    const ready = await client.next("ready");

    client.send({ type: "delete_file", path: "main.dbml", drafts: {} });
    const protectedError = await client.next("file_delete_error");
    assert.match(protectedError.message, /不可删除/);
    assert.equal(existsSync(join(project.dir, "main.dbml")), true);

    const dirtyMain = "use * from './child.dbml'\nTable main_keep {\n  id bigint\n  edited varchar(20)\n}\n";
    client.send({ type: "delete_file", path: "child.dbml", drafts: { "main.dbml": dirtyMain } });
    const deleted = await client.next("file_deleted");
    assert.equal(deleted.path.endsWith("child.dbml"), true);
    assert.equal(deleted.projectDir, ready.projectDir);
    assert.equal(existsSync(join(project.dir, "child.dbml")), false);
    assert.doesNotMatch(readFileSync(join(project.dir, "main.dbml"), "utf8"), /use \* from/);

    client.send({
      type: "check",
      drafts: { "main.dbml": "Table main_keep {\n  id bigint\n  edited varchar(20)\n}\n" },
    });
    const checked = await client.next("check_result");
    assert.equal(checked.result.ok, true);
    assert.ok(checked.result.anchors.tables["main_keep"]);
    assert.equal(client.ws.readyState, WebSocket.OPEN);
  } finally {
    await client?.close();
    if (child) await stop(child);
    rmSync(project.dir, { recursive: true, force: true });
  }
});

it("model.yaml 保存：非法清单不落盘、空文本可保存、合法改动 saved 且重载生效", { timeout: 25000 }, async () => {
  // 工程建在 models/ 下（createProject），serve 用绝对目录启动；finally 删目录
  const project = createProject({
    name: `Ws Manifest ${randomUUID().slice(0, 8)}`,
    entry: "main.dbml",
    source: { kind: "blank" },
  });
  let child: ChildProcess | undefined;
  let client: WsClient | null = null;
  try {
    const boot = await startServer(project.dir);
    child = boot.child;
    client = await connectWs(boot.port);
    await client.next("ready");

    const before = readFileSync(project.manifestPath, "utf8");

    // 1) 非法清单（缺 paradigm）→ error，磁盘保留上一份合法清单
    client.send({ type: "save", path: "model.yaml", text: before.replace(/^paradigm:.*$/m, "") });
    const bad = await client.next("error");
    assert.match(bad.message, /model\.yaml/, `应提示清单校验失败：${bad.message}`);
    assert.equal(readFileSync(project.manifestPath, "utf8"), before, "非法清单不得落盘");

    // 2) 空文本 save 允许（清空 DBML 文件）；save 的 text 只要求是 string
    client.send({ type: "save", path: "main.dbml", text: "" });
    await client.next("saved");
    assert.equal(readFileSync(join(project.dir, "main.dbml"), "utf8"), "");

    // 3) 合法改动 → saved，且服务端重载后 check 立即用新清单（reference_only → CFG-039 warn）
    client.send({ type: "save", path: "model.yaml", text: before.replace("  mode: strict", "  mode: reference_only") });
    await client.next("saved");
    client.send({ type: "check", drafts: {} });
    const result = await client.next("check_result");
    assert.ok(
      result.result.findings.some((f) => f.code === "CFG-039"),
      `重载后 gate.mode=reference_only 应产生 CFG-039，实际：${result.result.findings.map((f) => f.code).join(",")}`
    );
  } finally {
    await client?.close();
    if (child) await stop(child);
    rmSync(project.dir, { recursive: true, force: true });
  }
});
