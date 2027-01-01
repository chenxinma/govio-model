import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";
import { APPEND_SYSTEM_PROMPT_PATH, loadAppendSystemPrompt } from "../../server/agent.ts";
import { REPO_ROOT } from "../../server/project.ts";

test("Studio 从 config/APPEND_SYSTEM.md 读取合并后的提示词并由 pi 注入", async () => {
  const expected = readFileSync(APPEND_SYSTEM_PROMPT_PATH, "utf8");
  const prompt = loadAppendSystemPrompt();
  assert.equal(prompt, expected);
  assert.match(prompt, /你是 govio-model 数据建模治理工作台里的建模 Agent/);
  assert.match(prompt, /三态纪律：证据不足就省略该 metadata 键/);
  assert.match(prompt, /inputs\.entry/);
  assert.match(prompt, /复合 Ref 的工具入参使用 `fields` 数组/);
  assert.match(prompt, /本地文件访问仅限完成当前建模任务所必需的读取，且必须只读/);
  assert.match(prompt, /读取、检索与引用，严格限定在 `\.\/models` 目录内/);

  const agentDir = mkdtempSync(join(tmpdir(), "govio-agent-prompt-"));
  try {
    const loader = new DefaultResourceLoader({
      cwd: REPO_ROOT,
      agentDir,
      settingsManager: SettingsManager.inMemory(),
      noExtensions: true,
      noSkills: true,
      noContextFiles: true,
      noPromptTemplates: true,
      noThemes: true,
      appendSystemPrompt: [loadAppendSystemPrompt()],
    });
    await loader.reload();
    assert.deepEqual(loader.getAppendSystemPrompt(), [expected]);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("提示词文件缺失或为空时给出明确错误", () => {
  const dir = mkdtempSync(join(tmpdir(), "govio-agent-prompt-error-"));
  try {
    assert.throws(() => loadAppendSystemPrompt(join(dir, "missing.md")), /Studio 系统提示词读取失败/);
    const empty = join(dir, "empty.md");
    writeFileSync(empty, " \n", "utf8");
    assert.throws(() => loadAppendSystemPrompt(empty), /文件为空/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
