/**
 * CM 组：通用与命名（9 条，Tier-0，一期全启用）。
 *
 * 判据来源分两类：
 *   · CM-001/002/005/006/008 —— 判据固定，写死在规则里
 *   · CM-003/004/007/009 —— **判据全部来自企业规范包**（`naming-pack.ts`）。
 *     规范包不可用时这几条降 `unknown` 而不是全报违规：宁可 unknown 不误报（清单 §0）。
 *
 * 定位纪律（F7）：表级规则要报字段问题时，用 `ctx.positions.field(...)` 取字段的真实行列，
 * 而不是笼统钉在表头上 —— 否则 PR 行内评论（A7）指不到具体那一行。
 */
import { note, ok, paramNumber, unknown, violation, violations } from "../rule.ts";
import type { FieldCtx, RuleDefinition, RuleResult, TableCtx, ModelCtx } from "../rule.ts";
import {
  blacklistHit, caseProblem, expectedPrefix, forbiddenUsage, identifierProblem,
  isUsable, precisionProblem, typeAllowed,
} from "../naming-pack.ts";
import type { NamingPack } from "../naming-pack.ts";
import type { Anchor } from "./anchors.ts";
import { fieldAt, tableAt } from "./anchors.ts";

/** 规范包不可用时的统一降级（CM-003/004/007/009 共用） */
function noPack(code: string, pack: NamingPack, at: Anchor): RuleResult {
  if (isUsable(pack)) return ok();
  return unknown(
    `无法判定：未加载企业规范包（当前为内置空包），为避免误报先不检查。` +
    `请在 model.yaml 里用 naming_pack 指向规范包文件，配置好后即可检查`,
    at
  );
}

/** 表名 + 全部字段名，逐个给定位（CM-001/002/003/004 共用遍历） */
function eachName(ctx: TableCtx, fn: (name: string, at: Anchor, isTable: boolean) => RuleResult): RuleResult {
  const results: RuleResult[] = [];
  results.push(fn(ctx.table.name, tableAt(ctx, ctx.table.name), true));
  for (const f of ctx.table.fields ?? [])
    results.push(fn(f.name, fieldAt(ctx, ctx.table.name, f.name), false));
  return violations(results.filter((r) => r.state !== "consistent"));
}

// ---- CM-001 名称非普通标识符（warn）----
const CM001: RuleDefinition = {
  code: "CM-001",
  scope: "table",
  run: (ctx: TableCtx) =>
    eachName(ctx, (name, at) => {
      const problem = identifierProblem(name, ctx.namingPack);
      return problem ? violation(problem, at) : ok();
    }),
};

// ---- CM-002 名称超长（error）----
const CM002: RuleDefinition = {
  code: "CM-002",
  scope: "table",
  run: (ctx: TableCtx) => {
    // 阈值以 checks.default.yaml 的 params 为真源（D30），规范包同名字段只作兜底
    const max = paramNumber(ctx, "max_identifier_chars", ctx.namingPack.max_identifier_chars);
    return eachName(ctx, (name, at) =>
      name.length > max
        ? violation(`名称 "${name}" 长 ${name.length} 个字符，超过上限 ${max}（取最严的 PostgreSQL 63；MySQL 64、Oracle 128）。请缩写到 ${max} 字符以内`, at)
        : ok()
    );
  },
};

