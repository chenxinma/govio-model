/**
 * DSL metadata 键注册表（spec §4 的机器可读形态）。
 *
 * 三个职责：
 *   1. **登记**：每个键的位置（project/table/field/ref）、值类型、允许值、所属承诺（C1–C5）、
 *      一期还是二期占位（D27/D29：Star 与 Vault 的键**照样登记**，只是规则不加载，
 *      这样二期开规则时既有模型文件不用返工）。
 *   2. **解码**：F2 实测——DBML 自定义属性只接受 string/number/bool，数组字面量报 DSL-3076。
 *      所以所有「列表」类键必须**字符串编码**，由本模块统一 decode（分隔符见下）。
 *   3. **校验**：未知键 = warning（不静默丢弃，spec §4 约定）；类型/允许值不符 = error。
 *
 * 分隔符约定（已写入 spec §4，勿擅改，改了既有模型全部失效）：
 *   逗号 `,`   → synonyms / not_additive_over
 *   大于号 `>` → hierarchy（细→粗）/ dependencies 的条内（determinant>dependent）
 *   逗号+大于号 → dependencies（多条 FD）
 *   JSON 串   → dq_rules / requirement_refs（结构复杂，逗号不够用）
 */
import type { Finding, Severity } from "./types.ts";
import { compareFindings } from "./types.ts";
import type { ModelJson } from "./parse.ts";
import type { Position, PositionIndex } from "./positions.ts";

/** 键可以出现的位置 */
export type MetaTarget = "project" | "table" | "field" | "ref";

/** 值类型：前三种是 DBML 原生支持的（F2），后三种是「字符串编码后再解析」 */
export type MetaValueType =
  | "string" | "number" | "bool"
  | "enum"        // string，但取值受限
  | "list"        // string，按 separator 切分
  | "json"        // string，JSON.parse
  | "fdList";     // string，函数依赖列表（逗号分条、条内 `>`）

export type Commitment = "C1" | "C2" | "C3" | "C4" | "C5";
export type Paradigm = "3nf" | "star" | "datavault";

export interface MetaKeyDef {
  key: string;
  targets: MetaTarget[];
  valueType: MetaValueType;
  /** valueType=enum 时的允许值 */
  allowed?: readonly string[];
  /** valueType=list 时的分隔符 */
  separator?: "," | ">";
  /** 五类承诺归属（D14） */
  commits: Commitment[];
  /** 1 = 一期生效；2 = 二期占位（键可写、规则不跑），见 D27/D29 */
  phase: 1 | 2;
  /** 只对某些范式档位有意义 */
  paradigm?: Paradigm[];
  /** 是否可从 domain 级继承（R14：治理属性太冗长的对策） */
  inheritable?: boolean;
  doc: string;
}

/**
 * §4 键清单。顺序即 spec §4.1 → §4.2 → §4.3，便于对照。
 * phase 2 的键**仍然登记**：写进 DSL 不报未知键，只是一期没有规则消费它。
 */
