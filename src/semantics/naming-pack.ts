/**
 * 企业命名与类型规范包（CM-001/002/003/004/007/008/009 的判据来源）。
 *
 * 为什么是配置而不是代码：这七条检查的判据**全部来自企业自有规范**（前缀、大小写风格、
 * 黑名单、类型白名单、精度上限）。硬编码就等于把某一家企业的规范焊死在产品里，
 * 换个客户就得改代码 —— 所以做成可整包替换的 YAML（默认包见 `config/naming.default.yaml`）。
 *
 * 纪律：
 *   · 加载失败/字段缺失 → **降级为「不检查该项」**，不猜、不抛（D28）。
 *     缺规范包时 CM-003/004/007 应降 unknown，而不是全报违规。
 *   · 正则一律预编译并缓存；**用户提供的正则编译失败要报出来**，不能静默失效。
 */
import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import type { Finding, Severity } from "../dsl/types.ts";

export interface IdentifierRules {
  allow_non_ascii: boolean;
  allow_space: boolean;
  allow_hyphen: boolean;
  allow_leading_underscore: boolean;
  reserved_words: string[];
}

export interface NamingRules {
  case_style: "snake_case" | "none";
  /** kind → 期望前缀；空串 = 该 kind 不检查前缀 */
  table_prefix_by_kind: Record<string, string>;
  table_plural: "singular" | "plural" | "none";
  column_forbidden_prefixes: string[];
}

export interface BlacklistRules {
  exact: string[];
  patterns: RegExp[];
  /** 编译失败的原始 pattern（必须暴露，不能静默失效） */
  badPatterns: string[];
  pattern_whitelist: string[];
  forbid_numeric_suffix: boolean;
}

export interface ForbiddenUsage {
  type: string[];
  when_name_matches?: RegExp;
  when_no_length?: boolean;
  message: string;
}

export interface TypeRules {
  /** 空数组 = 不检查类型白名单 */
  allowed: string[];
  forbidden_usage: ForbiddenUsage[];
  require_decimal_precision: boolean;
}

export interface PrecisionRules {
  max_varchar_length: number;
  max_decimal_precision: number;
  max_decimal_scale: number;
}

