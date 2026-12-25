/**
 * Agent 技能接入（M6，spec §10 `skills/govio-model/`）。
 *
 * 判据两条：
 *   1. 技能文件本身合格：frontmatter 有 `name` / `description`（description 决定何时被加载），
 *      SKILL.md 引用的 references 文件都真实存在（否则模型按路径读会扑空）；
 *   2. 真的被 pi 的 ResourceLoader 加载到（`noSkills: true` + `additionalSkillPaths`），
 *      且 description 含路由信息 —— 不是「写了文件但没接上」。
 */
import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL_DIR = join(ROOT, "skills/govio-model");
const SKILL_MD = join(SKILL_DIR, "SKILL.md");

function frontmatter(text: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  assert.ok(m, "SKILL.md 必须先有 frontmatter 块");
  const out: Record<string, string> = {};
  for (const line of m![1]!.split(/\r?\n/)) {
    const kv = /^([a-zA-Z-]+):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]!] = kv[2]!.trim();
  }
  return out;
}

describe("skills/govio-model 技能文件", () => {
  const text = readFileSync(SKILL_MD, "utf8");
  const fm = frontmatter(text);

  it("frontmatter：name = govio-model，description 带路由信息（做什么 + 何时用）", () => {
    assert.equal(fm["name"], "govio-model");
    const desc = fm["description"] ?? "";
    assert.ok(desc.length >= 60, `description 太短，模型判不出何时该用：${desc}`);
    assert.match(desc, /Use when/i, "description 必须写「何时用」");
    assert.match(desc, /\.dbml|metadata|finding|Scorecard/i, "description 必须写「做什么」");
  });

  it("正文覆盖 spec §10 要求的四件事（DSL 规范 / 继承 / 修正循环 / 无证据不建构件）", () => {
    assert.match(text, /use \* from.*不传递|F6/, "F6：use * from 不传递");
    assert.match(text, /只接受|只收.*string/i, "F2：metadata 值类型约定");
    assert.match(text, /model\.yaml/, "F5：项目级键在 model.yaml");
    assert.match(text, /继承/, "metadata 继承约定");
    assert.match(text, /校验-修正循环|修正循环/, "diags 回喂的校验-修正循环");
    assert.match(text, /无证据不建构件/, "R9 纪律");
    assert.match(text, /Scorecard/, "Scorecard 人判三类");
    assert.match(text, /Abstraction[\s\S]*Readability[\s\S]*Definitions/, "人判三类要逐类给提问与依据");
  });

  it("引用的 references 文件都存在", () => {
    const refs = [...text.matchAll(/`(references\/[^`]+)`/g)].map((m) => m[1]!);
    assert.ok(refs.length >= 2, "SKILL.md 至少要指向两份参考文件");
    const missing = refs.filter((r) => !existsSync(join(SKILL_DIR, r)));
    assert.deepEqual(missing, [], `引用的文件缺失：${missing.join(", ")}`);
  });

  it("pi ResourceLoader 真的加载到该技能（noSkills 仍关全局技能）", async () => {
    const { DefaultResourceLoader, getAgentDir } = await import("@earendil-works/pi-coding-agent");
    const loader = new DefaultResourceLoader({
      cwd: ROOT,
      agentDir: getAgentDir(),
      noSkills: true,
      noExtensions: true,
      noContextFiles: true,
      noPromptTemplates: true,
      additionalSkillPaths: [SKILL_DIR],
    });
    await loader.reload();
    const { skills, diagnostics } = loader.getSkills();
    const hit = skills.find((s) => s.name === "govio-model");
    assert.ok(hit, `技能未被加载；已加载：${skills.map((s) => s.name).join(", ") || "（空）"}；诊断：${JSON.stringify(diagnostics)}`);
    assert.equal(hit!.filePath.replace(/\\/g, "/").endsWith("skills/govio-model/SKILL.md"), true, String(hit!.filePath));
    assert.equal(hit!.description.length > 0, true, "技能 description 要随清单下发（决定路由）");
  });
});