export const META_KEYS: readonly MetaKeyDef[] = [
  // ---- §4.1 结构与范式语义（C1/C3）----
  { key: "paradigm", targets: ["project", "table"], valueType: "enum", allowed: ["3nf", "star", "datavault"], commits: ["C3"], phase: 1, doc: "范式档位，决定加载哪套规则集（一期只 3nf 生效）" },
  { key: "layer", targets: ["table"], valueType: "enum", allowed: ["source", "vault", "mart"], commits: ["C3"], phase: 1, doc: "分层：贴源 / Vault 集成 / 集市" },
  { key: "domain", targets: ["table"], valueType: "string", commits: ["C1"], phase: 1, doc: "主题域名，用于分组、覆盖矩阵与 CODEOWNERS 路径" },
  { key: "kind", targets: ["table"], valueType: "enum", allowed: ["entity", "fact", "dimension", "hub", "link", "satellite", "pit", "bridge", "code"], commits: ["C3"], phase: 1, doc: "范式构件类型（fact/dimension/hub/link/satellite/pit/bridge 为二期档位）" },
  { key: "business_process", targets: ["table"], valueType: "string", commits: ["C1"], phase: 1, doc: "业务流程清单 ID（T1 素材），覆盖矩阵的行" },
  { key: "grain", targets: ["table"], valueType: "string", commits: ["C3"], phase: 2, paradigm: ["star"], doc: "粒度：一行 = 什么（Star 必检，缺失 = error）" },
  { key: "fact_type", targets: ["table"], valueType: "enum", allowed: ["transaction", "periodic_snapshot", "accumulating_snapshot"], commits: ["C3"], phase: 2, paradigm: ["star"], doc: "事实表三型" },
  { key: "hierarchy", targets: ["table", "field"], valueType: "list", separator: ">", commits: ["C3"], phase: 2, paradigm: ["star"], doc: "层级列表（细 → 粗），可上钻路径的一等键" },
  { key: "measure", targets: ["field"], valueType: "bool", commits: ["C3"], phase: 2, paradigm: ["star"], doc: "是否度量列" },
  { key: "additivity", targets: ["field"], valueType: "enum", allowed: ["additive", "semi_additive", "non_additive"], commits: ["C3"], phase: 2, paradigm: ["star"], doc: "可加性（I1 交给 caliber 的判据）" },
  { key: "not_additive_over", targets: ["field"], valueType: "list", separator: ",", commits: ["C3"], phase: 2, paradigm: ["star"], doc: "半可加度量不可累加的维度" },
  { key: "degenerate", targets: ["field"], valueType: "bool", commits: ["C3"], phase: 2, paradigm: ["star"], doc: "退化维" },
  { key: "junk", targets: ["field", "table"], valueType: "bool", commits: ["C3"], phase: 2, paradigm: ["star"], doc: "junk 维" },
  { key: "role", targets: ["field"], valueType: "string", commits: ["C3"], phase: 2, paradigm: ["star"], doc: "角色扮演维的角色名" },
  { key: "weighting_factor", targets: ["field"], valueType: "string", commits: ["C3"], phase: 2, paradigm: ["star"], doc: "bridge 表的权重因子（ST-015）" },
  { key: "scd", targets: ["table", "field"], valueType: "enum", allowed: ["0", "1", "2", "3", "valid_from", "valid_to", "is_current"], commits: ["C3"], phase: 2, paradigm: ["star"], doc: "缓慢变化维类型；SCD2 必带 valid_from/valid_to/is_current" },
  { key: "bk", targets: ["field"], valueType: "bool", commits: ["C3"], phase: 2, paradigm: ["datavault"], doc: "Vault 业务键" },
  { key: "sys", targets: ["field"], valueType: "bool", commits: ["C3"], phase: 2, paradigm: ["datavault"], doc: "Vault 系统列（load_dts/hashdiff/record source 等）" },
  { key: "hub", targets: ["table"], valueType: "string", commits: ["C3"], phase: 2, paradigm: ["datavault"], doc: "Satellite 归属的 Hub 名 / Link 连接的 Hub" },
  { key: "dependencies", targets: ["table"], valueType: "fdList", commits: ["C3"], phase: 1, paradigm: ["3nf"], doc: "函数依赖列表（determinant>dependent，多条用逗号）；未声明则 N3-002/003 降 unknown" },
  { key: "cardinality", targets: ["ref"], valueType: "enum", allowed: ["1:1", "1:N", "M:N", "unknown"], commits: ["C3"], phase: 1, doc: "关系基数；**逆向一律 unknown**（D8），人工确认后才升级" },
  { key: "optional", targets: ["ref"], valueType: "bool", commits: ["C3"], phase: 1, doc: "关系是否可选" },
  { key: "evidence", targets: ["ref", "table"], valueType: "string", commits: ["C3"], phase: 1, doc: "证据来源：graph:RELATES_TO / explore:overlap=0.83 / name:similarity=0.91 / human" },
  { key: "confidence", targets: ["ref", "table"], valueType: "number", commits: ["C3"], phase: 1, doc: "置信度 0–1；采纳阈值默认 0.6（RV-003）" },
  { key: "source", targets: ["table", "field"], valueType: "string", commits: ["C3", "C4"], phase: 1, doc: "溯源：datasource.schema.table" },
  { key: "derived", targets: ["field"], valueType: "string", commits: ["C3"], phase: 1, doc: "冗余列的推导公式（N3-010：可推导却未标 derived = warn）" },

  // ---- §4.2 语义与标准（C2）----
  { key: "definition", targets: ["table", "field"], valueType: "string", commits: ["C2"], phase: 1, doc: "唯一定义（ISO 11179-4 风格：对象类 + 特性 + 表示）" },
  { key: "term_id", targets: ["table", "field"], valueType: "string", commits: ["C2"], phase: 1, doc: "业务术语表 ID（T2 素材 / TDS 标准），术语挂接率的分母" },
  { key: "synonyms", targets: ["table", "field"], valueType: "list", separator: ",", commits: ["C2"], phase: 1, doc: "同义词/别名，治「订单量 vs 订单数」类命中失败" },
  { key: "standard", targets: ["field"], valueType: "string", commits: ["C2"], phase: 1, doc: "数据标准 ID（**只能引用 TDS 标准，不得在模型里新建**，D21）" },
  { key: "metric_code", targets: ["field"], valueType: "string", commits: ["C2"], phase: 1, doc: "govio 指标 code，口径落模" },
  { key: "code_set", targets: ["field"], valueType: "string", commits: ["C2"], phase: 1, doc: "码值域 ID，枚举来源唯一性" },
  { key: "allowed_values", targets: ["field"], valueType: "list", separator: ",", commits: ["C2"], phase: 1, doc: "码值列的允许值（GL-008：未挂 code_set 时应直接列出）" },
  { key: "unit", targets: ["field"], valueType: "string", commits: ["C2"], phase: 1, doc: "单位/表示类（GL-010：金额需币种、时长需单位、比例需基数）" },

  // ---- §4.3 责任、合规与生命周期（C4/C5）----
  { key: "owner", targets: ["project", "table"], valueType: "string", commits: ["C4"], phase: 1, inheritable: true, doc: "Data Owner（业务，Accountable，唯一）——**不得与 steward/custodian 合并**" },
  { key: "steward", targets: ["project", "table"], valueType: "string", commits: ["C4"], phase: 1, inheritable: true, doc: "Business Data Steward（Responsible，可多个）" },
  { key: "custodian", targets: ["project", "table"], valueType: "string", commits: ["C4"], phase: 1, inheritable: true, doc: "Data Custodian（IT，存储与运维）" },
  { key: "system_of_record", targets: ["project", "table"], valueType: "string", commits: ["C4"], phase: 1, inheritable: true, doc: "权威数据源（DCMM 数据分布 / BCBS 239 授权数据源）" },
  { key: "cde", targets: ["field"], valueType: "bool", commits: ["C4"], phase: 1, doc: "关键数据元素 → 更严阈值与优先校验（DQ-003 强制要有规则）" },
  { key: "sensitivity", targets: ["field"], valueType: "string", commits: ["C4"], phase: 1, doc: "分级分类（GB/T 43697-2024 风格：级别 + 是否个人信息）" },
  { key: "masking", targets: ["field"], valueType: "string", commits: ["C4"], phase: 1, doc: "脱敏说明（GV-009：个人信息缺脱敏或保留期 = error）" },
  { key: "retention", targets: ["table", "field"], valueType: "string", commits: ["C4"], phase: 1, doc: "保留期与销毁策略" },
  { key: "dq_rules", targets: ["table", "field"], valueType: "json", commits: ["C4"], phase: 1, doc: "质量规则意图声明（一期只声明与校验映射，**不执行**，执行在 TDS，D18）" },
  { key: "tds_rule_id", targets: ["table", "field"], valueType: "string", commits: ["C4"], phase: 1, doc: "对应 TDS 已建规则的 ID（DQ-005 drift 比对用）" },
  { key: "known_issue", targets: ["table", "field"], valueType: "string", commits: ["C4"], phase: 1, doc: "已知质量问题标注（DQ-010：长期不合格却未标注 = info）" },
  { key: "update_frequency", targets: ["table"], valueType: "string", commits: ["C4"], phase: 1, doc: "更新频率（ODCS slaProperties 对齐）" },
  { key: "freshness_sla", targets: ["table"], valueType: "string", commits: ["C4"], phase: 1, doc: "时效 SLA（GV-011：两者皆缺 = warn）" },
  { key: "partition_by", targets: ["table"], valueType: "string", commits: ["C3"], phase: 1, doc: "分区/分布键说明（PH-004：大表无声明 = warn）" },
  { key: "timezone", targets: ["field"], valueType: "string", commits: ["C3"], phase: 1, doc: "时间列的时区语义或 UTC 约定（PH-008）" },
  { key: "charset", targets: ["table", "field"], valueType: "string", commits: ["C3"], phase: 1, doc: "字符集（PH-007：跨库迁移到 MySQL/Oracle 时未声明 = info）" },
  { key: "collation", targets: ["table", "field"], valueType: "string", commits: ["C3"], phase: 1, doc: "排序规则（与 charset 同属 PH-007 的声明）" },
  { key: "requirement_refs", targets: ["table", "field"], valueType: "json", commits: ["C5"], phase: 1, doc: "需求 ID（追溯矩阵；CV-004 孤儿元素判据）" },
  { key: "lifecycle_state", targets: ["project", "table"], valueType: "enum", allowed: ["draft", "in_review", "approved", "published", "retired"], commits: ["C5"], phase: 1, doc: "生命周期状态；**定稿需门槛通过 + PR 批准**（GV-012）" },
  { key: "change_set", targets: ["project", "table"], valueType: "string", commits: ["C5"], phase: 1, doc: "变更单号（GV-013：published 后被改却无变更单 = error）" },
];

