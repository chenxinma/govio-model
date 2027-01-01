import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, it } from "node:test";
import { WebSocket } from "ws";
import type { WSServerMessage } from "../../shared/ws-protocol.ts";
import type { Project } from "../../server/project.ts";

const home = join(tmpdir(), `govio-ws-protocol-${randomUUID()}`);
process.env.GOVIO_HOME = home;
const { createProject } = await import("../../server/project.ts");
const { setupWebSocket } = await import("../../server/ws-handler.ts");
const { resetSession } = await import("../../server/agent.ts");
after(() => {
  resetSession();
  rmSync(home, { recursive: true, force: true });
});

const MAIN = "use * from './domain.dbml'\nuse * from './child.dbml'\n\nTable main_record {\n  id bigint [pk, definition: \"主键\"]\n}\n";
const DOMAIN = "Table customer {\n  id bigint [pk, definition: \"主键\"]\n  code varchar(20)\n}\n";
const CHILD = "Table child_record {\n  id bigint [pk, definition: \"主键\"]\n}\n";

interface Running {
  server: Server;
  project: Project;
  entryAbs: string;
  domainAbs: string;
  childAbs: string;
  port: number;
}

async function startServer(): Promise<Running> {
  const created = createProject({ name: `Protocol ${randomUUID().slice(0, 8)}`, entry: "main.dbml", source: { kind: "blank" } });
  writeFileSync(join(created.dir, "main.dbml"), MAIN);
  writeFileSync(join(created.dir, "domain.dbml"), DOMAIN);
  writeFileSync(join(created.dir, "child.dbml"), CHILD);
  const project: Project = {
    ...created,
    entry: "main.dbml",
    manifest: { ...created.manifest, inputs: { ...created.manifest.inputs, entry: "main.dbml" } },
  };
  const entryAbs = resolve(project.dir, "main.dbml").split("\\").join("/");
  const domainAbs = resolve(project.dir, "domain.dbml").split("\\").join("/");
  const childAbs = resolve(project.dir, "child.dbml").split("\\").join("/");
  const absoluteProject: Project = {
    ...project,
    entry: entryAbs,
    manifest: { ...project.manifest, inputs: { ...project.manifest.inputs, entry: entryAbs } },
  };
  const server = createServer((_req, res) => { res.statusCode = 404; res.end("not found"); });
  setupWebSocket(server, absoluteProject, {
    reverseRunner: () => { throw new Error("reverse probe failure"); },
  });
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return { server, project, entryAbs, domainAbs, childAbs, port: address.port };
}

async function stopServer(server: Server): Promise<void> {
  server.closeAllConnections();
  if (server.listening) await new Promise<void>((done) => server.close(() => done()));
}

interface Client {
  ws: WebSocket;
  send(message: unknown): void;
  next<T extends WSServerMessage["type"]>(type: T): Promise<Extract<WSServerMessage, { type: T }>>;
  close(): Promise<void>;
}

function connect(port: number, origin?: string): Promise<Client> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, origin !== undefined ? { origin } : {});
  const inbox: WSServerMessage[] = [];
  const waiters: { type: string; resolve: (message: WSServerMessage) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }[] = [];
  ws.on("message", (data) => {
    const message = JSON.parse(data.toString()) as WSServerMessage;
    const index = waiters.findIndex((waiter) => waiter.type === message.type);
    if (index >= 0) {
      const waiter = waiters.splice(index, 1)[0]!;
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    } else inbox.push(message);
  });
  ws.on("close", () => {
    for (const waiter of waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("连接提前关闭"));
    }
  });
  ws.on("error", () => undefined);
  const next = <T extends WSServerMessage["type"]>(type: T): Promise<Extract<WSServerMessage, { type: T }>> => {
    const index = inbox.findIndex((message) => message.type === type);
    if (index >= 0) return Promise.resolve(inbox.splice(index, 1)[0] as Extract<WSServerMessage, { type: T }>);
    return new Promise((resolveMessage, reject) => {
      const waiter = {
        type,
        resolve: (message: WSServerMessage) => resolveMessage(message as Extract<WSServerMessage, { type: T }>),
        reject,
        timer: setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          reject(new Error(`等待 ${type} 超时`));
        }, 5000),
      };
      waiters.push(waiter);
    });
  };
  return new Promise((resolveClient, reject) => {
    ws.once("open", () => resolveClient({
      ws,
      send: (message) => ws.send(JSON.stringify(message)),
      next,
      close: () => new Promise<void>((done) => {
        if (ws.readyState === WebSocket.CLOSED) { done(); return; }
        ws.once("close", () => done());
        ws.close();
      }),
    }));
    ws.once("error", reject);
  });
}