// ---- CM-003 命名不符规范包（error）----
const CM003: RuleDefinition = {
  code: "CM-003",
  scope: "table",
  run: (ctx: TableCtx) => {
    const pack = ctx.namingPack;
    const at = tableAt(ctx, ctx.table.name);
    if (!isUsable(pack)) return noPack("CM-003", pack, at);

    const results: RuleResult[] = [];
    // 表名大小写风格
    const tCase = caseProblem(ctx.table.name, pack);
    if (tCase) results.push(violation(`表 "${ctx.table.name}" 命名不符合规范：${tCase}。请改成小写加下划线（snake_case）`, at));

    // 表名前缀 vs kind
    const kind = ctx.str("kind");
    const want = expectedPrefix(kind, pack);
    if (want && !ctx.table.name.startsWith(want))
      results.push(violation(
        `表 "${ctx.table.name}" 声明 kind=${kind}，按规范包应以 "${want}" 开头。请改表名，或确认 kind 是否写对`, at));

    // 表名单复数：只做保守提示（以 s 结尾且规范要求单数）
    if (pack.naming.table_plural === "singular" && /[^s]s$/.test(ctx.table.name))
      results.push(violation(
        `表 "${ctx.table.name}" 以 s 结尾，但规范要求用单数形式。如确为复数语义，请在规范包里把 table_plural 改成 none`, at));

    // 字段名大小写风格 + 禁止前缀
    for (const f of ctx.table.fields ?? []) {
      const fat = fieldAt(ctx, ctx.table.name, f.name);
      const fCase = caseProblem(f.name, pack);
      if (fCase) results.push(violation(`${ctx.table.name}.${f.name} 命名不符合规范：${fCase}。请改成小写加下划线（snake_case）`, fat));
      const lower = f.name.toLowerCase();
      for (const bad of pack.naming.column_forbidden_prefixes) {
        if (lower.startsWith(bad)) {
          results.push(violation(
            `${ctx.table.name}.${f.name} 的列名不要以禁止前缀 "${bad}" 开头（规范包规定）。去掉这个冗余前缀即可`, fat));
          break;
        }
      }
    }
    return violations(results);
  },
};

// ---- CM-004 拼音缩写或无意义名（warn）----
const CM004: RuleDefinition = {
  code: "CM-004",
  scope: "table",
  run: (ctx: TableCtx) => {
    const pack = ctx.namingPack;
    const at = tableAt(ctx, ctx.table.name);
    if (!isUsable(pack)) return noPack("CM-004", pack, at);
    return eachName(ctx, (name, nameAt) => {
      const hit = blacklistHit(name, pack);
      return hit ? violation(hit, nameAt) : ok();
    });
  },
};