/** key → 定义（含各 target 的索引） */
export const META_KEY_BY_NAME: ReadonlyMap<string, MetaKeyDef> = new Map(
  META_KEYS.map((d) => [d.key, d])
);

/** 一期生效的键（phase 1）；phase 2 的键可写但一期无规则消费 */
export const phase1Keys = (): readonly MetaKeyDef[] => META_KEYS.filter((d) => d.phase === 1);
export const phase2Keys = (): readonly MetaKeyDef[] => META_KEYS.filter((d) => d.phase === 2);

/** 可从 domain/project 级继承的键（R14 对策：治理属性在主题域声明一次） */
export const inheritableKeys = (): readonly string[] =>
  META_KEYS.filter((d) => d.inheritable).map((d) => d.key);

// ---- 解码 ----

export interface DecodedMeta {
  key: string;
  /** 原始值（DBML 给的 string/number/bool） */
  raw: string | number | boolean;
  /** 解码后的值：list → string[]，json → unknown，fdList → Fd[]，其余原样 */
  value: unknown;
  def?: MetaKeyDef;
  /** 解码失败的原因（不抛，进 findings） */
  decodeError?: string;
}

/** 一条函数依赖：determinant 决定 dependents */
export interface FunctionalDependency {
  determinant: string[];
  dependents: string[];
  raw: string;
}

