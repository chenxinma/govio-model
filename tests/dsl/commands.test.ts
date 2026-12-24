import assert from "node:assert/strict";
import test from "node:test";
import { loadCommands, filterCommands, parseSlashCommand } from "../../web/src/commands/registry.ts";

test("斜杠命令：/clear 注册与精确解析", () => {
  const commands = loadCommands();
  const clear = commands.find((c) => c.name === "clear");
  assert.ok(clear);
  assert.deepEqual(parseSlashCommand("/clear", commands), { command: clear, args: "" });
  assert.deepEqual(parseSlashCommand("  /CLEAR  ", commands), { command: clear, args: "" });
  // 前缀模糊不截走：/clear-cache 不当成 /clear
  assert.equal(parseSlashCommand("/clear-cache", commands), null);
  assert.equal(parseSlashCommand("hello", commands), null);
  assert.equal(parseSlashCommand("/unknown", commands), null);
});

test("斜杠命令：过滤与执行 handler", () => {
  const commands = loadCommands();
  assert.equal(filterCommands(commands, "/cl").length, 1);
  assert.equal(filterCommands(commands, "/zzz").length, 0);
  let cleared = 0;
  const clear = commands.find((c) => c.name === "clear");
  clear?.handler?.({ clearSession: () => { cleared++; }, addSystemMessage: () => {} }, "");
  assert.equal(cleared, 1);
});
