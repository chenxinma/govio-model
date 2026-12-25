/**
 * 治理属性继承与校验（M3 · R14 第二层 / C4）。
 *
 * 三层继承（第一层在 `project/manifest.ts` 的 `withProjectDefaults`）：
 *
 *   **表级**（DSL metadata）→ **domain 级**（T4 归属表的 domain 行）→ **工程级**（model.yaml）
 *
 * 为什么 domain 级来源是 T4：spec §6.2 把 T4 定义为「owner-steward 归属表」，键就是
 * `domain`。DBML 的 Project 块拒绝自定义属性（实测 F5），层级声明也没有别的合法位置，
 * 所以**主题域的归属只在 T4 声明一次**（R14 的对策），表级可覆盖。
 *
 * 本模块只做「解析 + 校验助手」，不产出 findings（码号归规则所有）：
 *   · {@link resolveGovernance}：给一条表（+ 其 domain）算出三层的有效值与来源；
 *   · `policies` 段：CDE/分级/保留期的判据助手（敏感列关键词、个人信息判定、保留期）；
 *   · 证据包与 CODEOWNERS 在 `evidence.ts` / `codeowners.ts`。
 */
import type { ModelManifest } from "../project/manifest.ts";
import type { Materials } from "../templates/index.ts";

/** 可从三层继承的治理键（spec §4.3；与 metadata.ts 的 inheritable 对齐） */
export const GOV_KEYS = ["owner", "steward", "custodian", "system_of_record"] as const;
export type GovKey = (typeof GOV_KEYS)[number];

/** 有效值的来源层级 */
export type GovSource = "table" | "domain" | "project";

export interface GovValue {
  value: string;
  source: GovSource;
}

export type GovResolution = Partial<Record<GovKey, GovValue>>;

type Meta = Record<string, { value?: unknown; type?: string }> | undefined;

function metaStr(meta: Meta, key: string): string | undefined {
  const v = meta?.[key]?.value;
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s.length > 0 ? s : undefined;
}

/** T4 归属表 → domain → 治理键（domain 行缺失时该 domain 无值，不猜） */
export function domainGovernance(materials: Materials | undefined): Map<string, Partial<Record<GovKey, string>>> {
  const out = new Map<string, Partial<Record<GovKey, string>>>();
  for (const row of materials?.stewards ?? []) {
    if (row.domain.length === 0) continue;
    const entry: Partial<Record<GovKey, string>> = {};
    for (const k of GOV_KEYS) {
      const v: string | undefined = row[k];
      if (v !== undefined && v.length > 0) entry[k] = v;
    }
    out.set(row.domain, entry);
  }
  return out;
}

/**
 * 解析一条表的有效治理属性：表级 → domain（T4）→ 工程级（model.yaml）。
 * 表级永远优先；三层都没有的键不出现在结果里（规则据此判缺失）。
 */
export function resolveGovernance(input: {
  manifest: Pick<ModelManifest, "governance">;
  materials?: Materials | undefined;
  tableMeta: Meta;
  domain?: string | undefined;
}): GovResolution {
  const domainMap = domainGovernance(input.materials);
  const domainEntry = input.domain ? domainMap.get(input.domain) : undefined;
  const out: GovResolution = {};
  for (const k of GOV_KEYS) {
    const own = metaStr(input.tableMeta, k);
    if (own !== undefined) {
      out[k] = { value: own, source: "table" };
      continue;
    }
    const dom = domainEntry?.[k];
    if (dom !== undefined && dom.length > 0) {
      out[k] = { value: dom, source: "domain" };
      continue;
    }
    const proj = input.manifest.governance[k];
    if (proj !== undefined && proj.length > 0) out[k] = { value: proj, source: "project" };
  }
  return out;
}

/** 便捷：只要值（判据用） */
export function govValue(res: GovResolution, key: GovKey): string | undefined {
  return res[key]?.value;
}

/** 便捷：值的来源（说明书「继承」标注用） */
export function govSource(res: GovResolution, key: GovKey): GovSource | undefined {
  return res[key]?.source;
}

// ---- CDE / 分级分类 / 保留期（GV-008/009/010 的判据助手，词表可由 params 覆盖）----

/**
 * 默认「疑似个人信息/敏感」列名词根（**声明式清单，不是启发式猜测**：
 * spec §5 禁止按名称相似度下语义结论，但这里判的是「命中已声明的敏感词 → 要求分级」，
 * 方向相反：命中只是**要求补声明**，不改变模型语义；企业可用 params 完整替换）。
 */
export const DEFAULT_SENSITIVE_KEYWORDS: readonly string[] = [
  "id_card", "idcard", "id_no", "passport", "phone", "mobile", "tel", "email",
  "address", "bank_card", "bankcard", "salary", "wage", "birthday", "birth_date",
  "身份证", "护照", "手机", "电话", "邮箱", "住址", "住址", "银行卡", "工资", "生日",
];

/** 命中敏感词根（大小写无关；词根 = 已声明清单，可配置） */
export function hitsSensitiveName(fieldName: string, keywords: readonly string[]): string | undefined {
  const lower = fieldName.toLowerCase();
  return keywords.find((k) => lower.includes(k.toLowerCase()));
}

/** `sensitivity` 是否声明为个人信息/敏感（GB/T 43697 风格的分级文本） */
export function isPersonalSensitivity(value: string): boolean {
  const v = value.toLowerCase();
  return ["个人信息", "个人敏感", "敏感个人信息", "pii", "personal", "sensitive"].some((k) => v.includes(k.toLowerCase()));
}

/** 保留期是否已声明（字符串非空即算；解析语义留给二期） */
export function hasRetention(value: string | undefined): boolean {
  return value !== undefined && value.trim().length > 0;
}
