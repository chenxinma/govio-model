/**
 * govio 模型工具（Agent 的写入半边，照 govio-map sourceTable 的 tool 形态）。
 *
 * 纪律（与画布 draft 模型咬合）：
 *   · 工具**永不写盘**：渲染 → 校验（同一条 parse→规则链）→ 提案（proposal）→ 用户 Apply → draft。
 *   · execute 里跑校验并把 error/warn findings 回给 Agent —— diags 回喂循环在 tool 层闭合，
 *     Agent 看到违规自己改参数重试，而不是等用户 Apply 后才发现。
 *   · metadata 键的权威在 §4 注册表（D24）：未知键直接拒；值类型走 validateMetadata。
 *   · 「拿不到就省略，不得猜测」写进参数 description —— 三态纪律在 tool 层的体现：
 *     缺键的规则降 unknown 进人工清单，而不是编一个值报假违规。
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { META_KEY_BY_NAME, validateMetadata } from "../src/dsl/metadata.ts";
import {
  applyDslOp, renderRefLine, renderTableBlock,
  type DslOp, type RefSpec, type TableSpec,
} from "../src/dsl/render.ts";
import {
  planRefFileGroups, resolveTableTarget,
  type ProjectFile, type RefFileGroup,
} from "./model-targets.ts";
import { resolveInProject, projectSources, projectDirPrefix } from "./project.ts";
import type { Project } from "./project.ts";
import { runnerFromEnv } from "../src/reverse/cli.ts";
import { SEVERITY_HELP, ruleHelp } from "../src/semantics/explain.ts";
import type { CliRunner } from "../src/reverse/cli.ts";
import { reverseSource } from "../src/reverse/pipeline.ts";
import type { WSProposal } from "../shared/ws-protocol.ts";
import type { WSCheckResult } from "../shared/ws-protocol.ts";

export interface ToolDeps {
  /** 当前工程（可变：切换工程后读新工程；null = 无工程，工具拒绝并提示） */
  getProject(): Project | null;
  /** 服务端已知的最新 drafts（每次 check 更新）；提案以它为基底文本 */
  getDrafts(): Record<string, string>;
  runCheck(drafts: Record<string, string>): WSCheckResult;
  pushProposal(proposal: WSProposal): void;
  /**
   * 轮内同表一次：同一轮（一次 prompt → agent_end）里，同一张表只允许一次修改提案。
   * 返回 false = 本轮该表已提过修改，调用方拒绝并让模型把改动合并成一次。
   * 缺省（未注入）= 不限制（单测/旧接线兼容）。
   */
  claimTableChange?(file: string, table: string): boolean;
  /**
   * 逆向用的 govio-cli 通道（M6）。缺省 = 按环境变量构造：
   * `GOVIO_CLI_STUB_SCRIPT`（CI，不连库）或 `GOVIO_CLI`（默认 govio-cli）。
   * 凭据只在 CLI 侧 —— 本进程不碰任何连接串。
   */
  reverseRunner?: () => CliRunner;
}

const NO_PROJECT = "当前没有打开的工程，拒绝（先 project_create / project_open）";

const MetaValue = Type.Union([Type.String(), Type.Number(), Type.Boolean()]);

const FieldSchema = Type.Object({
  name: Type.String({ description: "列名" }),
  type: Type.String({ description: "类型原文，如 bigint / varchar(32) / decimal(18,2)" }),
  pk: Type.Optional(Type.Boolean({ description: "主键" })),
  increment: Type.Optional(Type.Boolean({ description: "自增" })),
  notNull: Type.Optional(Type.Boolean({ description: "非空" })),
  unique: Type.Optional(Type.Boolean({ description: "唯一" })),
  metadata: Type.Optional(Type.Record(Type.String(), MetaValue, {
    description: "§4 注册表治理键（definition / term_id / …）。拿不到的键**省略**，不得猜测",
  })),
});

const TableSchema = Type.Object({
  name: Type.String({ description: "表名" }),
  metadata: Type.Optional(Type.Record(Type.String(), MetaValue, {
    description: "表级治理键（layer / kind / domain / owner / …）。拿不到的键省略，不得猜测",
  })),
  fields: Type.Array(FieldSchema, { description: "字段定义（顺序 = 意图，渲染不重排）" }),
  note: Type.Optional(Type.String({ description: "表级 Note" })),
});

