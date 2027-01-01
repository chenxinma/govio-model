// 清理构建/打包副产物（.gitignore 已忽略）：tsc in-place 生成的 .js 与打包出的 .tgz。
// 用法：npm run clean。源码仍为 .ts；发布打包前由 npm run build（prepack）重新生成 .js。
import { readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
let removed = 0;

function cleanJs(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) cleanJs(p);
    else if (name.endsWith(".js")) { rmSync(p); removed++; }
  }
}

for (const dir of ["src", "server", "shared"]) cleanJs(join(ROOT, dir));
for (const name of readdirSync(ROOT)) {
  if (name.endsWith(".tgz")) { rmSync(join(ROOT, name)); removed++; }
}
console.log(`clean: 已清理 ${removed} 个生成文件`);