/** 解码 `dependencies`：`"product_id>product_name,unit_price"` → 一条 FD（左决定右两个） */
export function decodeFdList(raw: string): FunctionalDependency[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((piece) => {
      const [left, right] = piece.split(">");
      const determinant = (left ?? "").split("+").map((s) => s.trim()).filter(Boolean);
      const dependents = (right ?? "").split("+").map((s) => s.trim()).filter(Boolean);
      return { determinant, dependents, raw: piece };
    });
}

/** 按注册表解码一个 metadata 值 */
export function decodeMeta(key: string, raw: string | number | boolean): DecodedMeta {
  const def = META_KEY_BY_NAME.get(key);
  if (!def) return { key, raw, value: raw };

  switch (def.valueType) {
    case "list": {
      if (typeof raw !== "string")
        return { key, raw, value: raw, def, decodeError: `${key} 应为字符串编码的列表（分隔符 "${def.separator}"），实际是 ${typeof raw}` };
      const sep = def.separator ?? ",";
      return { key, raw, value: raw.split(sep).map((s) => s.trim()).filter((s) => s.length > 0), def };
    }
    case "fdList": {
      if (typeof raw !== "string")
        return { key, raw, value: raw, def, decodeError: `${key} 应为字符串编码的 FD 列表，实际是 ${typeof raw}` };
      const fds = decodeFdList(raw);
      const malformed = fds.filter((f) => f.determinant.length === 0 || f.dependents.length === 0);
      return {
        key, raw, value: fds, def,
        ...(malformed.length > 0
          ? { decodeError: `${key} 有 ${malformed.length} 条 FD 缺左部或右部：${malformed.map((m) => m.raw).join(" / ")}（格式：determinant>dependent，多条用逗号，复合键用 +）` }
          : {}),
      };
    }
    case "json": {
      if (typeof raw !== "string") return { key, raw, value: raw, def };
      try {
        return { key, raw, value: JSON.parse(raw), def };
      } catch (e) {
        return { key, raw, value: raw, def, decodeError: `${key} 不是合法 JSON：${e instanceof Error ? e.message : String(e)}` };
      }
    }
    case "enum":
      return { key, raw, value: raw, def };
    case "bool":
      return { key, raw, value: raw === true || raw === "true", def };
    case "number":
      return { key, raw, value: typeof raw === "number" ? raw : Number(raw), def };
    default:
      return { key, raw, value: raw, def };
  }
}