const RefEndpointSchema = Type.Union([
  Type.Object({
    table: Type.String({ minLength: 1, description: "表名；已有 schema 限定表可写带引号的完整标识符" }),
    field: Type.String({ minLength: 1, description: "单列名" }),
  }),
  Type.Object({
    table: Type.String({ minLength: 1, description: "表名；已有 schema 限定表可写带引号的完整标识符" }),
    fields: Type.Array(Type.String({ minLength: 1 }), {
      minItems: 1,
      description: "复合关系的多列列表，按 DBML 括号内的书写顺序",
    }),
  }),
]);

const RefSchema = Type.Object({
  from: RefEndpointSchema,
  to: RefEndpointSchema,
  relation: Type.Optional(Type.Union([
    Type.Literal("-"), Type.Literal("<"), Type.Literal(">"), Type.Literal("<>"),
  ], { description: "DBML 关系符，缺省 <（左一右多）" })),
  file: Type.Optional(Type.String({ description: "Ref 所在文件；省略时按 FK 所属端点自动定位" })),
});

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

function textResult(text: string) {
  // AgentToolResult 要求 details 键存在（无结构化详情时给 undefined）
  return { content: [{ type: "text" as const, text }], details: undefined };
}

/** 一组同轮、跨文件的变更合并校验，避免新表/导入在另一个文件里却不可见。 */
function validateDrafts(deps: ToolDeps, drafts: Record<string, string>): {
  result: WSCheckResult;
  proposalFindings: WSProposal["findings"];
} {
  const result = deps.runCheck(drafts);
  const proposalFindings = result.findings
    .filter((f) => f.severity === "error" || f.severity === "warn")
    .slice(0, 10)
    .map((f) => ({ code: f.code, severity: f.severity, message: f.message, line: f.line }));
  return { result, proposalFindings };
}

/** 提案文本过同一条 parse→规则链；返回校验结果 + 回喂给 Agent 的 findings 摘要 */
function validateAndCollect(deps: ToolDeps, file: string, newText: string): {
  result: WSCheckResult;
  proposalFindings: WSProposal["findings"];
} {
  return validateDrafts(deps, { ...deps.getDrafts(), [file]: newText });
}

function findingsBlock(proposalFindings: WSProposal["findings"], ok: boolean): string {
  const lines: string[] = [];
  if (!ok) lines.push("parse 失败（提案文本有语法错，先修再重提）");
  if (proposalFindings.length === 0) lines.push("校验：无 error/warn findings");
  else {
    lines.push("校验 findings（用户 Apply 前可见；必须修的问题会阻塞定稿）：");
    for (const f of proposalFindings) {
      const help = ruleHelp(f.code);
      const sev = SEVERITY_HELP[f.severity as keyof typeof SEVERITY_HELP];
      lines.push(
        `  [${sev?.label ?? f.severity}] ${f.code} ${help.title}${f.line !== undefined ? `:${f.line}` : ""} ${f.message}`,
        `    怎么改：${help.fix}`
      );
    }
  }
  return lines.join("\n");
}

/**
 * 工具入参的 file → 客户端闭包里的规范 key（与 ready.files / drafts 同形）。
 * dev 形态下 cwd=web/ 时闭包 key 可能是绝对路径，而 agent 常按工具描述传仓库相对路径；
 * 两者 resolve 到同一绝对路径时必须归一到闭包 key，否则 proposal.path 在客户端
 * files map 里查不到，Apply 永远报 stale。
 */
export function canonicalFileKey(project: Project, file: string, draftKeys: string[]): string {
  const abs = resolveInProject(project, file);
  if (!abs) return file.split("\\").join("/");
  const target = resolve(abs);
  const keys = [...projectSources(project).map((s) => s.path), ...draftKeys];
  for (const key of keys) {
    const kAbs = resolveInProject(project, key);
    if (kAbs && resolve(kAbs) === target) return key;
  }
  return file.split("\\").join("/");
}

