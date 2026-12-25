/**
 * govio-cli 调用通道（D2/D2b：**只消费不扩展**；凭据只在 CLI 侧，不进 Node 进程）。
 *
 * 三条纪律：
 *   · 只走 `observe info/load/explore` 与 `query`，不新增 CLI 能力；
 *   · 子进程输出按**实测形状**解析（M6 探针，见 roadmap §19）：`observe load` /
 *     `observe info` 打印单个 JSON 对象，`query` 先打印一行 `Result output: … rows: N` 再打印 JSON 数组；
 *   · 失败不抛（D28 降级）：返回 `ok:false` + stderr，由调用方决定降 unknown 还是报 finding。
 */
import { spawnSync } from "node:child_process";

export interface CliRun {
  args: string[];
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
}

/** 可注入的 CLI 通道（单测与 CI 用 stub，不连真实数据库） */
export interface CliRunner {
  run(args: readonly string[]): CliRun;
}

export interface RunnerOptions {
  env?: NodeJS.ProcessEnv;
  /** 单次调用超时（毫秒）；超时按失败处理，不重试（D28） */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;

function runProcess(command: string, prefix: string[], args: readonly string[], opts: RunnerOptions): CliRun {
  const res = spawnSync(command, [...prefix, ...args], {
    encoding: "utf8",
    timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    ...(opts.env ? { env: opts.env } : {}),
    windowsHide: true,
  });
  const stdout = typeof res.stdout === "string" ? res.stdout : "";
  const stderr = typeof res.stderr === "string" ? res.stderr : "";
  const failed = res.error !== undefined || (res.status ?? 1) !== 0;
  return {
    args: [...prefix, ...args],
    ok: !failed,
    code: res.status ?? null,
    stdout,
    stderr: failed && stderr === "" ? String(res.error ?? "") : stderr,
  };
}

/** 真实通道：`GOVIO_CLI` 可覆盖可执行文件名（默认 `govio-cli`，需在 PATH / 已安装） */
export function spawnRunner(command = "govio-cli", opts: RunnerOptions = {}): CliRunner {
  return { run: (args) => runProcess(command, [], args, opts) };
}

/** 测试/CI 通道：`node <script> <args…>`（跨平台，不需要 shebang 与 shell） */
export function nodeScriptRunner(script: string, opts: RunnerOptions = {}): CliRunner {
  return { run: (args) => runProcess(process.execPath, [script], args, opts) };
}

/**
 * 工厂：`GOVIO_CLI_STUB_SCRIPT` → node 脚本通道（CI 用，不连库）；
 * 否则 `GOVIO_CLI` → 默认 `govio-cli`。
 */
export function runnerFromEnv(env: NodeJS.ProcessEnv = process.env, opts: RunnerOptions = {}): CliRunner {
  const stub = env["GOVIO_CLI_STUB_SCRIPT"];
  if (typeof stub === "string" && stub !== "") return nodeScriptRunner(stub, { ...opts, env });
  const command = env["GOVIO_CLI"];
  return spawnRunner(typeof command === "string" && command !== "" ? command : "govio-cli", { ...opts, env });
}

/**
 * 从 CLI stdout 取 JSON。
 * `query` 实测会先打一行 `Result output: … rows: N columns: [...]`，因此必须从第一个
 * `[` 或 `{` 起解析；`observe *` 直接就是 JSON，走整串解析的快路径。
 */
export function parseCliJson(stdout: string): unknown {
  const raw = stdout.trim();
  if (raw === "") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    // 落到「跳过前导通知行」路径
  }
  // `query` 的通知行里自带 `columns: ["n"]`，所以不能按字符首个括号找，要按**行**
  const lines = raw.split(/\r?\n/);
  const at = lines.findIndex((l) => {
    const t = l.trimStart();
    return t.startsWith("[") || t.startsWith("{");
  });
  if (at < 0) return undefined;
  try {
    return JSON.parse(lines.slice(at).join("\n")) as unknown;
  } catch {
    return undefined;
  }
}

/** 小工具：安全的记录判定（rows / columns 解析到处要用） */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function asString(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return undefined;
}

/** 行对象 → 小写键映射（information_schema 的列名大小写随库而变，实测 MySQL 全大写） */
export function lowerRow(row: Record<string, unknown>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k.toLowerCase()] = v === null || v === undefined ? null : String(v);
  }
  return out;
}
