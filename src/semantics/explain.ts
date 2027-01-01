/**
 * 规则说明卡：面向模型读者（不要求数据治理背景）的白话解释与修改示例。
 *
 * 单一事实源：Studio findings 详情、Agent 回喂/评审、设计说明书都从这里取，
 * 不在 UI / 技能 / 文档里各写一份。码号 → 说明的键与 `checks.default.yaml` 的
 * 已实现规则一致；`RULE_HELP` 未收录的码号退回按前缀的通用帮助（DSL-/META-/CFG-）。
 *
 * 纯数据、零依赖：web 端可直接 import（vite 允许引 ../src），不依赖 node 运行时。
 */
import type { Severity } from "../dsl/types.ts";

export interface RuleHelp {
  /** 规则码（CM-001 / N3-003 / SC-003 …） */
  code: string;
  /** 分组白话名（命名规范 / 表结构与范式 / …） */
  group: string;
  /** 一句话说清检查什么（不堆术语） */
  title: string;
  /** 为什么这是问题（业务后果；术语首次出现用括号解释） */
  why: string;
  /** 怎么改（可执行步骤） */
  fix: string;
  /** 可复制的 DBML / YAML 示例（无示例时省略） */
  example?: string;
}

/** 严重度的中文含义（UI 徽标、图例、Agent 输出共用） */
export const SEVERITY_HELP: Readonly<Record<Severity, { label: string; hint: string }>> = {
  error: { label: "必须修", hint: "会阻止模型定稿，请先按说明修改" },
  warn: { label: "建议修", hint: "不阻止定稿，但建议处理或在评审中说明原因" },
  info: { label: "提示", hint: "信息说明或已正确处理的记录，通常无需修改" },
  unknown: { label: "待确认", hint: "信息不足，尚未判定；请按说明补充信息或交人工确认" },
};

/** Scorecard 十类的中文名与口径（说明书第 11 节 / 图例用） */
export const CATEGORY_HELP: Readonly<Record<string, { label: string; desc: string }>> = {
  Correctness: { label: "正确性", desc: "实体是否有关联键、列间依赖是否合理、关系是否指得对" },
  Completeness: { label: "完整性", desc: "需求来源、业务过程、责任归属等治理信息是否补齐" },
  Scheme: { label: "结构归属", desc: "主题域划分与归属是否清楚" },
  Structure: { label: "表结构", desc: "主键/唯一约束、范式拆分、关系基数与类型是否合理" },
  Standards: { label: "规范贯标", desc: "命名、类型与术语是否符合企业规范" },
  Consistency: { label: "一致性", desc: "跨表/跨层的同名、同码值、同一定义是否一致" },
  Data: { label: "物理数据", desc: "目标方言下的索引、分区、时区等物理落地问题" },
  Abstraction: { label: "抽象合理性（人工）", desc: "实体粒度是否贴合业务对象（需人工裁决）" },
  Readability: { label: "可读性（人工）", desc: "不看说明能否从表名/列名读懂含义（需人工裁决）" },
  Definitions: { label: "定义质量（人工）", desc: "定义是否完整、无循环、无歧义（需人工裁决）" },
};

const h = (code: string, group: string, title: string, why: string, fix: string, example?: string): RuleHelp => ({
  code, group, title, why, fix, ...(example !== undefined ? { example } : {}),
});