export interface NamingPack {
  version: number;
  /** 来源路径；内置默认包为 "<builtin>" */
  source: string;
  identifier: IdentifierRules;
  max_identifier_chars: number;
  naming: NamingRules;
  blacklist: BlacklistRules;
  /** domain → 期望前缀；空对象 = CM-009 不检查 */
  domain_prefix_by_domain: Record<string, string>;
  types: TypeRules;
  precision: PrecisionRules;
  /** 加载期 findings（规范包本身写错时要报出来） */
  findings: Finding[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function strArr(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}
function boolOf(v: unknown, dflt: boolean): boolean {
  return typeof v === "boolean" ? v : dflt;
}
function numOf(v: unknown, dflt: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : dflt;
}

/** 编译正则；失败的收进 bad 列表（暴露给用户，不静默丢） */
function compilePatterns(raw: string[], bad: string[]): RegExp[] {
  const out: RegExp[] = [];
  for (const p of raw) {
    try {
      out.push(new RegExp(p, "i"));
    } catch {
      bad.push(p);
    }
  }
  return out;
}

const DEFAULTS = {
  identifier: {
    allow_non_ascii: false,
    allow_space: false,
    allow_hyphen: false,
    allow_leading_underscore: false,
    reserved_words: [] as string[],
  },
  max_identifier_chars: 63,
  naming: {
    case_style: "snake_case" as const,
    table_prefix_by_kind: {} as Record<string, string>,
    table_plural: "none" as const,
    column_forbidden_prefixes: [] as string[],
  },
  blacklist: {
    exact: [] as string[],
    patterns: [] as RegExp[],
    badPatterns: [] as string[],
    pattern_whitelist: [] as string[],
    forbid_numeric_suffix: false,
  },
  domain_prefix_by_domain: {} as Record<string, string>,
  types: {
    allowed: [] as string[],
    forbidden_usage: [] as ForbiddenUsage[],
    require_decimal_precision: true,
  },
  precision: { max_varchar_length: 4000, max_decimal_precision: 38, max_decimal_scale: 18 },
};

/**
 * 从已解析的 YAML 文档构造规范包。
 * 任何缺失字段都退回默认值（= 不检查该项），并把可疑之处记进 findings。
 */
export function fromDocument(doc: unknown, source: string): NamingPack {
  const findings: Finding[] = [];
  const at = (code: string, severity: Severity, message: string) =>
    findings.push({ code, severity, path: source, line: 1, column: 1, message, source: "rule" });

  if (!isRecord(doc)) {
    at("CFG-050", "error", `命名规范包 ${source} 顶层应是键值映射；已退回内置默认，依赖规范包的检查会先标为待确认`);
    return builtinPack(findings);
  }

  const idRaw = isRecord(doc.identifier) ? doc.identifier : undefined;
  const identifier: IdentifierRules = {
    allow_non_ascii: boolOf(idRaw?.allow_non_ascii, DEFAULTS.identifier.allow_non_ascii),
    allow_space: boolOf(idRaw?.allow_space, DEFAULTS.identifier.allow_space),
    allow_hyphen: boolOf(idRaw?.allow_hyphen, DEFAULTS.identifier.allow_hyphen),
    allow_leading_underscore: boolOf(idRaw?.allow_leading_underscore, DEFAULTS.identifier.allow_leading_underscore),
    reserved_words: strArr(idRaw?.reserved_words).map((w) => w.toLowerCase()),
  };

  const nmRaw = isRecord(doc.naming) ? doc.naming : undefined;
  const caseRaw = typeof nmRaw?.case_style === "string" ? nmRaw.case_style : "snake_case";
  const case_style: NamingRules["case_style"] = caseRaw === "snake_case" ? "snake_case" : "none";
  if (caseRaw !== "snake_case" && caseRaw !== "none")
    at("CFG-051", "warn", `naming.case_style "${caseRaw}" 一期不支持（只支持 snake_case / none），已按 none 处理`);

  const prefixRaw = isRecord(nmRaw?.table_prefix_by_kind) ? nmRaw.table_prefix_by_kind : undefined;
  const table_prefix_by_kind: Record<string, string> = {};
  for (const [k, v] of Object.entries(prefixRaw ?? {}))
    if (typeof v === "string") table_prefix_by_kind[k] = v;

  const pluralRaw = typeof nmRaw?.table_plural === "string" ? nmRaw.table_plural : "none";
  const table_plural: NamingRules["table_plural"] =
    pluralRaw === "singular" || pluralRaw === "plural" ? pluralRaw : "none";

  const naming: NamingRules = {
    case_style,
    table_prefix_by_kind,
    table_plural,
    column_forbidden_prefixes: strArr(nmRaw?.column_forbidden_prefixes).map((s) => s.toLowerCase()),
  };

  const blRaw = isRecord(doc.blacklist) ? doc.blacklist : undefined;
  const badPatterns: string[] = [];
  const blacklist: BlacklistRules = {
    exact: strArr(blRaw?.exact).map((s) => s.toLowerCase()),
    patterns: compilePatterns(strArr(blRaw?.patterns), badPatterns),
    badPatterns,
    pattern_whitelist: strArr(blRaw?.pattern_whitelist).map((s) => s.toLowerCase()),
    forbid_numeric_suffix: boolOf(blRaw?.forbid_numeric_suffix, false),
  };
  if (badPatterns.length > 0)
    at("CFG-052", "error", `blacklist.patterns 有 ${badPatterns.length} 条正则编译失败：${badPatterns.join(" | ")}（已跳过，不静默生效）`);

  const domRaw = isRecord(doc.domain) && isRecord((doc.domain as Record<string, unknown>).prefix_by_domain)
    ? ((doc.domain as Record<string, unknown>).prefix_by_domain as Record<string, unknown>)
    : undefined;
  const domain_prefix_by_domain: Record<string, string> = {};
  for (const [k, v] of Object.entries(domRaw ?? {}))
    if (typeof v === "string") domain_prefix_by_domain[k] = v;

  const tyRaw = isRecord(doc.types) ? doc.types : undefined;
  const fuRaw = Array.isArray(tyRaw?.forbidden_usage) ? tyRaw.forbidden_usage : [];
  const forbidden_usage: ForbiddenUsage[] = [];
  fuRaw.forEach((item, i) => {
    if (!isRecord(item)) { at("CFG-053", "warn", `types.forbidden_usage[${i}] 不是对象，已跳过`); return; }
    const types = strArr(item.type).map((s) => s.toLowerCase());
    const message = typeof item.message === "string" ? item.message : "";
    if (types.length === 0 || !message) {
      at("CFG-054", "warn", `types.forbidden_usage[${i}] 缺 type 或 message，已跳过`);
      return;
    }
    let when: RegExp | undefined;
    if (typeof item.when_name_matches === "string") {
      try { when = new RegExp(item.when_name_matches, "i"); }
      catch { at("CFG-055", "error", `types.forbidden_usage[${i}].when_name_matches 正则非法：${item.when_name_matches}`); return; }
    }
    forbidden_usage.push({
      type: types,
      ...(when ? { when_name_matches: when } : {}),
      ...(item.when_no_length === true ? { when_no_length: true } : {}),
      message,
    });
  });

  const types: TypeRules = {
    allowed: strArr(tyRaw?.allowed).map((s) => s.toLowerCase()),
    forbidden_usage,
    require_decimal_precision: boolOf(tyRaw?.require_decimal_precision, true),
  };

  const prRaw = isRecord(doc.precision) ? doc.precision : undefined;

  return {
    version: numOf(doc.version, 1),
    source,
    identifier,
    max_identifier_chars: numOf(doc.max_identifier_chars, DEFAULTS.max_identifier_chars),
    naming,
    blacklist,
    domain_prefix_by_domain,
    types,
    precision: {
      max_varchar_length: numOf(prRaw?.max_varchar_length, DEFAULTS.precision.max_varchar_length),
      max_decimal_precision: numOf(prRaw?.max_decimal_precision, DEFAULTS.precision.max_decimal_precision),
      max_decimal_scale: numOf(prRaw?.max_decimal_scale, DEFAULTS.precision.max_decimal_scale),
    },
    findings,
  };
}

function builtinPack(findings: Finding[]): NamingPack {
  return {
    version: 0,
    source: "<builtin>",
    identifier: { ...DEFAULTS.identifier },
    max_identifier_chars: DEFAULTS.max_identifier_chars,
    naming: { ...DEFAULTS.naming, table_prefix_by_kind: {}, column_forbidden_prefixes: [] },
    blacklist: { ...DEFAULTS.blacklist, exact: [], patterns: [], badPatterns: [], pattern_whitelist: [] },
    domain_prefix_by_domain: {},
    types: { allowed: [], forbidden_usage: [], require_decimal_precision: DEFAULTS.types.require_decimal_precision },
    precision: { ...DEFAULTS.precision },
    findings,
  };
}

/** 从文件加载；失败退回内置默认（相关检查降 unknown，不抛） */
export function loadNamingPack(path: string): NamingPack {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return builtinPack([{
      code: "CFG-056", severity: "warn", path, line: 1, column: 1, source: "rule",
      message: `命名规范包不存在或不可读：${path} —— 已退回内置默认，依赖规范包的检查会先标为待确认，不误报`,
    }]);
  }
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (e) {
    return builtinPack([{
      code: "CFG-057", severity: "error", path, line: 1, column: 1, source: "rule",
      message: `规范包 YAML 解析失败：${e instanceof Error ? e.message : String(e)}`,
    }]);
  }
  return fromDocument(doc, path);
}

/**
 * 规范包是否「有实质内容」——空包时依赖它的检查应降 unknown 而非全报违规。
 * 这是「宁可 unknown 不误报」纪律在配置层的体现。
 */
export function isUsable(pack: NamingPack): boolean {
  return pack.source !== "<builtin>";
}

// ---- 匹配器（规则体只调这些，不自己写正则）----

/** CM-001：是否为普通标识符。返回违规原因，合规则 undefined */
export function identifierProblem(name: string, pack: NamingPack): string | undefined {
  if (name.length === 0) return "名称为空";
  if (!pack.identifier.allow_space && /\s/.test(name)) return `含空格（"${name}"）`;
  if (!pack.identifier.allow_hyphen && name.includes("-")) return `含连字符（"${name}"）`;
  if (!pack.identifier.allow_non_ascii && /[^\x00-\x7F]/.test(name))
    return `含中文或其他非英文字符（"${name}"）；当前规范只允许英文标识符，中文含义请写到 definition 或 Note`;
  if (!pack.identifier.allow_leading_underscore && /^_/.test(name)) return `以下划线开头（"${name}"）`;
  if (pack.identifier.reserved_words.includes(name.toLowerCase()))
    return `"${name}" 是 SQL 保留字（PG/MySQL/Oracle 常用保留字清单）`;
  return undefined;
}

/** CM-003：大小写风格是否合规（snake_case） */
export function caseProblem(name: string, pack: NamingPack): string | undefined {
  if (pack.naming.case_style !== "snake_case") return undefined;
  if (name !== name.toLowerCase()) return `"${name}" 不是全小写（规范要求 snake_case）`;
  if (/[A-Z]/.test(name)) return `"${name}" 含大写字母`;
  if (/__+/.test(name)) return `"${name}" 含连续下划线`;
  if (name.includes(" ") || name.includes(".")) return `"${name}" 含空格或点号`;
  return undefined;
}

/** CM-003：kind → 期望前缀。未配置该 kind 或前缀为空串 → undefined（不检查） */
export function expectedPrefix(kind: string | undefined, pack: NamingPack): string | undefined {
  if (!kind) return undefined;
  const p = pack.naming.table_prefix_by_kind[kind];
  return typeof p === "string" && p.length > 0 ? p : undefined;
}

/** CM-004：是否命中无意义名黑名单。返回命中原因，未命中 undefined */
export function blacklistHit(name: string, pack: NamingPack): string | undefined {
  const lower = name.toLowerCase();
  if (pack.blacklist.exact.includes(lower)) return `"${name}" 命中企业禁用名清单（临时、测试或无意义名）。请换成业务名`;
  if (!pack.blacklist.pattern_whitelist.includes(lower)) {
    for (const re of pack.blacklist.patterns) {
      if (re.test(lower)) {
        // 排除常见合法缩写：全辅音但也可能是真实词（如 "sku" 已在白名单）
        return `"${name}" 疑似拼音首字母缩写或无意义名（命中规则 ${re.source}）。若它确实是合法缩写，请在规范包 blacklist.pattern_whitelist 里加白`;
      }
    }
  }
  if (pack.blacklist.forbid_numeric_suffix && /\d+$/.test(lower) && !/^\d+$/.test(lower))
    return `"${name}" 以数字结尾（像 table1、t_2 这类序号命名）。请改成有业务含义的名称`;
  if (/^\d+$/.test(lower)) return `"${name}" 是纯数字名，请改成有业务含义的名称`;
  return undefined;
}

/**
 * 取基础类型名（去掉参数）。
 *
 * **实测契约（F9）**：DBML 的 `field.type.type_name` **自带参数**（`varchar(32)`、`decimal(18,2)`），
 * `field.type.args` 另外给 `"32"` / `"18,2"`。比对白名单/禁用组合/精度上限时必须先剔参数，否则两头都错：
 *   · `allowed: [varchar]` 永远匹不上 `varchar(32)` → 每一列都误报 CM-007
 *   · `decimal(18,20)`（scale > precision）反而匹不上 `decimal` → 漏报真违规 CM-008
 */
export function baseType(typeName: string): string {
  const i = typeName.indexOf("(");
  return (i >= 0 ? typeName.slice(0, i) : typeName).trim().toLowerCase();
}

/** 从类型字符串里抽参数（`decimal(18,2)` → `"18,2"`）；无参数返回 undefined */
export function argsOf(typeName: string): string | undefined {
  const m = typeName.match(/\(([^)]*)\)/);
  const a = m?.[1]?.trim();
  return a && a.length > 0 ? a : undefined;
}