// ---- 校验 ----

export interface ValidateMetaInput {
  /** 出现该 metadata 的对象的工程相对路径与行列（用于 findings 定位） */
  path: string;
  line: number;
  column: number;
  /** DBML 给出的原始 metadata（键 → {value,type}） */
  metadata: Record<string, { value?: unknown; type?: string }>;
  target: MetaTarget;
  /** 对象名，用于 message（如 `customer.code`） */
  subject: string;
}

/**
 * 校验一个对象上的 metadata：未知键 warn、类型不符 error、允许值不符 error、解码失败 warn。
 *
 * 码号用 **`META-` 命名空间**，不占用检查清单的 CM-/GL- 等码组（D24：码号权威在清单）。
 * 本层对应 spec §4「键清单进 JSON Schema，未知键 = warning」，与 141 条规则检查是两层事。
 *
 * 纪律：**不静默丢弃**（spec §4 约定）。未知键也要报出来，因为多半是拼错了键名
 * （`owner_name` 写成 `ownername`），静默丢弃会让治理属性悄悄失效。
 */
export function validateMetadata(input: ValidateMetaInput): Finding[] {
  const out: Finding[] = [];
  const push = (code: string, severity: Severity, message: string) =>
    out.push({ code, severity, path: input.path, line: input.line, column: input.column, message, source: "schema" });

  for (const [key, entry] of Object.entries(input.metadata ?? {})) {
    const def = META_KEY_BY_NAME.get(key);
    const raw = entry?.value as string | number | boolean | undefined;

    if (!def) {
      push("META-001", "warn",
        `${input.subject} 的 metadata 键 "${key}" 未在 §4 注册表中（未知键不静默丢弃；若是拼写错误请改正，若确需新键请先扩注册表）`);
      continue;
    }

    // 位置校验
    if (!def.targets.includes(input.target)) {
      push("META-002", "error",
        `${input.subject} 上的 "${key}" 位置非法：只能用于 ${def.targets.join("/")}，当前是 ${input.target}`);
      continue;
    }

    // DBML 原生类型校验（F2：只可能是 string/number/bool）
    const nativeType = entry?.type;
    const expectNative =
      def.valueType === "bool" ? "bool"
        : def.valueType === "number" ? "number"
        : "string";
    if (nativeType && nativeType !== expectNative) {
      push("META-003", "error",
        `${input.subject} 的 "${key}" 值类型应为 ${expectNative}，实际是 ${nativeType}`);
      continue;
    }

    if (raw === undefined || raw === "") {
      push("META-004", "warn", `${input.subject} 的 "${key}" 值为空`);
      continue;
    }

    // 枚举取值校验
    if (def.valueType === "enum" && def.allowed) {
      const v = String(raw);
      if (!def.allowed.includes(v)) {
        push("META-005", "error",
          `${input.subject} 的 "${key}" 取值 "${v}" 不在允许清单 [${def.allowed.join(" | ")}]`);
        continue;
      }
    }

    // confidence 值域
    if (def.key === "confidence") {
      const n = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 1)
        push("META-006", "error", `${input.subject} 的 confidence 应在 0–1，实际是 ${String(raw)}`);
    }

    // 解码（失败不抛，报 warn）
    const decoded = decodeMeta(key, raw);
    if (decoded.decodeError) push("META-007", "warn", `${input.subject}：${decoded.decodeError}`);

    // 二期占位键：一期不校验，但提示一句，避免以为已生效
    if (def.phase === 2) {
      push("META-008", "info",
        `${input.subject} 的 "${key}" 属 ${def.paradigm?.join("/") ?? "二期"} 档位键，一期只登记不校验（D27/D29），二期启用后生效`);
    }
  }
  return out;
}