const LIST: readonly RuleHelp[] = [
  // ---- CM 命名与规范 ----
  h("CM-001", "命名规范", "名称不是普通标识符",
    "名称里有空格、连字符、中文或以数字/下划线开头，或撞上数据库保留字；导出多种数据库 DDL 时会因引号规则不同而报错。",
    "把表名/列名改成小写英文加下划线的普通名称；中文含义写到 definition 或 Note 里。",
    'Table customer_order {\n  customer_order_no varchar(32) [pk]\n}'),
  h("CM-002", "命名规范", "名称太长",
    "名称超过 63 个字符（PostgreSQL 上限；MySQL 64、Oracle 128）会被截断，截断后可能重名。",
    "缩写名称到 63 个字符以内，把详细描述放到 definition。",
    '// 过长：crm_customer_contact_phone_number_primary\n// 改短：customer_contact_phone'),
  h("CM-003", "命名规范", "命名不符合企业规范",
    "大小写风格、表前缀或禁用前缀不符合规范包约定，后续检索、分层识别和自动派单都会漏。",
    "按规范包改：snake_case，码表加 code_ 前缀，列名不要带 col_/fld_/f_ 前缀。",
    'Table code_order_status [kind: "code"] {\n  status_code varchar(20) [pk]\n}'),
  h("CM-004", "命名规范", "名称像临时名或无意义名",
    "tmp、test、backup、table1 这类名字无法表达业务含义，也无法长期维护。",
    "按业务对象重新命名；临时表用完删除，不要进入正式模型。",
    '-- 不要：Table tmp_order\n-- 改为：Table order_draft  或 删除该表'),
  h("CM-005", "命名规范", "同一个名字在不同主题域含义不同",
    "不同主题域里同名表/列却定义了不同含义，读模型的人会混淆，术语统计也会被算错。",
    "给每一侧挂上各自的 term_id 标明术语；或改掉其中一个名字。",
    'Table customer [domain: "crm", term_id: "T_CRM_CUSTOMER", definition: "CRM 客户"] { ... }\nTable customer [domain: "billing", term_id: "T_BILL_PAYER", definition: "付费方"] { ... }'),
  h("CM-006", "命名规范", "表或列没有说明",
    "既没写 definition 也没写 Note，别人无法知道这张表/这一列是什么。",
    "给表和每一列补 definition（业务含义）；也可用 Note 写补充说明。",
    'Table customer [definition: "客户主数据"] {\n  id bigint [pk, definition: "客户代理主键"]\n}'),
  h("CM-007", "命名规范", "用了规范不允许的类型",
    "类型不在企业允许清单，或金额用了浮点、码值用了 text、变长字符没写长度——会带来精度丢失或无法约束取值。" +
    "（目标方言只有 DuckDB 时不要求写长度：DuckDB 的字符类型不保存长度。）",
    "按规范包换类型：金额用 decimal(18,2)，码值/状态用 varchar(n)，变长字符补长度；" +
    "如果目标方言只有 DuckDB，可保留不带长度的 varchar。",
    'amount decimal(18,2)   // 不要用 float/double\nstatus varchar(20)     // 不要用 text\nname   varchar(100)    // 不要只写 varchar'),
  h("CM-008", "命名规范", "精度或长度不合理",
    "decimal 没写精度、小数位大于总位数、varchar 长度是 0 或超过 4000，会产生跨库差异或直接建表失败。",
    "补全并修正参数：decimal(总位数, 小数位)，varchar(合理长度)。",
    'amount decimal(18,2)\nname   varchar(100)'),
  h("CM-009", "命名规范", "表名前缀与主题域约定冲突",
    "表声明属于某个主题域，却用了别的主题域的前缀（或没用约定前缀），按主题域检索和派单会归错类。",
    "要么改表名加上本主题域前缀，要么修正 domain 声明；不在前缀约定里的域可在规范包里补 domain.prefix_by_domain。",
    '# config/naming.yaml\ndomain:\n  prefix_by_domain:\n    crm: "crm_"\n# DBML\nTable crm_customer [domain: "crm"] { ... }'),

  // ---- N3 表结构与范式 ----
  h("N3-001", "表结构与范式", "表没有主键或唯一键",
    "没有声明主键（pk）或唯一约束（unique），无法保证一行记录唯一，后续关系、去重、同步都没有依据。",
    "给表加主键：通常用 id bigint [pk]；复合主键写在 indexes 块里。",
    'Table customer {\n  id bigint [pk, increment]\n}'),
  h("N3-002", "表结构与范式", "复合键只决定了部分字段（部分依赖）",
    "复合主键里只用其中一列就能决定其他列，说明有些字段只依赖键的一部分；同一事实会在多行重复，改一处漏一处。",
    "把这些字段拆到由那一列决定的独立表里，主表只保留确实依赖完整键的字段。",
    '// order_line 的 product_name 只依赖 product_id → 拆到 product 表\nTable product {\n  id bigint [pk]\n  product_name varchar(100)\n}'),
  h("N3-003", "表结构与范式", "非主键字段又决定了另一个字段（传递依赖）",
    "A 决定 B、B 又决定 C，而 C 既不依赖主键也不是由主键直接决定；同一份信息存两处，迟早不一致。",
    "二选一：① 拆表，把 C 放到它真正依赖的表里；② 确实要保留冗余时，在列上写 derived 说明推导口径。",
    '// 方案1：删掉 region_name，改通过 region_code 关联地区表取\nregion_code varchar(10) [not null, definition: "地区编码"]\n// 方案2：保留冗余并标注来源\nregion_name varchar(64) [definition: "地区名称", derived: "region_code → 地区表.region_name"]'),
  h("N3-014", "表结构与范式", "表没写字段间依赖关系，无法自动判断冗余",
    "非主键字段较多但没声明 dependencies，工具不知道哪个字段决定哪个字段，就无法检查部分依赖/传递依赖/冗余列。",
    "在表头 metadata 补 dependencies，按「决定字段>被决定字段」写；复合决定字段用加号 +，多条用逗号分隔。",
    'Table order_line [\n  dependencies: "product_id>product_name+unit_price,order_id+line_no>quantity"\n] {\n  order_id bigint [pk]\n  line_no int [pk]\n  product_id bigint\n  product_name varchar(100)\n  unit_price decimal(18,2)\n  quantity int\n}'),
  h("N3-005", "表结构与范式", "外键指向的表或列不存在",
    "Ref 写的目标表或列在模型里找不到，关系无法成立（跨文件时常见原因是目标文件没有被当前文件直接导入）。",
    "确认表名/列名拼写；跨文件时在每个用到的文件里加 use * from './目标文件.dbml'（use 不会自动传递）。",
    "// main.dbml\nuse * from './crm.dbml'\nuse * from './order.dbml'\n// order.dbml 里用到 customer 时也必须直接写：\nuse * from './crm.dbml'"),
  h("N3-006", "表结构与范式", "外键两端的列类型不一致",
    "关联两边的列类型或长度不同，查询连接时会发生隐式转换、用不上索引，甚至写入失败。",
    "把关系两端的列类型长度改成完全一致（如都用 bigint，或都用 varchar(32)）。",
    'customer.id bigint [pk]\norders.customer_id bigint [not null]'),
  h("N3-007", "表结构与范式", "表之间互相引用形成环",
    "多张表首尾相连组成 A→B→C→A 的循环引用，建表和删表的顺序无法确定，数据装载也会互相卡住。",
    "拆出一张中间表承载关系，或去掉其中一条非必要关系；自引用不算环。",
    '// 用关联表打破循环\nTable order_tag {\n  order_id bigint [not null]\n  tag_id bigint [not null]\n  indexes { (order_id, tag_id) [pk] }\n}'),
  h("N3-008", "表结构与范式", "自引用关系没说明层级或终止条件",
    "表指向自己的关系（如 parent_id → id）没写层级或根节点约定，递归查询不知道从哪开始、到哪里停。",
    "在表头 metadata 加 hierarchy，或在 Ref 行尾加 note 写明层级/终止条件。",
    'Table org_unit [hierarchy: "root_id>parent_id>id"] { ... }\n// 或\nRef: org_unit.id < org_unit.parent_id [note: "parent_id 指上级组织，根节点为 NULL"]'),
  h("N3-009", "表结构与范式", "表既没有关系也不属于任何业务过程",
    "这张表既不和其他表关联，也没说明属于哪个业务流程，像是孤立的表，无法判断它为什么存在。",
    "补上关系（Ref），或在表头写 business_process 说明属于哪个业务流程；独立码表也请声明业务过程。",
    'Table customer [business_process: "P_ORDER_CREATE"] { ... }'),
  h("N3-010", "表结构与范式", "冗余列没有写明推导口径",
    "这一列能由其他字段推导出来（已写在 dependencies 里），但没有 derived 说明，同步维护时两边容易对不上。",
    "要么删掉这列，由查询时计算；要么在列上写 derived 说明公式。",
    'product_name varchar(100) [derived: "product_id → 商品表.product_name"]'),
  h("N3-011", "表结构与范式", "多对多关系没有落到关联表",
    "直接在 Ref 上用 <> 表示多对多，关系数据库里无法落地，也无法给关系附加字段（如创建时间）。",
    "建一张关联表，放两个外键并加组合主键/唯一约束，再把两条关系分别指向关联表。",
    'Table order_tag {\n  order_id bigint [not null]\n  tag_id bigint [not null]\n  indexes { (order_id, tag_id) [pk] }\n}\nRef: orders.id < order_tag.order_id\nRef: tag.id < order_tag.tag_id'),
  h("N3-012", "表结构与范式", "关联表缺少组合唯一约束",
    "只含两个外键的关联表没有把这两列设成主键或唯一约束，同一对记录可以被重复插入。",
    "把两个外键组合设为复合主键或唯一约束（写在 indexes 块里）。",
    'Table order_tag {\n  order_id bigint [not null]\n  tag_id bigint [not null]\n  indexes { (order_id, tag_id) [pk] }\n}'),
  h("N3-013", "表结构与范式", "声明的主键被其他字段决定",
    "dependencies 里写了别的字段能决定主键列，说明这个主键并不唯一（或 dependency 写反了），键约束与依赖声明矛盾。",
    "检查 dependencies 的条件与方向；如果主键确实由别的字段决定，应改主键或把被决定列移出主键。",
    '// 错误：dependencies: "region_code>id" 声称 region_code 决定 id\n// 正确：dependencies: "id>region_code+region_name"'),

  // ---- XS 跨层与映射 ----
  h("XS-001", "跨层与映射", "集市层共享实体没有映射到上游",
    "集市层共享实体（维度表或被多表引用的表）没写来自哪张源表，数据口径追溯不到源头。",
    "在表头（或逐列）补 source，写清上游数据源、schema、表名。",
    'Table dim_customer [layer: "mart", source: "crm_prod.public.customer"] { ... }'),
  h("XS-004", "跨层与映射", "集市层表没有上游映射",
    "集市层的表（非共享实体）没写 source，无法知道数据从哪里来，也无法做血缘影响分析。",
    "在表头加 source，或在关键列上加列级 source 指明上游列。",
    'Table customer_summary [layer: "mart", source: "dwd.customer_detail"] { ... }\n// 列级：order_amt decimal(18,2) [source: "dwd.order.amount"]'),
  h("XS-005", "跨层与映射", "上下游列类型不一致且没有说明",
    "集市层列和上游列类型/长度不同，若是有意截断或改写（脱敏、公式计算）必须写明依据，否则会被当成错误。",
    "把类型对齐上游；若确实要改写，在列上补 derived / masking / known_issue 说明。",
    'phone varchar(20) [masking: "展示时保留前3后4"]\namount decimal(18,2) [derived: "sum(order_line.amount)"]'),
  h("XS-006", "跨层与映射", "下游把可空列改成了非空却没有处理办法",
    "上游允许 NULL，下游却要求 NOT NULL 且没有默认值或清洗规则，一旦上游出现 NULL 装载就会失败。",
    "给下游列加默认值，或写 derived/masking 说明 NULL 如何被处理；也可放宽为非空约定由上游保证。",
    'status varchar(20) [not null, default: "unknown"]'),
  h("XS-007", "跨层与映射", "下游出现上游没有的列，且没写公式",
    "集市层多了上游不存在的列，又没有 derived 公式说明它怎么来的，血缘在这里断了。",
    "如果是计算列，补 derived 写清公式；如果是代理键可加 pk；否则检查是否写错列名。",
    'total_amount decimal(18,2) [derived: "quantity * unit_price"]'),
  h("XS-008", "跨层与映射", "跨主题域引用同一实体但列定义不一样",
    "不同主题域引用同一个字段名，但两边 definition 写得不同，说明大家对同一列的理解已经分叉。",
    "统一这列的 definition（或挂同一个 term_id）；如果确实是两个不同概念，请改名。",
    '// 两边保持同一口径\ncustomer_id bigint [definition: "客户唯一标识", term_id: "T_CRM_CUSTOMER_ID"]'),
  h("XS-009", "跨层与映射", "同一个码值域出现了不同的允许值",
    "多个列声明了同一个 code_set，但 allowed_values 列得不一样，同一套编码在不同表里含义不同。",
    "统一这个 code_set 的 allowed_values（值、顺序一致）；确属不同码值域时改用不同的 code_set 名称。",
    'status varchar(20) [code_set: "CS_ORDER_STATUS", allowed_values: "created,paid,shipped,closed"]'),

  // ---- CV 覆盖与追溯 ----
  h("CV-004", "覆盖与追溯", "表没有需求来源，也不属于任何业务过程",
    "既没写 requirement_refs，也没写 business_process，且不是码表（kind=code）——无法回答「为什么建这张表」。",
    "补 business_process 归属业务过程，或补 requirement_refs 需求编号；通用码表请声明 kind: \"code\"。",
    'Table customer [\n  business_process: "P_ORDER_CREATE",\n  requirement_refs: \'["REQ-001"]\'\n] { ... }'),

  // ---- PH 物理与方言 ----
  h("PH-001", "物理与方言", "目标方言 Trino 不支持这些约束或类型",
    "Trino 不真正支持主键、外键、唯一、枚举、索引和自增列，这些会被降级为说明文档里的逻辑约束（DDL 无法强制执行）。",
    "如果不需要 Trino，可从 model.yaml 的 targets 里去掉；如果确实要产出 Trino，请在说明书的「Trino 逻辑约束」里确认这些约束记录完整。",
    '# model.yaml\ntargets: [postgres]  # 不需要 trino 就去掉 trino'),
  h("PH-002", "物理与方言", "DuckDB 没有自增列，increment 会被改写成序列",
    "DuckDB 不支持 identity/自增，导出 DDL 时会把 increment 列改写成 CREATE SEQUENCE + DEFAULT nextval()，迁移脚本需要知道序列名。",
    "保留 increment 即可（DDL 自动改写，序列名是 表名_列名_seq）；如不能接受该命名，生成 DDL 后手工调整。",
    'id bigint [pk, increment]  // DuckDB → customer_id_seq'),
  h("PH-003", "物理与方言", "高频查询/连接列没有索引",
    "统计素材里给出的高频查询或连接列没有被主键、唯一约束或索引覆盖，大表查询会退化为全表扫描。",
    "在 indexes 块里为这些列补索引（或把它们纳入复合索引）。",
    'Table orders {\n  customer_id bigint [not null]\n  indexes { (customer_id) }\n}'),
  h("PH-004", "物理与方言", "大表没有声明分区/分桶键",
    "表的行数量级很大却没有 partition_by 声明，加载和查询都会全表扫描，性能无法保证。",
    "在表头 metadata 加 partition_by 说明分区键（或分布策略）。",
    'Table order_log [partition_by: "dt"] { ... }'),
  h("PH-005", "物理与方言", "表太宽（列太多）",
    "列数超过阈值（默认 200），行式存储和宽表引擎都会明显变慢，改表也更困难。",
    "把不常一起查询的列拆到扩展表，或评估是否真的需要这么多列。",
    '// 拆分成主表 + 扩展表：order（核心列）+ order_ext（低频/大字段列）'),
  h("PH-006", "物理与方言", "大字段被放进了主键或索引",
    "text/varchar 很大这类字段参与索引会撑爆索引，多数数据库还会直接拒绝。",
    "把大字段从主键/索引里移除；确实要检索时用前缀索引或哈希列。",
    '// 不要把 description text 放进 indexes\nindexes { (order_id) }'),
  h("PH-007", "物理与方言", "目标方言是 MySQL/Oracle 却未声明字符集/排序规则",
    "迁移到 MySQL/Oracle 时如果不写明 charset/collation，字符集会跟着目标库默认值变，中文列可能乱序或截断。",
    "在表头 metadata 补 charset（及需要时的 collation）。",
    'Table customer [charset: "utf8mb4", collation: "utf8mb4_0900_ai_ci"] { ... }'),
  h("PH-008", "物理与方言", "时间列没有说明时区",
    "timestamp/datetime 列没写 timezone，不同时区读写会把时间挪错，而且从类型上看不出来。",
    "在列上补 timezone，写明是 UTC 还是业务时区。",
    'created_at timestamp [not null, default: `now()`, timezone: "UTC"]'),

  // ---- RV 逆向与证据 ----
  h("RV-001", "逆向与证据", "关系基数尚未确认",
    "从数据库逆向出来的外键只能说明「有关联」，无法从 SQL 知道是一对一、一对多还是多对多；需要人工确认基数。",
    "确认后在该 Ref 行尾写 cardinality（\"1:1\" / \"1:N\" / \"M:N\"）；不确定就保留 unknown 并交人确认。",
    'Ref: customer.id < orders.customer_id [cardinality: "1:N", evidence: "human"]'),
  h("RV-002", "逆向与证据", "只有名称相似就认定关系",
    "仅凭列名相似（name:similarity）不足以证明两条记录真的能对上，误采纳会产生错误关联。",
    "补更有力的证据：值重叠抽查 explore:overlap=…、图谱 graph:RELATES_TO 或人工确认 human；否则先留在提议区。",
    'Ref: customer.id < orders.customer_id [evidence: "explore:overlap=0.83;human"]'),
  h("RV-003", "逆向与证据", "低置信的构件已进入正式模型",
    "置信度低于阈值（默认 0.6）的表或关系还没有经过确认，直接放进正式模型会把猜测当事实。",
    "先移回提议区，补齐证据让 confidence 达到阈值（或由人确认）后再采纳。",
    '// 提议区（未采纳）\n// 确认后采纳：\n[evidence: "human", confidence: 0.95]'),
  h("RV-004", "逆向与证据", "列类型在导入时被自动改写",
    "DBML 里的类型写法不统一（如 VARCHAR 大写、带引号），系统会把它归一成小写标准写法，避免导出 DDL 时把类型当标识符加引号。",
    "通常无需处理；若改写不符合预期，按提示把原列类型改成标准写法。",
    '// 改写记录：\n// code VARCHAR(32) → code varchar(32)'),
  h("RV-005", "逆向与证据", "表引用的源表未在元数据中登记",
    "模型的 source 指向一张 TDS/图谱里查不到的源表，要么源表漏登记，要么 source 写错了，溯源会断。",
    "在 TDS/图谱里登记这张源表，或把 source 改成已登记的源表名。",
    'Table customer [source: "crm_prod.public.customer"] { ... }'),
  h("RV-006", "逆向与证据", "提议区还有未处理的构件",
    "逆向/Agent 生成的提议既没有采纳也没有拒绝，留在提议区会让结论悬而未决。",
    "对每条提议做决定：采纳则用 govio 工具写入正式模型，拒绝则标记拒绝并留原因。",
    '// 提议区文件 reverse-shop.dbml 中 pending 的表/关系：\n// 采纳 → govio_upsert_table 提案；拒绝 → 记录拒绝原因'),

  // ---- SC 评分与门槛 ----
  h("SC-001", "评分与门槛", "总分低于配置的阈值",
    "模型总分低于 model.yaml 里配置的最低分（一期默认不启用阈值，配置了才检查）。",
    "优先解决阻塞项，再按扣分类别逐项改进；或确认阈值是否设置过高。",
    '# model.yaml\ngate:\n  scorecard_thresholds:\n    total: 70'),
  h("SC-002", "评分与门槛", "某个类别的得分低于阈值",
    "某一评分维度低于配置下限（一期默认不启用阈值）。",
    "点开该类别查看冲突规则，逐条按说明修改。",
    '# model.yaml\ngate:\n  scorecard_thresholds:\n    per_category:\n      Standards: 80'),
  h("SC-003", "评分与门槛", "三类人工评审项尚未裁决",
    "抽象合理性、可读性、定义质量三项无法自动打分，目前尚未人工确认。",
    "请按技能说明给出每类证据并由人裁决；不确定就保留待确认，不要硬打分。",
    '类别: Abstraction｜判定: 建议 4/5 分｜证据: 表 orders definition=…\n理由: …｜待裁决点: …'),
  h("SC-004", "评分与门槛", "门槛被放宽或处于仅参考模式",
    "工程开启了仅参考模式（不阻塞定稿）或放宽了某条规则（降级/关闭），这类变更必须留痕供审计。",
    "确认 gate.mode 与 checks.yaml 的覆盖项：保留 reason 和 approved_by，并把变更写进评审记录。",
    '# checks.yaml\noverrides:\n  - code: CM-002\n    severity: warn\n    reason: 本阶段允许超长名\n    approved_by: 数据治理委员会'),
  h("SC-005", "评分与门槛", "总分比上一版下降",
    "当前模型总分低于上一次记录（pilot-log 基线），说明新改动引入了更多问题。",
    "对比本版阻塞清单，定位新增问题并修复；没有基线时该项只是待确认，不影响定稿。",
    '// 查看 pilot-log.jsonl 最后一行与本次 Scorecard 的类别差异'),
];