function handshakeStatus(port: number, origin: string): Promise<number> {
  return new Promise((resolveStatus, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin });
    let settled = false;
    const timer = setTimeout(() => { ws.terminate(); reject(new Error("握手检查超时")); }, 5000);
    ws.once("unexpected-response", (_request, response) => {
      settled = true;
      clearTimeout(timer);
      response.resume();
      ws.terminate();
      resolveStatus(response.statusCode ?? 0);
    });
    ws.once("open", () => {
      settled = true;
      clearTimeout(timer);
      ws.close();
      resolveStatus(101);
    });
    ws.once("error", (error) => {
      if (!settled) { clearTimeout(timer); reject(error); }
    });
  });
}

it("外部 Origin 在 upgrade 前返回 403，不能触发删除或 prompt", { timeout: 15000 }, async () => {
  const running = await startServer();
  try {
    for (const origin of ["https://attacker.example", "http://localhost.attacker.example:5173"]) {
      assert.equal(await handshakeStatus(running.port, origin), 403);
    }
    assert.equal(existsSync(join(running.project.dir, "child.dbml")), true);
    const local = await connect(running.port, "http://localhost:5173");
    try {
      await local.next("ready");
      local.send({ type: "check", drafts: {} });
      assert.equal((await local.next("check_result")).result.ok, true);
    } finally {
      await local.close();
    }
  } finally {
    await stopServer(running.server);
  }
});

it("本机 dev/prod Origin 与非浏览器无 Origin 都能连接", { timeout: 15000 }, async () => {
  const running = await startServer();
  try {
    for (const origin of [undefined, "http://127.0.0.1:5173", "http://localhost:5175"]) {
      const client = await connect(running.port, origin);
      try {
        assert.equal((await client.next("ready")).entry, "main.dbml");
        client.send({ type: "hello" });
      } finally {
        await client.close();
      }
    }
  } finally {
    await stopServer(running.server);
  }
});

it("绝对入口的 ready/check/save/delete 全部使用工程相对键，逆向失败回结构化结果", { timeout: 15000 }, async () => {
  const running = await startServer();
  let client: Client | null = null;
  try {
    client = await connect(running.port);
    const ready = await client.next("ready");
    assert.equal(ready.entry, "main.dbml");
    assert.deepEqual(ready.files.map((file) => file.path).sort(), ["child.dbml", "domain.dbml", "main.dbml"]);
    assert.equal(ready.manifest?.path, "model.yaml");

    client.send({ type: "check", drafts: {} });
    const checked = await client.next("check_result");
    const keys = new Set(ready.files.map((file) => file.path));
    assert.ok(checked.result.findings.some((finding) => finding.path === "domain.dbml"));
    for (const finding of checked.result.findings.filter((finding) => finding.path.endsWith(".dbml"))) assert.ok(keys.has(finding.path), finding.path);
    assert.equal(checked.result.anchors.tables["customer"]?.path, "domain.dbml");

    client.send({ type: "save", path: running.domainAbs, text: `${DOMAIN}\n// saved\n` });
    assert.equal((await client.next("saved")).path, "domain.dbml");
    assert.match(readFileSync(join(running.project.dir, "domain.dbml"), "utf8"), /saved/);

    client.send({ type: "delete_file", path: running.childAbs, drafts: { [running.entryAbs]: `${MAIN}// dirty\n` } });
    const deleted = await client.next("file_deleted");
    assert.equal(deleted.path, "child.dbml");
    assert.deepEqual(deleted.updates.map((update) => update.path), ["main.dbml"]);
    assert.equal(existsSync(join(running.project.dir, "child.dbml")), false);
    assert.doesNotMatch(readFileSync(join(running.project.dir, "main.dbml"), "utf8"), /use \* from '\.\/child\.dbml'/);

    client.send({ type: "reverse_source", datasource: "broken", schema: "public", dialect: "postgres" });
    const reversed = await client.next("reverse_result");
    assert.equal(reversed.result.ok, false);
    assert.equal(reversed.result.path, "reverse-broken.dbml");
    assert.equal(reversed.result.findings[0]?.code, "CFG-070");
    assert.equal(reversed.result.findings[0]?.path, "reverse-broken.dbml");
    assert.match(reversed.result.findings[0]?.message ?? "", /reverse probe failure/);

    client.send({ type: "check", drafts: {} });
    assert.equal((await client.next("check_result")).result.ok, true);
    assert.equal(client.ws.readyState, WebSocket.OPEN);
  } finally {
    await client?.close();
    await stopServer(running.server);
  }
});