/**
 * META- 码表（机器可读，`verify:catalog` 用它守两件事：
 * ① META- 码不与清单码组重叠；② 代码里用的 META- 码都已登记）
 */
export const META_CODES: Readonly<Record<string, string>> = {
  "META-001": "未知 metadata 键（warn，不静默丢弃）",
  "META-002": "键位置非法（error）",
  "META-003": "值类型与注册表不符（error）",
  "META-004": "值为空（warn）",
  "META-005": "枚举取值不在允许清单（error）",
  "META-006": "confidence 越界 0–1（error）",
  "META-007": "多值/JSON/FD 字符串解码失败（warn）",
  "META-008": "使用了二期占位键（info）",
};

// ---- 全模型扫描 ----

function posToFinding(p: Position | undefined, path: string): { path: string; line: number; column: number } {
  return p
    ? { path: p.path, line: p.line, column: p.column }
    : { path, line: 1, column: 1 };
}

/**
 * 扫描整个模型的 metadata，产出 schema 层 findings。
 *
 * **分工边界**：本函数只管「已写的键是否合法」（未知键 / 位置 / 类型 / 枚举值 / 解码）。
 * 「**该有的键没写**」是规则引擎的事（M2：GV-001 缺 owner、GL-002 缺定义、DQ-001 无质量规则），
 * 两层不交叉 —— 否则同一条缺失会被报两次。
 *
 * 定位走 `positions`（F7）：表/字段级 finding 用 database 对象上的 token，
 * 而不是 JSON 导出里的 null；ref 级则直接用 metadata 条目自带的 token（实测存在）。
 */
export function validateModelMetadata(json: ModelJson | undefined, positions: PositionIndex): Finding[] {
  const out: Finding[] = [];

  for (const schema of json?.schemas ?? []) {
    for (const table of schema.tables ?? []) {
      const tName = table.name;
      const tPos = positions.table(tName);

      // 表级 metadata
      const tMeta = table.metadata ?? {};
      const tAnchor = posToFinding(tPos, positions.schema()?.path ?? "<unknown>");
      out.push(...validateMetadata({
        path: tAnchor.path, line: tAnchor.line, column: tAnchor.column,
        metadata: tMeta, target: "table", subject: `表 ${tName}`,
      }));

      // 字段级 metadata
      for (const field of table.fields ?? []) {
        const fPos = positions.field(tName, field.name) ?? tPos;
        const fAnchor = posToFinding(fPos, tAnchor.path);
        out.push(...validateMetadata({
          path: fAnchor.path, line: fAnchor.line, column: fAnchor.column,
          metadata: field.metadata ?? {}, target: "field", subject: `${tName}.${field.name}`,
        }));
      }
    }

    // ref 级 metadata（cardinality / evidence / confidence）
    (schema.refs ?? []).forEach((ref, i) => {
      const meta = ref.metadata ?? {};
      const keys = Object.keys(meta);
      const firstKey = keys[0];
      if (firstKey === undefined) return;
      // ref 在 JSON 里自带 metadata token（实测），拿不到则退回位置索引的 ref 序号
      const firstToken = (meta[firstKey] as { token?: { start?: { line?: number; column?: number }; filepath?: { segments?: string[] } } }).token;
      const anchor = firstToken?.start
        ? {
            path: (firstToken.filepath?.segments ?? []).join("/") || positions.ref(i)?.path || "<unknown>",
            line: firstToken.start.line ?? 1,
            column: firstToken.start.column ?? 1,
          }
        : posToFinding(positions.ref(i), "<unknown>");
      const label = (ref.endpoints ?? [])
        .map((e) => `${e.tableName ?? "?"}.${(e.fieldNames ?? []).join("+")}`)
        .join(" ↔ ") || `#${i}`;
      out.push(...validateMetadata({
        path: anchor.path, line: anchor.line, column: anchor.column,
        metadata: meta, target: "ref", subject: `关系 ${label}`,
      }));
    });
  }

  // 确定性：全局排序（severity → code → path → line → column）
  return out.sort(compareFindings);
}
