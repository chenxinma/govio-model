import assert from "node:assert/strict";
import test from "node:test";
import { dirnameOf, normalizeDbmlPath, projectFileKey } from "../../web/src/path.ts";

test("旧绝对路径与数据根相对路径统一为工程相对键", () => {
  const context = {
    entry: "/work/models/demo/main.dbml",
    entryKey: "main.dbml",
    projectDir: "models/demo",
  };
  assert.equal(projectFileKey("/work/models/demo/domain.dbml", context), "domain.dbml");
  assert.equal(projectFileKey("models/demo/domain.dbml", context), "domain.dbml");
  assert.equal(projectFileKey("domain.dbml", context), "domain.dbml");
  assert.equal(projectFileKey("/work/models/demo/model.yaml", context), "model.yaml");
});

test("嵌套入口的旧绝对路径能还原到真正的工程根", () => {
  const context = {
    entry: "/work/models/demo/nested/main.dbml",
    entryKey: "nested/main.dbml",
    projectDir: "models/demo",
  };
  assert.equal(projectFileKey("/work/models/demo/nested/child.dbml", context), "nested/child.dbml");
  assert.equal(projectFileKey("/work/models/demo/domain.dbml", context), "domain.dbml");
});

test("数据根外的工程使用绝对 projectDir，文件键仍工程相对", () => {
  const context = {
    entry: "/package/models/sample/main.dbml",
    entryKey: "main.dbml",
    projectDir: "/package/models/sample",
  };
  assert.equal(projectFileKey("/package/models/sample/crm.dbml", context), "crm.dbml");
  assert.equal(projectFileKey("/package/models/sample/model.yaml", context), "model.yaml");
});

test("工程外配置路径不凭字符串前缀猜进工程", () => {
  const context = { entry: "/work/models/demo/main.dbml", entryKey: "main.dbml", projectDir: "models/demo" };
  assert.equal(projectFileKey("config/naming.default.yaml", context), "config/naming.default.yaml");
  assert.equal(projectFileKey("/work/config/naming.default.yaml", context), "/work/config/naming.default.yaml");
});

test("Windows 盘符大小写与斜杠归一，POSIX 根斜杠不丢失", () => {
  const context = { entry: "D:\\work\\demo\\main.dbml", entryKey: "main.dbml", projectDir: "D:\\work\\demo" };
  assert.equal(projectFileKey("d:\\WORK\\DEMO\\child.dbml", context), "child.dbml");
  assert.equal(dirnameOf("D:\\work\\demo\\main.dbml"), "D:/work/demo");
  assert.equal(dirnameOf("/main.dbml"), "/");
  assert.equal(normalizeDbmlPath("/work/models/demo/../demo/main.dbml"), "/work/models/demo/main.dbml");
});