export function buildGovioTools(deps: ToolDeps): ToolDefinition[] {
  /**
   * 轮内同表一次（同一轮 = 一次 prompt → agent_end）：占坑成功才允许出提案。
   * 占坑放在 op 已成功应用之后 —— 参数写错/表不存在这类失败不烧掉本轮唯一的那次机会。
   */
  const claimTable = (file: string, table: string):
    | { ok: true }
    | { ok: false; message: string } => {
    if (!deps.claimTableChange || deps.claimTableChange(file, table)) return { ok: true };
    return {
      ok: false,
      message:
        `本轮已对表 ${table} 提过一次修改，拒绝再次提案：请把该表的全部改动合并成一次调用` +
        `（一轮内同一张表只改一次，避免多个提案在同一基底上互相覆盖）。`,
    };
  };

  /** 提案与校验的路径必须是客户端闭包 key（否则 Apply 报文件不在闭包内 / 校验读旧文本） */
  const clientFile = (project: Project, file: string): string =>
    canonicalFileKey(project, file, Object.keys(deps.getDrafts()));

  const baseText = (project: Project, file: string, abs: string): string => {
    for (const [key, text] of Object.entries(deps.getDrafts())) {
      const keyAbs = resolveInProject(project, key);
      if (keyAbs && resolve(keyAbs) === resolve(abs)) return text;
    }
    return readFileSync(abs, "utf8");
  };

  interface PlannedUpdate {
    target: ProjectFile;
    base: string;
    newText: string;
    change: DslOp;
    block: string;
    summary: string;
    op: "create" | "update" | "delete";
  }

  /** 只读评审：把当前 draft 的真实检查结果 + 白话解释返回给 Agent（不写盘、不产生提案） */
  const checkTool = defineTool({
    name: "govio_check",
    label: "Govio Check",
    description:
      "只读运行当前工程的检查链（解析 → 规则），返回当前 draft 的问题清单、白话原因与修改示例。" +
      "评审/解释模型前先调用本工具，不要凭空判断；不写盘、不产生提案。",
    promptGuidelines: [
      "用户要求评审/检查模型时先用 govio_check 拿真实结果，再按「必须修 / 建议修 / 待确认」分组回答",
      "每条问题给出位置、白话原因、怎么改和可复制的 DBML 示例；不要引用内部决策代号",
    ],
    parameters: Type.Object({
      severity: Type.Optional(
        Type.Union(
          ["error", "warn", "info", "unknown"].map((s) => Type.Literal(s)) as [
            ReturnType<typeof Type.Literal<"error">>,
            ReturnType<typeof Type.Literal<"warn">>,
            ReturnType<typeof Type.Literal<"info">>,
            ReturnType<typeof Type.Literal<"unknown">>,
          ],
          { description: "只看某一级别（省略 = 全部）" }
        )
      ),
      limit: Type.Optional(Type.Number({ description: "最多返回多少条（默认 20，最大 100）" })),
    }),
    execute: async (_toolCallId, params) => {
      const project = deps.getProject();
      if (!project) return textResult(NO_PROJECT);
      const result = deps.runCheck(deps.getDrafts());
      const all = result.findings;
      const filtered = params.severity ? all.filter((f) => f.severity === params.severity) : all;
      const limit = Math.min(Math.max(Math.round(params.limit ?? 20), 1), 100);
      const s = result.summary;
      const lines: string[] = [
        `校验结果：${result.ok ? "解析通过" : "解析失败（请先修语法）"}｜` +
          `必须修 ${s.error ?? 0} · 建议修 ${s.warn ?? 0} · 提示 ${s.info ?? 0} · 待确认 ${s.unknown ?? 0}`,
      ];
      if (project.manifest.targets === undefined || project.manifest.targets.length === 0) {
        // 仅提醒 Agent 缺口，不替用户修改配置
        lines.push("提示：model.yaml 未声明 targets（目标方言），方言相关检查标为待确认。");
      }
      if (filtered.length === 0) {
        lines.push(params.severity ? `没有 ${params.severity} 级别的问题。` : "没有发现问题。");
      } else {
        lines.push(`问题清单（按严重度排序，显示 ${Math.min(filtered.length, limit)} / ${filtered.length} 条）：`);
        for (const f of filtered.slice(0, limit)) {
          const help = ruleHelp(f.code);
          const sev = SEVERITY_HELP[f.severity];
          lines.push(
            `[${sev.label}] ${help.title}（${f.code}）${f.path}:${f.line}`,
            `  问题：${f.message}`,
            `  为什么：${help.why}`,
            `  怎么改：${help.fix}`,
            ...(help.example !== undefined ? [`  示例：\n${help.example.split("\n").map((l) => `    ${l}`).join("\n")}`] : [])
          );
        }
        if (filtered.length > limit)
          lines.push(`还有 ${filtered.length - limit} 条未列出（可用 severity 过滤或调大 limit）。`);
      }
      return textResult(lines.join("\n"));
    },
  });

  const upsertTable = defineTool({
    name: "govio_upsert_table",
    label: "Govio Upsert Table",
    description:
      "创建或替换模型工程里的一张表（渲染为规范 DBML 块后 upsert 进目标文件）。" +
      "**只产出提案等用户确认，不写盘**。提案文本当场过 parse→规则链校验，error/warn findings 随结果回给你——有违规就改参数重试。" +
      "metadata 键必须来自 §4 注册表；拿不到的键省略，不得猜测。" +
      "字段顺序 = 你的意图，渲染器不重排；metadata 键序由渲染器确定化。" +
      "已有表自动定位到实际定义文件；新表缺省写 manifest entry，显式 file 优先。",
    promptGuidelines: [
      "改模型一律用 govio_* 工具，不要直接用 edit/write/bash 改 .dbml 文件（draft 模型：用户 Save 是唯一写盘路径）",
      "工具返回的校验 findings 里有 error 时，先修参数再重提提案",
      "复合关系的左右端点都用 fields 数组，例如 {table:'bill_revenue_detail',fields:['bill_period','comp_no']}；单列仍可用 field",
      "Ref 按 FK 所属端点写入其定义文件：> 取左端，< 与 - 取右端；跨文件关系拆成对应文件的提案并补直接 use",
    ],
    parameters: Type.Object({
      file: Type.Optional(Type.String({ description: "新建表的目标文件；修改已有表可省略，工具会自动定位真实定义文件" })),
      table: TableSchema,
      refs: Type.Optional(Type.Array(RefSchema, { description: "随表一起 upsert 的 Ref；支持单列 field 和复合多列 fields" })),
    }),
    execute: async (_toolCallId, params) => {
      const project = deps.getProject();
      if (!project) return textResult(NO_PROJECT);
      const drafts = deps.getDrafts();
      const resolved = resolveTableTarget(project, drafts, params.table.name, params.file, true);
      if (!resolved.ok) return textResult(resolved.error);
      const spec = params.table as TableSpec;
      const refs = (params.refs ?? []) as RefSpec[];
      let refGroups: RefFileGroup[];
      try {
        refGroups = planRefFileGroups(project, drafts, spec, resolved.target, resolved.location, refs);
      } catch (e) {
        return textResult(e instanceof Error ? e.message : String(e));
      }
      const tableKey = resolve(resolved.target.abs);
      const sameGroup = refGroups.find((g) => resolve(g.target.abs) === tableKey);
      const otherGroups = refGroups.filter((g) => resolve(g.target.abs) !== tableKey);
      const updates: PlannedUpdate[] = [];
      const created = resolved.location === undefined;
      const tableChange: DslOp = {
        kind: "upsert_table",
        table: spec,
        ...(sameGroup && sameGroup.refs.length > 0 ? { refs: sameGroup.refs } : {}),
        ...(sameGroup && sameGroup.uses.length > 0 ? { uses: sameGroup.uses } : {}),
      };
      const applied = applyDslOp(resolved.target.text, tableChange);
      if (!applied.ok) return textResult(applied.error);
      updates.push({
        target: resolved.target,
        base: resolved.target.text,
        newText: applied.text,
        change: tableChange,
        block: [
          ...(sameGroup?.uses ?? []).map((use) => `use * from '${use}'`),
          renderTableBlock(spec, resolved.location?.header),
          ...(sameGroup?.refs ?? []).map(renderRefLine),
        ].join("\n"),
        op: created ? "create" : "update",
        summary: `${created ? "新建" : "替换"}表 ${spec.name}（${spec.fields.length} 字段）→ ${resolved.target.file}`,
      });
      for (const group of otherGroups) {
        const change: DslOp = {
          kind: "upsert_refs",
          refs: group.refs,
          ...(group.uses.length > 0 ? { uses: group.uses } : {}),
        };
        const refApplied = applyDslOp(group.target.text, change);
        if (!refApplied.ok) return textResult(refApplied.error);
        updates.push({
          target: group.target,
          base: group.target.text,
          newText: refApplied.text,
          change,
          block: [
            ...group.uses.map((use) => `use * from '${use}'`),
            ...group.refs.map(renderRefLine),
          ].join("\n"),
          op: "update",
          summary: `写入 ${group.refs.length} 条关系 → ${group.target.file}`,
        });
      }
      const claimed = claimTable(resolved.target.file, spec.name);
      if (!claimed.ok) return textResult(claimed.message);
      const checkDrafts: Record<string, string> = { ...drafts };
      for (const update of updates) {
        for (const key of Object.keys(checkDrafts)) {
          const keyAbs = resolveInProject(project, key);
          if (keyAbs && resolve(keyAbs) === resolve(update.target.abs)) delete checkDrafts[key];
        }
        checkDrafts[clientFile(project, update.target.file)] = update.newText;
      }
      const { result, proposalFindings } = validateDrafts(deps, checkDrafts);
      for (const update of updates) {
        deps.pushProposal({
          id: randomUUID(),
          tool: "govio_upsert_table",
          op: update.op,
          path: clientFile(project, update.target.file),
          baseHash: sha256(update.base),
          baseText: update.base,
          newText: update.newText,
          change: update.change,
          block: update.block,
          findings: proposalFindings,
          summary: `${update.summary}${result.ok ? "" : " · parse 失败"}`,
        });
      }
      return textResult([
        `提案已生成（等用户 Apply，未写盘）：${updates.map((u) => u.summary).join("；")}`,
        findingsBlock(proposalFindings, result.ok),
      ].join("\n"));
    },
  });

  const setMetadata = defineTool({
    name: "govio_set_metadata",
    label: "Govio Set Metadata",
    description:
      "给表或字段写一个 §4 注册表治理键（definition / term_id / owner / …）。" +
      "**只产出提案等用户确认，不写盘**；提案当场过 parse→规则链校验。" +
      "未知键拒绝并列出可用键；值类型不符拒绝（validateMetadata 同一条校验）。",
    parameters: Type.Object({
      file: Type.Optional(Type.String({ description: "目标文件；省略时按表名自动定位其实际定义文件" })),
      target: Type.Union([Type.Literal("table"), Type.Literal("field")], { description: "写表级还是字段级" }),
      table: Type.String({ description: "表名" }),
      field: Type.Optional(Type.String({ description: "字段名（target=field 时必填）" })),
      key: Type.String({ description: "§4 注册表键名" }),
      value: MetaValue,
    }),
    execute: async (_toolCallId, params) => {
      const project = deps.getProject();
      if (!project) return textResult(NO_PROJECT);
      const resolved = resolveTableTarget(project, deps.getDrafts(), params.table, params.file, false);
      if (!resolved.ok) return textResult(resolved.error);
      const targetFile = resolved.target;
      const file = clientFile(project, targetFile.file);
      const def = META_KEY_BY_NAME.get(params.key);
      if (!def) {
        const known = [...META_KEY_BY_NAME.keys()].slice(0, 40).join(", ");
        return textResult(`键 ${params.key} 不在 §4 注册表里。可用键（节选）：${known}`);
      }
      const target = params.target as "table" | "field";
      const metaCheck = validateMetadata({
        path: file, line: 1, column: 1,
        metadata: { [params.key]: { value: params.value as string | number | boolean, type: typeof params.value === "string" ? "string" : typeof params.value === "number" ? "number" : "bool" } },
        target,
        subject: target === "table" ? `表 ${params.table}` : `字段 ${params.table}.${params.field ?? "?"}`,
      });
      const metaErrors = metaCheck.filter((f) => f.severity === "error");
      if (metaErrors.length > 0)
        return textResult(`值/类型校验不通过：\n${metaErrors.map((f) => `  ${f.code} ${f.message}`).join("\n")}`);

      let base: string;
      try {
        base = baseText(project, file, targetFile.abs);
      } catch (e) {
        return textResult(`目标文件读不到：${file}（${e instanceof Error ? e.message : String(e)}）`);
      }
      const change: DslOp = {
        kind: "set_metadata",
        target,
        table: params.table,
        key: params.key,
        value: params.value as string | number | boolean,
        ...(target === "field" ? { field: params.field ?? "" } : {}),
      };
      const patched = applyDslOp(base, change);
      if (!patched.ok) return textResult(patched.error);

      const { result, proposalFindings } = validateAndCollect(deps, file, patched.text);
      const line = patched.text.split("\n").find((l) => l.includes(`${params.key}:`)) ?? "";
      const claimed = claimTable(file, params.table);
      if (!claimed.ok) return textResult(claimed.message);
      deps.pushProposal({
        id: randomUUID(),
        tool: "govio_set_metadata",
        op: "update",
        path: file,
        baseHash: sha256(base),
        baseText: base,
        newText: patched.text,
        change,
        block: line.trim(),
        findings: proposalFindings,
        summary: `${params.table}${params.field ? `.${params.field}` : ""} 写 ${params.key} → ${file}`,
      });
      return textResult([
        `提案已生成（等用户 Apply，未写盘）：${params.table}${params.field ? `.${params.field}` : ""} ← ${params.key}`,
        findingsBlock(proposalFindings, result.ok),
      ].join("\n"));
    },
  });

  const removeTable = defineTool({
    name: "govio_remove_table",
    label: "Govio Remove Table",
    description:
      "从模型工程删除一张表块，并顺带删除提及该表的 Ref 行。**只产出提案等用户确认，不写盘**；" +
      "提案当场过 parse→规则链校验（残留 ref 会报出来，据此补 refs 或改表名）。",
    parameters: Type.Object({
      file: Type.Optional(Type.String({ description: "目标文件；省略时按表名自动定位其实际定义文件" })),
      table: Type.String({ description: "要删除的表名" }),
    }),
    execute: async (_toolCallId, params) => {
      const project = deps.getProject();
      if (!project) return textResult(NO_PROJECT);
      const resolved = resolveTableTarget(project, deps.getDrafts(), params.table, params.file, false);
      if (!resolved.ok) return textResult(resolved.error);
      const targetFile = resolved.target;
      const file = clientFile(project, targetFile.file);
      let base: string;
      try {
        base = baseText(project, file, targetFile.abs);
      } catch (e) {
        return textResult(`目标文件读不到：${file}（${e instanceof Error ? e.message : String(e)}）`);
      }
      const change: DslOp = { kind: "remove_table", table: params.table };
      const removed = applyDslOp(base, change);
      if (!removed.ok) return textResult(`Table ${params.table} 不存在于 ${file}，拒绝`);
      const refsRemoved = removed.refsRemoved ?? 0;
      const { result, proposalFindings } = validateAndCollect(deps, file, removed.text);
      const claimed = claimTable(file, params.table);
      if (!claimed.ok) return textResult(claimed.message);
      deps.pushProposal({
        id: randomUUID(),
        tool: "govio_remove_table",
        op: "delete",
        path: file,
        baseHash: sha256(base),
        baseText: base,
        newText: removed.text,
        change,
        block: `（删除表 ${params.table}；顺带删 ${refsRemoved} 行 Ref）`,
        findings: proposalFindings,
        summary: `删除表 ${params.table} → ${file}${refsRemoved > 0 ? `（含 ${refsRemoved} 行 Ref）` : ""}`,
      });
      return textResult([
        `提案已生成（等用户 Apply，未写盘）：删除表 ${params.table}${refsRemoved > 0 ? `（含 ${refsRemoved} 行 Ref）` : ""} → ${file}`,
        findingsBlock(proposalFindings, result.ok),
      ].join("\n"));
    },
  });
  /**
   * 逆向（M6）：经 govio-cli 只读拉源库元数据 → CREATE TABLE → importer.import → 类型归一 → 提议区文本。
   * **不写盘、不改正式模型**：产物是「提议」，Agent 看过证据后自己决定要不要逐表 upsert 提案。
   */
  const reverseSourceTool = defineTool({
    name: "govio_reverse_source",
    label: "Govio Reverse Source",
    description:
      "经 govio-cli 逆向一个数据源的若干表（只读；凭据只在 CLI 侧，不进本进程）。" +
      "产出**提议区** DBML：表级 source/evidence/confidence、ref 级 cardinality: unknown + evidence 已回填，" +
      "并附证据台账与 findings。**不写盘、不进正式模型**；不要自己编造基数或证据。" +
      "看完证据后用 govio_upsert_table / govio_set_metadata 逐表提交提案（用户 Apply 后才进 buffer）。",
    promptGuidelines: [
      "逆向得到的 FK 基数一律 unknown（SQL 不表达基数）→ 交人工确认，不要填 1:N",
      "evidence 只有 name:similarity 不足以定论关系（RV-002）；低置信（<0.6）构件留在提议区（RV-003）",
      "逆向文本是提议：不要直接把它当正式模型写进工程",
    ],
    parameters: Type.Object({
      datasource: Type.String({ description: "govio-cli 已登记的数据源名（observe info --datasource 可看）" }),
      schema: Type.Optional(Type.String({ description: "源库 schema（可选；DuckDB 默认 main，其余默认 public）" })),
      tables: Type.Optional(Type.Array(Type.String(), { description: "要逆向的表名（省略或空数组 = 该 schema 全部表）" })),
      dialect: Type.Optional(
        Type.Union(
          ["postgres", "mysql", "oracle", "snowflake", "duckdb"].map((d) => Type.Literal(d)) as [
            ReturnType<typeof Type.Literal<"postgres">>,
            ReturnType<typeof Type.Literal<"mysql">>,
            ReturnType<typeof Type.Literal<"oracle">>,
            ReturnType<typeof Type.Literal<"snowflake">>,
            ReturnType<typeof Type.Literal<"duckdb">>,
          ],
          { description: "源库方言（postgres / mysql / oracle / snowflake / duckdb）" }
        )
      ),
    }),
    execute: async (_toolCallId, params) => {
      const project = deps.getProject();
      if (!project) return textResult(NO_PROJECT);
      const runner = deps.reverseRunner ? deps.reverseRunner() : runnerFromEnv();
      const relDir = projectDirPrefix(project.dir);
      const datasource = params.datasource;
      const result = reverseSource({
        runner,
        datasource,
        ...(params.schema !== undefined ? { schema: params.schema } : {}),
        tables: params.tables ?? [],
        ...(params.dialect !== undefined ? { dialect: params.dialect } : {}),
        proposalPath: `${relDir}reverse-${datasource}.dbml`,
      });

      const lines = [
        result.ok
          ? `逆向完成（提议区，未写盘）：${result.tables.length} 表 / ${result.foreignKeys.length} 关系 → ${result.path}`
          : `逆向未完成：${result.findings.map((f) => `${f.code} ${f.message}`).join(" | ")}`,
      ];
      if (result.ok) {
        lines.push(
          `证据台账（${result.evidence.length} 条）：` +
            result.evidence.map((e) => `${e.kind} ⇒ ${e.subject}(conf=${e.confidence})`).join("；"),
          `提议区（${result.proposals.length} 条 pending，采纳才进正式模型）：` +
            result.proposals.map((p) => `${p.kind} ${p.subject}`).join("；"),
          `类型归一改写 ${result.rewrites.length} 处（RV-004 会逐条 info）：` +
            result.rewrites.slice(0, 6).map((r) => `${r.table}.${r.field} ${r.before}→${r.after}`).join("；"),
          "FK 基数一律 unknown（SQL 不表达基数）—— 交人工确认后写 cardinality"
        );
      }
      const props = result.findings.filter((f) => f.severity !== "info" && f.severity !== "unknown").slice(0, 10);
      if (props.length > 0)
        lines.push(`findings：\n${props.map((f) => `  ${f.severity.toUpperCase()} ${f.code} ${f.message}`).join("\n")}`);
      if (result.ok) lines.push("提议区 DSL：", result.dsl);
      return textResult(lines.join("\n"));
    },
  });

  return [checkTool, upsertTable, setMetadata, removeTable, reverseSourceTool];
}
