/**
 * 外部输入（TDS / 图谱）的标准结构与降级契约（D28 + D33 的 M3 半步）。
 *
 * 一期只做 **stub adapter**：M7 接真数据时替换 loader，下游（规则/说明书/证据包）
 * 一行都不用改。标准结构只有这里这一份，规则只认它，不认 TDS 表名（D33）。
 *
 * 时间戳纪律（A1）：本文件**不产生时间**；`fetched_at` 只由数据源显式提供
 * （stub 从文件内容读，真实 adapter 在 M7 显式写入并标注）。
 */

/** TDS 标准（standard 类实体的标准结构，D33） */
export interface TdsStandard {
  standard_id: string;
  name?: string | undefined;
  definition?: string | undefined;
  /** 码值/允许值集合（GL-009 的判据来源） */
  allowed_values?: string[] | undefined;
  /** 版本（drift 比对用，M7 填充） */
  rev?: string | undefined;
  state?: string | undefined;
}

export interface TdsRule {
  rule_id: string;
  table?: string | undefined;
  column?: string | undefined;
  type?: string | undefined;
  threshold?: unknown;
  active?: boolean | undefined;
}

export interface TdsResult {
  rule_id: string;
  pass_rate?: number | undefined;
}

export interface TdsTicket {
  ticket_id: string;
  rule_id?: string | undefined;
  owner?: string | undefined;
  closed_at?: string | undefined;
}

/** 一次拉取的 TDS 快照（5 类实体的标准结构，只用到的几类在这里声明） */
export interface TdsSnapshot {
  standards?: TdsStandard[] | undefined;
  rules?: TdsRule[] | undefined;
  results?: TdsResult[] | undefined;
  tickets?: TdsTicket[] | undefined;
  /** 数据源显式给出的拉取时间（证据可复现，R17）；stub 从文件读 */
  fetched_at?: string | undefined;
}

/** 图谱快照（govio 图谱的只读投影；GL-007/GV-007 的判据来源） */
export interface GraphSnapshot {
  /** 图谱里有、但模型里没挂的标准 ID（XS-003 二期用） */
  standards?: string[] | undefined;
  metrics?: string[] | undefined;
  terms?: string[] | undefined;
  /** 被图谱标为关键数据元素的元素名（`table` 或 `table.field`）→ GV-007 */
  cde?: string[] | undefined;
  /** 图谱里的别名（缺 synonyms 时 GL-007 的证据） */
  aliases?: { term_id: string; aliases: string[] }[] | undefined;
  fetched_at?: string | undefined;
}

/** 外部输入的状态（D28 三态在输入侧的投影） */
export type ExternalStatus = "ok" | "degraded" | "unavailable";

/** adapter 的统一回执：**永不抛错**，失败也是数据 */
export interface ExternalResult<T> {
  status: ExternalStatus;
  snapshot?: T | undefined;
  /** 数据源显式给的时间；没有就不填（不编时间） */
  fetched_at?: string | undefined;
  /** 不可用/降级的原因（人可读，进 unknown 消息） */
  error?: string | undefined;
  cacheHit: boolean;
}
