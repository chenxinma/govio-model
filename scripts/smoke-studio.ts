/**
 * verify:studio —— 三栏工作台服务端的端到端冒烟。
 *
 * Phase 1（draft 模型全链，临时工程在系统 tmp，不碰仓库真源）：
 *   带 `--project` 启动 → ready → check（磁盘）→ check（drafts 覆盖）
 *   → save（唯一写盘路径 + 路径穿越守卫）→ save 后 check 仍命中 → 未知消息容忍。
 * Phase 2（工程管理 / 欢迎态，无参启动）：
 *   无 `--project` → ws 连接无 ready（欢迎态）→ project_list → project_create(blank)
 *   在 `models/<slug>` 生成工程 → ready(+catalog) → check(0 表) → save 写盘 →
 *   project_list 包含它且按 name 排序 → 重名 create 被拒且不覆盖 → project_open 切回
 *   models/sample → 路径穿越被拒 → project_open 切回新建工程。
 * Phase 3（M6 逆向 → 画布，stub govio-cli）：逆向产物作为 drafts 送 check → 画布出节点、
 *   FK 基数 unknown、evidence 可见、锚点能双向定位；磁盘未被改动（提议区不进正式模型）。
 *   结束时删除临时工程目录（不污染仓库；样例工程文件只读不写）。
 * 任何一步不符 → 退出码 1。
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { phase1Keys } from "../src/dsl/metadata.ts";
import { nodeScriptRunner } from "../src/reverse/cli.ts";
import { reverseSource } from "../src/reverse/pipeline.ts";
import { tableAtLine } from "../shared/canvas.ts";
import type { ProjectSummary, WSServerMessage } from "../shared/ws-protocol.ts";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = 5199;

class SmokeError extends Error {}
function fail(msg: string): never {
  throw new SmokeError(msg);
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function portOpen(port: number): Promise<boolean> {
  return new Promise<boolean>((res) => {
    const sock = createConnection(port, "127.0.0.1", () => { sock.end(); res(true); });
    sock.on("error", () => res(false));
  });
}

async function waitForPort(port: number, up: boolean, timeoutMs = 12000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await portOpen(port)) === up) return;
    await sleep(100);
  }
  fail(up ? `server 起不来（端口 ${port}）` : `端口 ${port} 未释放（孤儿 serve 进程？）`);
}

interface WsClient {
  ws: WebSocket;
  /** 收过的全部服务端消息（断言「某消息没出现」用） */
  received: WSServerMessage[];
  next(type: string, timeoutMs?: number): Promise<WSServerMessage>;
  send(msg: unknown): void;
  close(): Promise<void>;
}

async function connectWs(port: number): Promise<WsClient> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox: WSServerMessage[] = [];
  const received: WSServerMessage[] = [];
  const waiters: { type: string; resolve: (m: WSServerMessage) => void }[] = [];
  // 有等待者就直接交给等待者（不进 inbox），否则入 inbox 备用。
  // 否则 waiter 消费过的消息会留在 inbox 被下一次 next() 重复取到（实测踩坑）。
  ws.on("message", (data) => {
    const msg = JSON.parse(String(data)) as WSServerMessage;
    received.push(msg);
    const i = waiters.findIndex((w) => w.type === msg.type);
    if (i >= 0) {
      const [w] = waiters.splice(i, 1);
      w!.resolve(msg);
    } else {
      inbox.push(msg);
    }
  });
  await new Promise<void>((res, rej) => { ws.on("open", () => res()); ws.on("error", rej); });
  const next = (type: string, timeoutMs = 15000): Promise<WSServerMessage> => {
    const i = inbox.findIndex((m) => m.type === type);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]!);
    return new Promise((resolve, reject) => {
      waiters.push({ type, resolve });
      setTimeout(() => reject(new Error(`等 ${type} 超时`)), timeoutMs);
    });
  };
  const send = (msg: unknown): void => ws.send(JSON.stringify(msg));
  const close = (): Promise<void> =>
    new Promise<void>((res) => { ws.once("close", () => res()); ws.close(); });
  return { ws, received, next, send, close };
}

function assertSortedByName(projects: ProjectSummary[], label: string): void {
  const names = projects.map((p) => p.name);
  const sorted = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (JSON.stringify(names) !== JSON.stringify(sorted))
    fail(`${label} 未按 name 排序：${JSON.stringify(names)}`);
}