/** CM-007：类型是否在允许清单。allowed 为空 = 不检查（降 unknown 由调用方决定） */
export function typeAllowed(typeName: string, pack: NamingPack): boolean | undefined {
  if (pack.types.allowed.length === 0) return undefined; // 未配置 → 不检查
  return pack.types.allowed.includes(baseType(typeName)); // F9：必须先剔参数
}

/**
 * CM-007：禁用组合（金额用浮点、码值用 text、变长字符无长度）。
 * `allowNoLength` = 目标方言不需要长度（如仅 DuckDB：字符类型不保存长度），跳过「必须写长度」规则。
 */
export function forbiddenUsage(
  typeName: string,
  fieldName: string,
  hasLength: boolean,
  pack: NamingPack,
  opts: { allowNoLength?: boolean } = {}
): string | undefined {
  const t = baseType(typeName); // F9：剔参数后再比对禁用类型
  for (const rule of pack.types.forbidden_usage) {
    if (!rule.type.includes(t)) continue;
    if (rule.when_no_length === true) {
      if (opts.allowNoLength === true) continue;
      if (!hasLength) return rule.message;
      continue;
    }
    if (rule.when_name_matches && rule.when_name_matches.test(fieldName)) return rule.message;
  }
  return undefined;
}

/** CM-008：精度与标度问题。返回违规原因，合规 undefined */
export function precisionProblem(
  typeName: string,
  args: string | undefined,
  pack: NamingPack
): string | undefined {
  const t = baseType(typeName); // F9
  // args 优先用 DBML 给的；缺失时从类型字符串里抽（两边可能只有一边有）
  const a = (args ?? argsOf(typeName))?.trim();
  const isDecimal = t === "decimal" || t === "numeric";
  const isChar = t === "varchar" || t === "char" || t === "character" || t === "nvarchar" || t === "varbinary";

  if (isDecimal) {
    if (!a) {
      return pack.types.require_decimal_precision
        ? `${t} 未声明 precision（应写成 decimal(总位数,小数位)，如 decimal(18,2)；不写会因各数据库默认精度不同而在迁移时变宽或变窄）`
        : undefined;
    }
    const parts = a.split(",").map((s) => s.trim());
    const precision = Number(parts[0]);
    const scale = parts.length > 1 ? Number(parts[1]) : 0;
    if (!Number.isFinite(precision) || precision <= 0) return `${t} 的总位数非法：${a}（应写成 decimal(总位数,小数位)，如 decimal(18,2)）`;
    if (precision > pack.precision.max_decimal_precision)
      return `${t} 的总位数 ${precision} 超过上限 ${pack.precision.max_decimal_precision}`;
    if (!Number.isFinite(scale) || scale < 0) return `${t} 的小数位非法：${a}（应写成 decimal(总位数,小数位)）`;
    if (scale > precision) return `${t} 的 scale(${scale}) 大于 precision(${precision})（小数位不能大于总位数，例如 decimal(18,2) 才是合法的）`;
    if (scale > pack.precision.max_decimal_scale)
      return `${t} 的小数位 ${scale} 超过上限 ${pack.precision.max_decimal_scale}`;
    return undefined;
  }

  if (isChar && a) {
    const len = Number(a.split(",")[0]);
    if (!Number.isFinite(len)) return `${t} 的长度非法：${a}（应写成 varchar(64) 这类形式）`;
    if (len <= 0) return `${t} 的长度必须大于 0，实际是 ${a}`;
    if (len > pack.precision.max_varchar_length)
      return `${t}(${len}) 超过上限 ${pack.precision.max_varchar_length}，建议改用 text/clob 并说明理由`;
  }
  return undefined;
}
