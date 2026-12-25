/**
 * 治理证据包骨架（M3 · spec §8.2 / C5 + DCMM「制度 + 执行 + 结果」三件套）。
 *
 * 三件套目录：
 *   `evidence/00-制度/`  建模计划、规范包、命名与分层约定（**制度**）
 *   `evidence/10-执行/`  PR 与 CODEOWNERS、评审纪要位、Scorecard 打分表、ChangeSet 列表（**执行**）
 *   `evidence/20-结果/`  说明书快照、覆盖率与归属完整率、findings 闭环记录（**结果**）
 *
 * 确定性纪律（A1）：**不写时间戳、不读时钟、不写随机 id**；同一工程两次生成逐字节一致。
 * 时间与签署人由人在留痕段里填（本模块只出骨架与已知事实）。
 * 目录骨架只是「可开始攒证据」的容器，不编造任何未产生的内容（D28）。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ModelManifest } from "../project/manifest.ts";
import type { Materials } from "../templates/index.ts";
import type { ChangeSet } from "../dsl/change-set.ts";
import { renderChangeSet } from "../dsl/change-set.ts";

export interface EvidenceFile {
  /** 相对证据包根目录的路径（`00-制度/README.md`） */
  path: string;
  content: string;
}

/** 一条可写进证据包的事实（数值来自 coverage/scorecard，不在这里重算） */
export interface EvidenceFact {
  label: string;
  value: string;
}

export interface EvidenceInput {
  manifest: ModelManifest;
  materials?: Materials | undefined;
  /** 四率等结果（由 coverage 算好传入；本模块只排版，避免循环依赖） */
  facts?: readonly EvidenceFact[] | undefined;
  /** 门槛结论（A9） */
  gate?: { pass: boolean; blocking: number; referenceOnly: boolean } | undefined;
  /** Scorecard 摘要（A10） */
  scorecard?: { total: number | null; detail: string } | undefined;
  /** DSL diff（G2）；缺省 = 无变更单基线 */
  changeSet?: ChangeSet | undefined;
}

const md = (title: string, lines: readonly string[]): string => [`# ${title}`, "", ...lines, ""].join("\n");

const factTable = (facts: readonly EvidenceFact[]): string[] =>
  facts.length === 0
    ? ["- 尚无结果事实（覆盖率类判据未计算：缺素材或未跑全量校验）"]
    : [
        "| 指标 | 数值 |",
        "| --- | --- |",
        ...facts.map((f) => `| ${f.label.replace(/\|/g, "\\|")} | ${f.value.replace(/\|/g, "\\|")} |`),
      ];

/**
 * 生成证据包（纯函数）：`evidence/<三件套>/…` 的文件清单。
 * 不写盘、不读时钟；调用方决定落在哪个工程目录。
 */