let server: ChildProcess | null = null;
const cleanups: (() => void)[] = [];
let cleaned = false;
function cleanup(): void {
  if (cleaned) return;
  cleaned = true;
  for (const fn of cleanups) {
    try { fn(); } catch { /* 已清理过 */ }
  }
}
process.on("exit", () => cleanup());

async function startServer(args: string[]): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [join(REPO_ROOT, "server", "serve.ts"), ...args],
    {
      cwd: REPO_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      // 逆向走 stub govio-cli（CI 不连库/不碰凭据）；真实链路用默认 govio-cli
      env: {
        ...process.env,
        GOVIO_CLI_STUB_SCRIPT:
          process.env.GOVIO_CLI_STUB_SCRIPT ?? join(REPO_ROOT, "tests", "fixtures", "reverse", "govio-cli-stub.mjs"),
      },
    }
  );
  // 转发服务端 stderr：冒烟失败时能直接看到服务端视角（GOVIIO_DEBUG=1 加详）
  child.stderr?.on("data", (d: Buffer) => process.stderr.write(d));
  server = child;
  await waitForPort(PORT, true);
  return child;
}

async function main(): Promise<void> {
  // 端口占用 = 上一轮孤儿进程：宁可报错也不连到旧代码的服务端
  if (await portOpen(PORT)) {
    console.error(`✗ 端口 ${PORT} 被占（孤儿 serve 进程？）`);
    process.exit(1);
  }

  const tmpDir = mkdtempSync(join(tmpdir(), "govio-studio-"));
  const suffix = String(process.pid);
  const createdName = `Studio Smoke ${suffix}`;
  const createdSlug = `studio-smoke-${suffix}`;
  const createdDir = join(REPO_ROOT, "models", createdSlug);
  const createdEntryRel = `models/${createdSlug}/main.dbml`;
  const createdEntryKey = "main.dbml";
  rmSync(createdDir, { recursive: true, force: true }); // 上一轮崩溃残留的兜底

  cleanups.push(() => { server?.kill(); });
  cleanups.push(() => rmSync(tmpDir, { recursive: true, force: true }));
  cleanups.push(() => rmSync(createdDir, { recursive: true, force: true }));

  // ============ Phase 1：draft 模型全链（--project 临时工程，行为与现状一致） ============
  writeFileSync(join(tmpDir, "model.yaml"), [
    "name: smoke", "version: \"1.0.0\"", "paradigm: 3nf",
    "inputs:", "  entry: smoke.dbml", "",
  ].join("\n"), "utf8");
  writeFileSync(join(tmpDir, "smoke.dbml"), "Table customer {\n  id int [pk, definition: \"客户ID\"]\n}\n", "utf8");

  await startServer(["--project", tmpDir, "--port", String(PORT)]);
  const c1 = await connectWs(PORT);

  // 1) ready：闭包文件 + 工程名
  const ready = await c1.next("ready") as Extract<WSServerMessage, { type: "ready" }>;
  if (ready.project !== "smoke") fail(`ready.project 错：${ready.project}`);
  if (!ready.manifest || !ready.manifest.text.includes("name: smoke"))
    fail("ready 缺 model.yaml 原文（manifest.text）");
  if (!ready.manifest.path.endsWith("model.yaml"))
    fail(`ready.manifest.path 错：${ready.manifest.path}`);
  const file = ready.files.find((f) => f.path.endsWith("smoke.dbml"));
  if (!file) fail("ready.files 缺 smoke.dbml");
  console.log("✓ ready：闭包 1 文件");

  // 2) check（磁盘）：无违规
  c1.send({ type: "check", drafts: {} });
  const r1 = await c1.next("check_result") as Extract<WSServerMessage, { type: "check_result" }>;
  if (!r1.result.ok) fail(`check 不 ok：${r1.result.findings.map((f) => f.message).join(";")}`);
  if (!r1.result.anchors.tables.customer) fail("anchors 缺 customer 表");
  if (!r1.result.anchors.ranges.customer) fail("ranges 缺 customer 表块范围");
  console.log(`✓ check（磁盘）：ok，tables=${Object.keys(r1.result.anchors.tables).length}，ranges 有 endLine=${r1.result.anchors.ranges.customer.endLine !== undefined}`);

  // 3) check（drafts 覆盖）：黑名单表 tmp 应命中 CM-004（draft 不落盘也生效）
  c1.send({ type: "check", drafts: { [file.path]: "Table tmp {\n  id int [pk, definition: \"x\"]\n}\n" } });
  const r2 = await c1.next("check_result") as Extract<WSServerMessage, { type: "check_result" }>;
  if (!r2.result.findings.some((f) => f.code === "CM-004")) fail(`drafts 覆盖未生效（应命中 CM-004）：${r2.result.findings.map((f) => f.code).join(",")}`);
  console.log("✓ check（drafts 覆盖）：CM-004 命中 tmp");

  // 4) save：唯一写盘路径
  c1.send({ type: "save", path: file.path, text: "Table saved_ok {\n  id int [pk, definition: \"x\"]\n}\n" });
  await c1.next("saved");
  const disk = readFileSync(join(tmpDir, "smoke.dbml"), "utf8");
  if (!disk.includes("Table saved_ok")) fail("save 未落盘");
  console.log("✓ save：落盘成功");

  // 5) save 后 check 仍命中（磁盘态）
  c1.send({ type: "check", drafts: {} });
  const r3 = await c1.next("check_result") as Extract<WSServerMessage, { type: "check_result" }>;
  if (!r3.result.ok || !r3.result.anchors.tables.saved_ok) fail("save 后 check 异常");
  console.log("✓ save 后 check：ok");

  // 6) 路径穿越守卫
  c1.send({ type: "save", path: "../../evil.dbml", text: "x" });
  const err = await c1.next("error");
  if (!/越出/.test((err as Extract<WSServerMessage, { type: "error" }>).message)) fail("路径穿越未被拒绝");
  console.log("✓ save 路径穿越守卫：拒绝");

  // 7) 未知消息类型 → error、连接不断
  c1.send({ type: "nope" });
  const err2 = await c1.next("error");
  if (!/未知消息类型/.test((err2 as Extract<WSServerMessage, { type: "error" }>).message)) fail("未知类型未回 error");
  if (c1.ws.readyState !== WebSocket.OPEN) fail("未知消息后连接被断");
  console.log("✓ 未知消息：回 error、连接保持");

  await c1.close();
  server?.kill();
  server = null;
  await waitForPort(PORT, false);

  // ============ Phase 2：无参启动（欢迎态）+ 工程管理协议 ============
  await startServer(["--port", String(PORT)]);
  const c2 = await connectWs(PORT);

  // 2.1) 无当前工程：连接不发 ready（欢迎态）；project_list 可用
  c2.send({ type: "project_list" });
  const list0 = await c2.next("project_list_result") as Extract<WSServerMessage, { type: "project_list_result" }>;
  if (c2.received.some((m) => m.type === "ready")) fail("无当前工程时连接不应发 ready（应进欢迎态）");
  const sample = list0.projects.find((p) => p.dir === "models/sample");
  if (!sample) fail(`project_list 缺 models/sample：${JSON.stringify(list0.projects)}`);
  if (sample.name !== "sample-3nf") fail(`models/sample 工程名错：${sample.name}`);
  assertSortedByName(list0.projects, "project_list（初始）");
  console.log("✓ 无参启动：连接无 ready（欢迎态），project_list 含 models/sample 且按 name 排序");

  // 2.2) project_create(blank)：固定 models/<slug>，ready 带 catalog
  c2.send({ type: "project_create", name: createdName, entry: "main.dbml", source: { kind: "blank" } });
  const ready2 = await c2.next("ready") as Extract<WSServerMessage, { type: "ready" }>;
  if (ready2.project !== createdName) fail(`新建 ready.project 错：${ready2.project}`);
  if (ready2.entry !== createdEntryKey) fail(`新建 ready.entry 应为工程相对 ${createdEntryKey}，实际 ${ready2.entry}`);
  if (ready2.manifest?.path !== "model.yaml")
    fail(`新建 ready.manifest.path 应为工程相对 model.yaml，实际 ${ready2.manifest?.path}`);
  if (!ready2.manifest.text.includes("paradigm: 3nf"))
    fail("新建 ready.manifest.text 缺 paradigm: 3nf");
  if (!existsSync(join(createdDir, "model.yaml"))) fail("project_create 未在 models/<slug> 写 model.yaml");
  if (!existsSync(join(createdDir, "main.dbml"))) fail("project_create 未在 models/<slug> 写入口 DBML");
  const manifestText = readFileSync(join(createdDir, "model.yaml"), "utf8");
  if (!manifestText.includes('version: "1.0.0"')) fail("新建 model.yaml version 不是 \"1.0.0\"");
  if (!manifestText.includes("paradigm: 3nf")) fail("新建 model.yaml paradigm 不是 3nf");
  if (!manifestText.includes(`entry: ${createdEntryRel}`)) fail("新建 model.yaml inputs.entry 不对");
  if (!manifestText.includes("\n")) fail("新建 model.yaml 缺 LF 换行");
  if (/\d{4}-\d{2}-\d{2}/.test(manifestText)) fail("新建 model.yaml 不应含时间戳（A1 确定性）");
  const blankFile = ready2.files.find((f) => f.path === createdEntryKey);
  if (!blankFile) fail("新建 ready.files 缺入口 DBML");
  if (!blankFile.text.includes("模型入口")) fail("blank 入口应仅含注释头");
  if (!ready2.catalog) fail("ready 缺 catalog");
  const defKey = ready2.catalog.metadataKeys.find((k) => k.key === "definition");
  if (!defKey) fail("catalog.metadataKeys 缺 definition 键");
  if (!defKey.targets.includes("table") || !defKey.targets.includes("field"))
    fail(`catalog definition.targets 不对：${JSON.stringify(defKey.targets)}`);
  if (defKey.valueType !== "string") fail(`catalog definition.valueType 不对：${defKey.valueType}`);
  if (!defKey.hint) fail("catalog definition.hint 应为 META_KEYS 描述");
  if (ready2.catalog.metadataKeys.length !== phase1Keys().length)
    fail(`catalog.metadataKeys 应只含一期键 ${phase1Keys().length} 个，实际 ${ready2.catalog.metadataKeys.length}`);
  for (const phase2Key of ["grain", "measure", "bk"]) {
    if (ready2.catalog.metadataKeys.some((k) => k.key === phase2Key))
      fail(`catalog.metadataKeys 不应含二期键 ${phase2Key}`);
  }
  if (!ready2.catalog.typeHints.includes("bigint")) fail("catalog.typeHints 未读取默认规范包类型清单");
  console.log(`✓ project_create(blank)：models/${createdSlug} 生成 model.yaml + 入口 DBML，catalog 有 ${ready2.catalog.metadataKeys.length} 个一期元数据键 / ${ready2.catalog.typeHints.length} 类型`);

  // 2.3) 新建空工程 check：ok 且 0 表
  c2.send({ type: "check", drafts: {} });
  const r0 = await c2.next("check_result") as Extract<WSServerMessage, { type: "check_result" }>;
  if (!r0.result.ok) fail(`空工程 check 不 ok：${r0.result.findings.map((f) => f.message).join(";")}`);
  const tableCount = Object.keys(r0.result.anchors.tables).length;
  if (tableCount !== 0) fail(`空工程应为 0 表，实际 ${tableCount}`);
  if (!r0.result.findings.some((f) => f.code === "CFG-034"))
    fail(`空工程 check 未合并清单 findings（应含 CFG-034）：${r0.result.findings.map((f) => f.code).join(",")}`);
  console.log("✓ 新建空工程 check：ok，0 表，含合并后的清单 finding（CFG-034）");

  // 2.4) save 写盘到新建工程
  const savedText = "Table smoke_item {\n  id int [pk, definition: \"冒烟主键\"]\n}\n";
  c2.send({ type: "save", path: createdEntryRel, text: savedText });
  const saved = await c2.next("saved") as Extract<WSServerMessage, { type: "saved" }>;
  if (saved.path !== createdEntryKey) fail(`saved.path 应为工程相对 ${createdEntryKey}：${saved.path}`);
  if (readFileSync(join(createdDir, "main.dbml"), "utf8") !== savedText) fail("save 未落盘到新建工程");
  console.log("✓ 新建工程 save：落盘成功");

  // 2.5) project_list 包含新建工程（name/dir/entry 一致且排序）
  c2.send({ type: "project_list" });
  const list1 = await c2.next("project_list_result") as Extract<WSServerMessage, { type: "project_list_result" }>;
  const mine = list1.projects.find((p) => p.dir === `models/${createdSlug}`);
  if (!mine) fail(`project_list 未包含新建工程：${JSON.stringify(list1.projects)}`);
  if (mine.name !== createdName) fail(`新建工程 name 错：${mine.name}`);
  if (mine.entry !== createdEntryRel) fail(`新建工程 entry 错：${mine.entry}`);
  assertSortedByName(list1.projects, "project_list（新建后）");
  console.log("✓ project_list：包含新建工程且按 name 排序");

  // 2.6) 重名 create：报错不覆盖
  c2.send({ type: "project_create", name: createdName, entry: "main.dbml", source: { kind: "blank" } });
  const dup = await c2.next("project_error") as Extract<WSServerMessage, { type: "project_error" }>;
  if (dup.code !== "PROJECT_EXISTS") fail(`重名 create 应回 PROJECT_EXISTS，实际 ${dup.code}：${dup.message}`);
  if (!readFileSync(join(createdDir, "main.dbml"), "utf8").includes("smoke_item"))
    fail("重名 create 覆盖了已有工程");
  console.log("✓ project_create 重名：拒绝且不覆盖");

  // 2.7) project_open 切回 models/sample
  c2.send({ type: "project_open", dir: "models/sample" });
  const readySample = await c2.next("ready") as Extract<WSServerMessage, { type: "ready" }>;
  if (readySample.project !== "sample-3nf") fail(`切 models/sample 后 ready.project 错：${readySample.project}`);
  if (!readySample.files.some((f) => f.path === "main.dbml"))
    fail("切 models/sample 后闭包缺工程相对 main.dbml");
  console.log("✓ project_open models/sample：切工程成功");

  // 2.8) project_open 路径穿越守卫
  for (const bad of ["../", "server", "models/.."]) {
    c2.send({ type: "project_open", dir: bad });
    const pe = await c2.next("project_error") as Extract<WSServerMessage, { type: "project_error" }>;
    if (pe.code !== "PROJECT_OUT_OF_SCOPE")
      fail(`project_open 越界 ${JSON.stringify(bad)} 应回 PROJECT_OUT_OF_SCOPE，实际 ${pe.code}：${pe.message}`);
  }
  // 拒绝后当前工程仍是 models/sample（check 有结果、有表）
  c2.send({ type: "check", drafts: {} });
  const rSample = await c2.next("check_result") as Extract<WSServerMessage, { type: "check_result" }>;
  if (!rSample.result.ok) fail(`切 models/sample 后 check 不 ok：${rSample.result.findings.map((f) => f.message).join(";")}`);
  if (Object.keys(rSample.result.anchors.tables).length === 0) fail("models/sample check 应有表");
  console.log("✓ project_open 路径穿越守卫：../ / server / models/.. 均拒绝，当前工程保持 models/sample");

  // 2.9) project_open 切回新建工程：读到磁盘已保存文本
  c2.send({ type: "project_open", dir: `models/${createdSlug}` });
  const readyBack = await c2.next("ready") as Extract<WSServerMessage, { type: "ready" }>;
  if (readyBack.project !== createdName) fail(`切回新建工程后 ready.project 错：${readyBack.project}`);
  const backFile = readyBack.files.find((f) => f.path === createdEntryKey);
  if (!backFile || !backFile.text.includes("smoke_item")) fail("切回新建工程后未读到磁盘已保存文本");
  console.log("✓ project_open 切回新建工程：成功");

  // 2.10) 报告导出：说明书 12 节 + Scorecard JSON（走同一 checkProject 链）
  c2.send({ type: "export_report", kind: "design-doc", drafts: {} });
  const docMsg = await c2.next("report_exported") as Extract<WSServerMessage, { type: "report_exported" }>;
  if (docMsg.kind !== "design-doc" || docMsg.model !== createdName) fail("导出说明书 kind/model 错");
  if (!docMsg.text.includes("## 1. ") || !docMsg.text.includes("## 12. ")) fail("导出说明书缺 12 节");
  c2.send({ type: "export_report", kind: "scorecard", drafts: {} });
  const scMsg = await c2.next("report_exported") as Extract<WSServerMessage, { type: "report_exported" }>;
  if (scMsg.kind !== "scorecard") fail("导出 scorecard kind 错");
  const sc = JSON.parse(scMsg.text) as { schema?: string };
  if (sc.schema !== "govio-scorecard/v1") fail(`导出 scorecard schema 错：${sc.schema}`);
  console.log("✓ 报告导出：说明书 12 节 + Scorecard JSON");

  // 2.11) M6 逆向 → 画布（stub govio-cli）：提议区文本进 draft，画布出节点、基数 unknown、evidence 可见
  const reverse = reverseSource({
    runner: nodeScriptRunner(join(REPO_ROOT, "tests", "fixtures", "reverse", "govio-cli-stub.mjs")),
    datasource: "shop",
    schema: "sales",
    tables: ["customers", "orders"],
  });
  if (!reverse.ok) fail(`逆向（stub）失败：${reverse.findings.map((f) => f.code + " " + f.message).join(";")}`);
  c2.send({ type: "check", drafts: { [createdEntryRel]: reverse.dsl } });
  const rRev = await c2.next("check_result") as Extract<WSServerMessage, { type: "check_result" }>;
  if (!rRev.result.ok) fail(`逆向 draft check 不 ok：${rRev.result.findings.map((f) => f.message).join(";")}`);
  const revTables = Object.keys(rRev.result.anchors.tables).sort();
  if (JSON.stringify(revTables) !== JSON.stringify(["customers", "orders"]))
    fail(`画布节点应为 customers/orders，实际 ${JSON.stringify(revTables)}`);
  const revModel = rRev.result.model;
  const revTablesJson = revModel?.schemas?.flatMap((s) => s.tables ?? []) ?? [];
  if (revTablesJson.length !== 2 || revTablesJson.some((t) => (t.fields ?? []).length !== 4))
    fail("逆向节点字段数不对（应 2 表 × 4 列）");
  for (const t of revTablesJson) {
    if (String(t.metadata?.["evidence"]?.value ?? "") !== "info_schema:table")
      fail(`节点 ${t.name} 缺表级 evidence（画布上应可见）`);
    if (!String(t.metadata?.["source"]?.value ?? "").startsWith("shop.sales."))
      fail(`节点 ${t.name} 缺 source 溯源`);
  }
  const revRefs = revModel?.schemas?.flatMap((s) => s.refs ?? []) ?? [];
  if (revRefs.length !== 1) fail(`逆向关系应为 1 条，实际 ${revRefs.length}`);
  if (revRefs[0]?.metadata?.["cardinality"]?.value !== "unknown") fail("FK 基数应显示 unknown（D8）");
  if (!String(revRefs[0]?.metadata?.["evidence"]?.value ?? "").startsWith("info_schema:fk:")) fail("ref 级 evidence 应可见");
  // 双向定位：表块行 → 节点
  for (const t of revTables) {
    const range = rRev.result.anchors.ranges[t];
    if (!range) fail(`逆向节点 ${t} 缺块行范围`);
    if (tableAtLine(rRev.result.anchors, range.path, range.startLine) !== t)
      fail(`表块行未映回节点 ${t}（双向定位失效）`);
  }
  // 提议区不进正式模型：磁盘仍是 smoke_item
  if (!readFileSync(join(createdDir, "main.dbml"), "utf8").includes("smoke_item"))
    fail("逆向 draft 污染了磁盘（提议区不得落盘）");
  console.log(`✓ M6 逆向 → 画布：节点 ${revTables.join("/")}，FK 基数 unknown，evidence 可见，双向定位可用，磁盘未改`);

  // 2.12) 逆向 UI 入口的服务端半边：ws reverse_source → reverse_result（提议区，不写盘）
  c2.send({ type: "reverse_source", datasource: "shop", schema: "sales", tables: ["customers", "orders"], dialect: "postgres" });
  const revMsg = await c2.next("reverse_result") as Extract<WSServerMessage, { type: "reverse_result" }>;
  const revRes = revMsg.result;
  if (!revRes.ok || !revRes.dsl) fail(`reverse_source 失败：${revRes.findings.map((f) => f.code + " " + f.message).join(";")}`);
  if (revRes.path !== "reverse-shop.dbml")
    fail(`reverse_result.path 应为工程相对 reverse-shop.dbml：${revRes.path}`);
  if (JSON.stringify(revRes.tables) !== JSON.stringify(["customers", "orders"]))
    fail(`reverse_result.tables 错：${JSON.stringify(revRes.tables)}`);
  if (revRes.evidence.length < 3) fail(`reverse_result.evidence 应 ≥ 3 条，实际 ${revRes.evidence.length}`);
  if (revRes.proposals.length < 2) fail(`reverse_result.proposals 应 ≥ 2 条，实际 ${revRes.proposals.length}`);
  if (!revRes.dsl.includes('"sales"."customers"') || !revRes.dsl.includes('"sales"."orders"'))
    fail("reverse_result.dsl 缺表");
  if (existsSync(join(createdDir, "reverse-shop.dbml"))) fail("reverse_source 不得写盘（提议区不进正式模型）");
  console.log(`✓ 逆向 UI 入口：ws reverse_source → reverse_result（${revRes.tables.length} 表 / ${revRes.evidence.length} 证据 / 未写盘）`);

  await c2.close();
  cleanup();
  console.log("\n✓ verify:studio 全链通过");
}

main()
  .catch((e) => {
    cleanup();
    console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  })
  .then(() => cleanup());