// ---- CM-005 同名不同义（error）----
// 判据：不同 domain 下同名表/列，但 definition 或 term_id 不同 → 一个名字两个意思
const CM005: RuleDefinition = {
  code: "CM-005",
  scope: "model",
  run: (ctx: ModelCtx) => {
    const results: RuleResult[] = [];

    // 表级：同名表
    // exactOptionalPropertyTypes：这里字段恒存在（可能为 undefined），故用显式联合而不是可选属性
    const byName = new Map<string, { domain: string | undefined; definition: string | undefined; term: string | undefined; at: Anchor }[]>();
    for (const t of ctx.tables) {
      const meta = t.metadata ?? {};
      const list = byName.get(t.name) ?? [];
      list.push({
        domain: strVal(meta.domain?.value),
        definition: strVal(meta.definition?.value),
        term: strVal(meta.term_id?.value),
        at: tableAt(ctx, t.name),
      });
      byName.set(t.name, list);
    }
    for (const [name, list] of [...byName.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (list.length < 2) continue;
      // 与列级同口径（O15，owner 2026-12-25 追认）：只比较有 definition/term_id 的表；必须跨 domain；
      // 两侧都挂了互不相同的 term_id → 降 info，否则 error
      const withMeaning = list.filter((x) => x.definition !== undefined || x.term !== undefined);
      if (withMeaning.length < 2) continue;
      const domains = new Set(withMeaning.map((x) => x.domain ?? ""));
      if (domains.size < 2) continue;
      const meanings = new Set(withMeaning.map((x) => `${x.definition ?? ""}|${x.term ?? ""}`));
      if (meanings.size <= 1) continue;
      const detail = withMeaning.map((x) => `${x.domain ?? "?"}.${name}→${x.definition ?? x.term ?? "?"}`).join("；");
      const terms = new Set(withMeaning.map((x) => x.term));
      const resolved = withMeaning.every((x) => x.term !== undefined) && terms.size === withMeaning.length;
      results.push(resolved
        ? note(
            `表名 "${name}" 在不同主题域含义不同，但已分别挂 term_id 区分（完成消歧：${[...terms].sort().join(" / ")}）：${detail}`,
            withMeaning[0]!.at
          )
        : violation(
            `表名 "${name}" 在 ${domains.size} 个主题域含义不同（${meanings.size} 种含义），却没有都挂 term_id 区分：${detail}。` +
            `请给每一侧挂上各自的 term_id，或改掉其中一个表名`,
            withMeaning[0]!.at
          ));
    }

    // 列级：跨表同名列但定义不同（只在两边都有定义时才判，避免把「未填」当「不一致」）
    const byField = new Map<string, { table: string; domain: string | undefined; definition: string | undefined; term: string | undefined; at: Anchor }[]>();
    for (const t of ctx.tables) {
      const tDomain = strVal(t.metadata?.domain?.value);
      for (const f of t.fields ?? []) {
        const list = byField.get(f.name) ?? [];
        list.push({
          table: t.name,
          domain: tDomain,
          definition: strVal(f.metadata?.definition?.value),
          term: strVal(f.metadata?.term_id?.value),
          at: fieldAt(ctx, t.name, f.name),
        });
        byField.set(f.name, list);
      }
    }
    for (const [name, list] of [...byField.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (list.length < 2) continue;
      // 至少要有一条带 definition 或 term_id，否则是「都没填」而不是「填得不一样」
      const withMeaning = list.filter((x) => x.definition !== undefined || x.term !== undefined);
      if (withMeaning.length < 2) continue;
      // 清单前提：**不同 domain**。同 domain 内同名列不构成「同名不同义」
      const domains = new Set(withMeaning.map((x) => x.domain ?? ""));
      if (domains.size < 2) continue;

      const meanings = new Set(withMeaning.map((x) => `${x.definition ?? ""}|${x.term ?? ""}`));
      if (meanings.size <= 1) continue;

      const detail = withMeaning.map((x) => `${x.table}.${name}→${x.definition ?? x.term ?? "?"}`).join("；");
      // 已用 term_id 完成消歧（每侧都有且互不相同）→ 降 info，不阻塞。
      // 否则任何真实模型的 name/code/id 列都会报 error，规则会被客户第一时间关掉（已记为 O15）
      const terms = new Set(withMeaning.map((x) => x.term));
      const resolved = withMeaning.every((x) => x.term !== undefined) && terms.size === withMeaning.length;
      results.push(resolved
        ? note(
            `列名 "${name}" 在不同主题域含义不同，但已分别挂 term_id 区分（完成消歧：${[...terms].sort().join(" / ")}）：${detail}`,
            withMeaning[0]!.at
          )
        : violation(
            `列名 "${name}" 在 ${domains.size} 个主题域含义不同（${meanings.size} 种定义），却没有都挂 term_id 区分：${detail}。` +
            `请给每一侧挂上各自的 term_id，或改掉其中一个列名`,
            withMeaning[0]!.at
          ));
    }

    return violations(results);
  },
};

// ---- CM-006 缺 note/定义（warn）----
const CM006: RuleDefinition = {
  code: "CM-006",
  scope: "table",
  run: (ctx: TableCtx) => {
    const results: RuleResult[] = [];
    const tAt = tableAt(ctx, ctx.table.name);
    const tableHas = ctx.str("definition") !== undefined || (ctx.table.note ?? null) !== null;
    if (!tableHas)
      results.push(violation(
        `表 "${ctx.table.name}" 既没有 definition 也没有 Note，读者不知道它是做什么的。请补 definition`, tAt));

    for (const f of ctx.table.fields ?? []) {
      const has = f.metadata?.definition !== undefined || (f.note ?? null) !== null;
      if (!has)
        results.push(violation(
          `${ctx.table.name}.${f.name} 既没有 definition 也没有 note。请补上这一列的业务含义`, fieldAt(ctx, ctx.table.name, f.name)));
    }
    return violations(results);
  },
};

// ---- CM-007 类型不在企业允许清单（error）----
const CM007: RuleDefinition = {
  code: "CM-007",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const pack = ctx.namingPack;
    const at = fieldAt(ctx, ctx.table.name, ctx.field.name);
    if (!isUsable(pack)) return noPack("CM-007", pack, at);
    if (!ctx.typeName) return unknown(`${ctx.table.name}.${ctx.field.name} 没有类型信息，无法检查类型是否合规。请补上列类型`, at);

    const results: RuleResult[] = [];
    const allowed = typeAllowed(ctx.typeName, pack);
    if (allowed === false)
      results.push(violation(
        `${ctx.table.name}.${ctx.field.name} 的类型 "${ctx.typeName}" 不在企业允许的类型清单里（规范包 types.allowed）`, at));

    // 禁用组合：金额用浮点、码值用 text、变长字符无长度。
    // DuckDB 的字符类型不保存长度（逆向产物一律 varchar 无长度）；目标方言只有 duckdb 时豁免长度要求。
    const targets = ctx.manifest.targets ?? [];
    const allowNoLength = targets.length > 0 && targets.every((t) => t === "duckdb");
    const hasLength = (ctx.typeArgs ?? "").trim().length > 0;
    const bad = forbiddenUsage(ctx.typeName, ctx.field.name, hasLength, pack, { allowNoLength });
    if (bad) results.push(violation(`${ctx.table.name}.${ctx.field.name}：${bad}`, at));

    return violations(results);
  },
};

// ---- CM-008 精度/标度不合理（error）----
const CM008: RuleDefinition = {
  code: "CM-008",
  scope: "field",
  run: (ctx: FieldCtx) => {
    const at = fieldAt(ctx, ctx.table.name, ctx.field.name);
    if (!ctx.typeName) return unknown(`${ctx.table.name}.${ctx.field.name} 没有类型信息，无法检查精度/长度。请补上列类型`, at);
    const problem = precisionProblem(ctx.typeName, ctx.typeArgs, ctx.namingPack);
    return problem ? violation(`${ctx.table.name}.${ctx.field.name}：${problem}`, at) : ok();
  },
};

// ---- CM-009 表名与主题域不一致（warn）----
const CM009: RuleDefinition = {
  code: "CM-009",
  scope: "table",
  run: (ctx: TableCtx) => {
    const pack = ctx.namingPack;
    const at = tableAt(ctx, ctx.table.name);
    if (!isUsable(pack)) return noPack("CM-009", pack, at);

    const domain = ctx.str("domain");
    if (!domain) return ok(); // 未声明 domain → 不是本条的职责（GV-015 管归属缺失）
    const prefixes = pack.domain_prefix_by_domain;
    if (Object.keys(prefixes).length === 0)
      return unknown(
        `无法判定：规范包没有配置主题域命名前缀（domain.prefix_by_domain），无法检查表名是否与主题域一致。` +
        `需要时在规范包里补上各主题域的前缀`, at);

    const want = prefixes[domain];
    if (!want) return ok(); // 该 domain 未约定前缀
    if (ctx.table.name.startsWith(want)) return ok();

    // 表名前缀属于别的 domain → 明确的不一致
    const otherDomain = Object.entries(prefixes).find(([d, p]) => p && d !== domain && ctx.table.name.startsWith(p));
    return violation(
      otherDomain
        ? `表 "${ctx.table.name}" 声明 domain=${domain}，但表名前缀 "${otherDomain[1]}" 属于主题域 ${otherDomain[0]}。请改名或修正 domain`
        : `表 "${ctx.table.name}" 声明 domain=${domain}，但表名没有以约定前缀 "${want}" 开头。请改名或确认主题域前缀约定`,
      at
    );
  },
};

function strVal(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

export const CM_RULES: readonly RuleDefinition[] = [
  CM001, CM002, CM003, CM004, CM005, CM006, CM007, CM008, CM009,
];
