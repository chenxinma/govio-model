/**
 * Agent 技能接入（M6，spec §10 `skills/govio-model/`）。
 *
 * 判据三组：
 *   1. 技能文件本身合格：frontmatter 有 `name` / `description`（description 决定何时被加载），
 *      SKILL.md 引用的 references 文件都真实存在（否则模型按路径读会扑空）；
 *   2. 真的被 pi 的 ResourceLoader 加载到（`noSkills: true` + `additionalSkillPaths`），
 *      且 description 含路由信息 —— 不是「写了文件但没接上」；
 *   3. 同一条判据 1 参数化到仓内全部技能（`skills/` 与 `.agents/skills/`）：
 *      目录名 = `frontmatter.name`（清单按 name 去重与路由，不一致等于装了别人），
 *      description ≥ 60 字且含 `Use when`（太短 / 不写何时用，模型不会在正确的时机加载）。
 */
import { strict as assert } from "node:assert";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL_DIR = join(ROOT, "skills/govio-model");
const SKILL_MD = join(SKILL_DIR, "SKILL.md");
const AGENT_SKILLS_DIR = join(ROOT, ".agents/skills");

function parseSkill(text: string, label: string): { fm: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  assert.ok(m, `${label} 必须先有 frontmatter 块（技能清单靠它拿 name/description）`);
  const fm: Record<string, string> = {};
  for (const line of m![1]!.split(/\r?\n/)) {
    const kv = /^([a-zA-Z-]+):\s*(.*)$/.exec(line);
    if (kv) fm[kv[1]!] = kv[2]!.trim();
  }
  return { fm, body: text.slice(m![0].length) };
}

describe("skills/govio-model 技能文件", () => {
  const text = readFileSync(SKILL_MD, "utf8");
  const { fm } = parseSkill(text, "skills/govio-model/SKILL.md");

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

/** 仓内共享技能（`.agents/skills/*`）——目录名即技能名，逐个参数化，避免「新加技能没人守」。 */
const agentSkillNames = existsSync(AGENT_SKILLS_DIR)
  ? readdirSync(AGENT_SKILLS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
  : [];

describe(".agents/skills/* 技能文件（按目录参数化）", () => {
  it("至少有一个共享技能目录（否则下面的遍历空转通过）", () => {
    assert.ok(agentSkillNames.length >= 1, `${AGENT_SKILLS_DIR} 下没有技能目录`);
  });

  for (const name of agentSkillNames) {
    const dir = join(AGENT_SKILLS_DIR, name);
    const file = join(dir, "SKILL.md");
    const label = `.agents/skills/${name}/SKILL.md`;

    it(`${label}：name = 目录名、description ≥ 60 字含 Use when、正文 references 都存在`, () => {
      assert.ok(existsSync(file), `${dir} 缺 SKILL.md：每个技能目录都必须有它，否则 pi 建不出清单项`);
      const text = readFileSync(file, "utf8");
      const { fm, body } = parseSkill(text, label);

      assert.equal(
        fm["name"],
        name,
        `${label} 的 frontmatter.name 必须等于目录名（清单按 name 去重与路由）：实际 ${JSON.stringify(fm["name"])}，目录 ${JSON.stringify(name)}`,
      );

      const desc = fm["description"] ?? "";
      assert.ok(desc.length >= 60, `${label} 的 description 只有 ${desc.length} 字（< 60），模型判不出何时该用：${desc}`);
      assert.match(desc, /Use when/i, `${label} 的 description 必须写「何时用」（Use when …），否则不会被正确时机加载`);

      const refs = [...body.matchAll(/`(references\/[^`]+)`/g)].map((m) => m[1]!);
      const missing = refs.filter((r) => !existsSync(join(dir, r)));
      assert.deepEqual(missing, [], `${label} 正文引用的参考文件缺失：${missing.join(", ")}（模型按路径读会扑空）`);
    });
  }
});