/** 码号 → 说明卡 */
export const RULE_HELP: Readonly<Record<string, RuleHelp>> = Object.fromEntries(LIST.map((r) => [r.code, r]));

const PREFIX_HELP: Readonly<Record<string, RuleHelp>> = {
  DSL: h("DSL", "DBML 语法", "DBML 写法或引用有误",
    "DBML 解析器无法读懂这一行（常见：缺引号、逗号、括号，自定义属性写法不对，或缺少 use * from 导入）。",
    "按提示里的行列定位到那一行修正；跨文件引用请确认已写 use * from './文件.dbml'（不会自动传递）。",
    '// 正确写法\nTable customer {\n  id bigint [pk, definition: "主键"]\n}'),
  META: h("META", "治理属性", "治理属性的键名或值格式不对",
    "DBML 的自定义属性（metadata）只接受已登记的键名和字符串/数字/布尔值；写错键名或类型会让属性静默失效。",
    "检查键名拼写（键位置与允许值见 skills/dbml-authoring/references/syntax-contract.md）；值只写 string/number/bool，列表用逗号分隔的字符串。",
    'id bigint [pk, definition: "主键"]\ncde: true\nsynonyms: "客户号,客户编号"'),
  CFG: h("CFG", "工程配置", "工程配置或规则文件有误",
    "model.yaml、checks.yaml 或命名规范包的格式/取值不符合约定，部分检查无法生效。",
    "按提示修正对应文件：model.yaml 的字段名与取值、checks.yaml 的覆盖留痕（reason + approved_by）、规范包路径。",
    '# model.yaml\ninputs:\n  entry: models/sample/main.dbml\n  materials: []'),
};

/** 取说明卡：已实现规则走精确条目，DSL-/META-/CFG- 走前缀通用说明，其余给兜底 */
export function ruleHelp(code: string): RuleHelp {
  const exact = RULE_HELP[code];
  if (exact) return exact;
  const prefix = code.split("-")[0] ?? "";
  const generic = PREFIX_HELP[prefix];
  if (generic) return { ...generic, code };
  return {
    code,
    group: "其他",
    title: "检查未通过",
    why: "这条检查发现了不符合模型规范的情况。",
    fix: "按提示信息定位并修改；不确定含义时可查阅 skills/dbml-authoring 或向数据治理同事确认。",
  };
}