export function buildEvidencePack(input: EvidenceInput): EvidenceFile[] {
  const { manifest } = input;
  const materials = manifest.inputs.materials;
  const present = input.materials?.present ?? [];
  const files: EvidenceFile[] = [];

  files.push({
    path: "00-制度/README.md",
    content: md("00-制度 · 建模制度与约定（骨架）", [
      `工程：${manifest.name}（版本 ${manifest.version}，范式 ${manifest.paradigm}）`,
      "",
      "本目录收「制度」类证据（DCMM 三级评审要求）：建模计划、规范包、命名与分层约定、评审批准记录。",
      "",
      "| 证据 | 状态 |",
      "| --- | --- |",
      `| 建模计划 | 待填写（谁批准、范围、里程碑） |`,
      `| 企业规范包 | ${manifest.naming_pack ?? "默认规范包（config/naming.default.yaml）"} |`,
      `| 命名与分层约定 | 见规范包 + spec §4 metadata 键表 |`,
      `| 评审批准记录 | 待填写（PR 链接 + approver；CODEOWNERS 见 .github/CODEOWNERS） |`,
      "",
      `> 骨架不含时间戳：时间与签署人由人在本目录留痕（A1 确定性）。`,
    ]),
  });

  files.push({
    path: "10-执行/README.md",
    content: md("10-执行 · 评审与变更（骨架）", [
      `PR 评审载体：findings 导出 \`path:line:code:message\` 行内评论（A7）；派单走 \`.github/CODEOWNERS\`（由 T4 归属表生成）。`,
      "",
      "| 证据 | 状态 |",
      "| --- | --- |",
      `| PR 记录与 CODEOWNERS | ${files.length > 0 ? "CODEOWNERS 已可生成（governance/codeowners.ts）" : "待填"} |`,
      `| 评审纪要 | 待填写 |`,
      `| Scorecard 打分表 | ${input.scorecard ? `总分 ${input.scorecard.total ?? "unknown"}（${input.scorecard.detail}）` : "待生成（M5 已可出分）"} |`,
      `| ChangeSet 列表 | ${input.changeSet ? "见变更记录.md" : "无基线，未计算（GV-013 降 unknown）"} |`,
    ]),
  });

  files.push({
    path: "10-执行/变更记录.md",
    content: md("变更记录（ChangeSet）", [
      input.changeSet ? renderChangeSet(input.changeSet) : "无基线模型，无法计算 ChangeSet（GV-013 降 unknown，D28）。",
      "",
      "> ChangeSet 由 `src/dsl/change-set.ts` 对两份 model JSON 做**确定性**结构 diff（无 git 依赖、无时间戳）。",
    ]),
  });

  files.push({
    path: "10-执行/门槛留痕.md",
    content: md("门槛与模式留痕", [
      input.gate
        ? `- 门槛模式：\`${manifest.gate.mode}\`${input.gate.referenceOnly ? "（仅参考：不阻塞定稿，**必须在此留痕谁批准**）" : ""}`
        : `- 门槛模式：\`${manifest.gate.mode}\``,
      `- block_on：${manifest.gate.block_on.join(",")}`,
      input.gate
        ? `- 结论：${input.gate.pass ? "放行" : "阻塞"}（error 级阻塞项 ${input.gate.blocking} 条）`
        : "- 结论：未运行门槛判定",
      "",
      "> 一期唯一门槛 = error 级 findings = 0；切「仅参考」模式（SC-004）必须在下方写 reason + approved_by。",
      "",
      "| 变更 | reason | approved_by |",
      "| --- | --- | --- |",
      "| （待填写） | | |",
    ]),
  });

  files.push({
    path: "20-结果/README.md",
    content: md("20-结果 · 结果类证据（骨架）", [
      "本目录收「结果」类证据：说明书快照、覆盖率与归属完整率、findings 闭环记录。",
      "",
      `| 证据 | 状态 |`,
      `| --- | --- |`,
      `| 说明书快照 | 按需把 \`docs/\` 导出的说明书副本放这里（带版本号） |`,
      `| 覆盖率与归属完整率 | 见 coverage.md（四率） |`,
      `| findings 闭环记录 | 见 findings.md（阻塞项 + 关闭方式） |`,
      `| 素材版本 | ${materials.length === 0 ? "未声明" : materials.join("、")}（已加载：${present.length > 0 ? present.join("、") : "无"}） |`,
    ]),
  });

  files.push({
    path: "20-结果/coverage.md",
    content: md("覆盖率与归属完整率", [
      ...factTable(input.facts ?? []),
      "",
      "> 口径：业务过程 × 实体/表（D29/O8）；术语挂接率按列；owner 归属按表（表 → domain → 工程三级继承）。",
      "> 分母来自 T1–T4 素材；素材缺失时该指标为 unknown（不猜、不阻塞，R11）。",
    ]),
  });

  files.push({
    path: "20-结果/findings.md",
    content: md("findings 闭环记录", [
      input.gate
        ? `- 当前阻塞项：${input.gate.blocking} 条 error 级${input.gate.blocking === 0 ? "（可定稿）" : "（需逐条关闭后才能 approved）"}`
        : "- 当前阻塞项：未运行全量校验",
      "",
      "| 码号 | 位置 | 关闭方式 | 关闭人 |",
      "| --- | --- | --- | --- |",
      "| （待填写） | | | |",
    ]),
  });

  // 固定顺序（路径字典序）—— 写盘与测试都靠它保证确定性
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * 落盘（唯一有副作用的一步）：返回写出的相对路径。
 * 只创建缺失文件，**不删**已有内容（证据包是 append 语义的容器）。
 */
export function writeEvidencePack(root: string, files: readonly EvidenceFile[]): string[] {
  const written: string[] = [];
  for (const f of files) {
    const full = join(root, f.path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, f.content, "utf8");
    written.push(f.path);
  }
  return written;
}
