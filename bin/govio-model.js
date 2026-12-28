#!/usr/bin/env node
// npx 入口：编译产物是 .js（Node 在 node_modules 下不剥离 .ts 类型，见 tsconfig.build.json）。
// 参数原样透传给 server/serve.ts：`npx govio-model [--project models/sample] [--port 5175] [--host 127.0.0.1]`
import "../server/serve.js";
