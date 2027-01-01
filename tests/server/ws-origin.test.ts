import { strict as assert } from "node:assert";
import test from "node:test";
import { isAllowedWebSocketOrigin } from "../../server/ws-origin.ts";

test("WebSocket Origin：非浏览器无 Origin 与本机页面放行", () => {
  for (const origin of [
    undefined,
    "http://localhost:5173",
    "https://localhost:5175",
    "http://LOCALHOST",
    "http://127.0.0.1:5173",
    "https://127.0.0.2:5175",
    "http://[::1]:5173",
  ]) assert.equal(isAllowedWebSocketOrigin(origin), true, String(origin));
});

test("WebSocket Origin：外部来源、不透明来源与伪装主机拒绝", () => {
  for (const origin of [
    "",
    "null",
    "not an origin",
    "https://attacker.example",
    "http://localhost.attacker.example:5173",
    "http://127.0.0.1.attacker.example:5173",
    "http://localhost@attacker.example",
    "http://attacker@localhost",
    "http://localhost/not-an-origin",
    "http://localhost?x=1",
    "file:///tmp/page.html",
    "ws://localhost:5173",
    null,
    ["http://localhost:5173"],
  ]) assert.equal(isAllowedWebSocketOrigin(origin), false, JSON.stringify(origin));
});
