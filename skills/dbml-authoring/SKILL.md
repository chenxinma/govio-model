---
name: dbml-authoring
description: 手写/修改 govio-model 的 DBML v2 模型文本时的编写指导：语法硬约束与排版格式、审计字段用 TablePartial、表间关系的四种表达、示例数据与注释写法、多工程文件组织、交稿前自检。Use when writing, formatting, splitting, or reviewing .dbml files, or when someone asks how to express relationships, shared audit columns, sample rows, comments, or multi-file layout in DBML.
---

# DBML 编写指导（govio-model 口径）

本 skill 管「**文本该怎么写**」；改模型的流程纪律（提案、三态、证据、门槛、Scorecard）见
`skills/govio-model/SKILL.md`。两份必读底稿：`references/syntax-contract.md`（约束全表）、
`references/patterns.md`（可复制骨架）。

**分工与单一事实源以 `docs/skills.md` 为准**：语法、编码、键位置、诊断码只在 `syntax-contract.md`
展开，本 skill 不复制 govio-model 的流程内容；反之它也不复制这里的写法。

**在 Studio / Agent 会话里改模型，走 `govio_*` 工具**（提案 → Apply → Save），不要用 edit/write 直接改
`.dbml`；只有离线写文档、写夹具、写示例时才直接落文件。

**被要求评审 .dbml 时**：先用 `govio_check` 拿真实检查结果，按 `skills/govio-model/SKILL.md`
的「评审回答规范」输出白话解释 + 可复制示例，不要堆术语或内部编号。

## 0. 九条硬约束（违反必报错）

| # | 约束 | 违反后果 |
|---|---|---|
| 1 | 语法层是 **DBML v2**：`parse(text,'dbmlv2')` 或 `parseDbmlProject()` | 走 `'dbml'` 旧语法时**所有自定义属性**被拒（`Expected "headercolor","note:"...`） |
| 2 | 自定义属性值只接受 **string / number / bool**（含颜色字面量） | 数组字面量 `synonyms: ["a"]` → `Must be a string, a color literal...`（DSL-3025/3076） |
| 3 | 列表/依赖/JSON 一律**字符串编码**：列表与 FD 条间 `,`、`hierarchy` 与 FD 条内 `>`、复合决定子 `+`、结构化值 JSON 串 | 见 references/syntax-contract.md §3 编码表 |
| 4 | **一列一行**，表名与 `{` 之间可换行，但字段不能挤在一行 | `Table a { id int }` 直接语法错 |
| 5 | 字符串必须**带引号**；类型名含空格要双引号（`"double precision"`） | 裸标识符报错 |
| 6 | 类型名**小写**、参数是类型的一部分（`varchar(32)`、`decimal(18,2)`） | `varchar` 无长 → CM-007；`decimal` 无精度 → CM-008 |
| 7 | 标识符 **ASCII snake_case**，≤63 字符，不含 `col_/fld_/f_` 前缀 | CM-001/002/003/004（判据在 `config/naming.default.yaml`） |
| 8 | 工程级键（`paradigm`/`lifecycle_state`/工程级 `owner` 等）写 `model.yaml`，**不写 `Project` 块** | Project 自定义属性跨版本支持不稳定 |
| 9 | 注释只写 `//` 与 `/* */` | `--` / `#` 会被当语法错误 |

## 1. 格式模板（照抄即合规）

```dbml
// 主题域：crm（客户）· 层：贴源 3NF · 一期（D29）
Table customer [
  layer: "source",
  kind: "entity",
  domain: "crm",
  owner: "张三",
  steward: "李四",
  custodian: "DBA 组",
  system_of_record: "crm_prod.public.customer",
  update_frequency: "实时",
  lifecycle_state: "draft"
] {
  id        bigint      [pk, increment, definition: "客户代理主键（无业务含义）", term_id: "T_CRM_CUST_ID"]
  code      varchar(32) [not null, unique, cde: true, definition: "客户编码：全局唯一，来源 CRM", term_id: "T_CUST_CODE", synonyms: "客户号,客户编号"]
  status    varchar(20) [not null, default: 'active', definition: "客户状态", code_set: "CS_CUST_STATUS", allowed_values: "active,churned,frozen"]
  id_card   varchar(32) [definition: "身份证号", sensitivity: "个人信息", masking: "展示时保留前 3 后 4", retention: "脱敏后保留 5 年"]
  created_at timestamp  [not null, default: `now()`, definition: "创建时间", timezone: "UTC"]

  Note: '客户主数据（贴源 3NF）。本块只演示排版；完整工程见 references/patterns.md §1。'
}
```

排版约定：

- **2 空格**缩进；字段名、类型、设置三段之间至少 1 空格，同一表内视觉对齐（长名出现时整体重排）。
- 表头 metadata **≥3 个键就换行**，一行一键、行尾逗号、`] {` 收尾；<3 个可单行 `[layer: "source", kind: "entity"]`。
- **键序固定**：结构（`layer/kind/domain/paradigm`）→ 语义（`definition/term_id`）→ 责任（`owner/steward/custodian/system_of_record`）→ 时效（`update_frequency/freshness_sla`）→ 生命周期（`lifecycle_state/change_set`）。
- **字段设置序固定**：约束（`pk/not null/unique/default/increment`）→ 语义（`definition/term_id/synonyms/code_set/allowed_values`）→ 合规（`cde/sensitivity/masking/retention`）→ 结构（`derived/timezone`）。
- 表与表之间**空一行**；文件末尾留一个换行；`Ref:` 段放文件末尾（见 §3）。
- 宁可一个文件短，也不要为了「放得下」压缩成一行。

## 2. 审计字段用 TablePartial

**适用**：`created_at` / `updated_at` / `created_by` / `updated_by` / `etl_batch_id` 这类**跨表完全同构**的列。

```dbml
// audit.dbml —— 审计字段公共块（只放列，不放表级治理属性）
TablePartial audit_columns {
  created_at timestamp [not null, default: `now()`, definition: "记录插入时间", timezone: "UTC"]
  updated_at timestamp [not null, default: `now()`, definition: "记录最后修改时间", timezone: "UTC"]
}
```

```dbml
// crm.dbml
use * from './audit.dbml'

Table customer [
  layer: "source",
  owner: "张三"
] {
  ~audit_columns
  id bigint [pk]
}
```

规则与实测限制：

- **`TablePartial` 上不能写自定义属性**：`TablePartial x [owner: "张三"]` → `DSL-3075 Unknown 'owner' setting`（13.1.1 实测）。治理属性写**表级**；字段级 metadata（`definition`/`timezone`）写在 partial 内**可以**，且诊断位置会指向 partial 文件（这是预期，别去表里找行号）。
- 注入用 `~audit_columns`，可注入多个；**冲突优先级＝表内本地定义 > 后注入的 partial**。表要改其中一列（如 `updated_at` 语义不同）就在表内重写，不要复制 partial。
- **partial 必须被 import**：`use * from './audit.dbml'`（同 `use` 不传递规则，见 §4）。partial 与其注入表同域时，把文件放该域目录下。
- **不要复用**：仅一张表用、或语义不同（`biz_date` vs `created_at`、审计人 vs 业务经办人）时直接写列，partial 只在「三个字段以上、跨表同构」时才划算。
- 审计列同样受命名/类型规则约束；`timestamp` 列务必带 `timezone`（PH-008）。

**其他复用的首选顺序**：同一 `code_set`/`allowed_values` > `TablePartial` > 复制粘贴。枚举/码值不要用 partial 模拟（用 `Enum` 或 `code_set`）。

## 3. 表间关系的表达

**统一写法：独立 `Ref:` 行，方向写成「多 → 一」**（左多右一，读作「子表的外键指向父表」）：

```dbml
Table customer { id bigint [pk] }
Table orders {
  id bigint [pk]
  customer_id bigint [not null]
}

// 一客户多订单（左一右多）
Ref: customer.id < orders.customer_id [cardinality: "1:N", evidence: "human"]
```

四种算子（含义固定，别凭感觉选）：

| 算子 | 基数 | 典型例 | 备注 |
|---|---|---|---|
| `>` | 多对一 | `orders.customer_id > customer.id` | 最常用；FK 在左表 |
| `<` | 一对多 | `customer.id < orders.customer_id` | 与上一行等价，方向相反 |
| `-` | 一对一 | `customer.id - customer_profile.customer_id` | **第二个列**是 FK |
| `<>` | 多对多 | — | 一期 3NF **不用**：显式建桥表（业务对象），再两条 `>`；`<>` 会被 DDL 导出成隐式关联表，治理属性无处落 |

补充规则：

- **基数一律写进 `cardinality`**（`"1:1"` / `"1:N"` / `"M:N"` / `"unknown"`）。逆向产物是 `unknown`（D8），**不要自行升级**；确认后改值并补 `evidence`。
- **可选性**：`optional: true` 或算子加 `?`（`>?`），二选一，同一仓内保持一致（本仓用 `optional`）。
- **复合外键**：`Ref: merchant_periods.(merchant_id, country_code) > merchants.(id, country_code)`。
- **govio 工具入参**：`govio_upsert_table.refs[]` 的左右端点用 `fields` 数组；单列关系仍可用 `field`。当前 `@dbml/core 13.1.1` 要求左右列数相同，四列对五列虽可按原文渲染，但解析会报 `DSL-5007 Unequal fields in ref endpoints`，不得视为校验通过。
- **跨文件**：引用方文件必须自己 `use * from './被引用域.dbml'`（`use` 不传递，见 §4）。关系多且跨域时，集中到一个 `refs.dbml`（同时 import 两端），由入口文件 import 它。
- **命名**：一个文件里同一对表有多条关系才命名（`Ref: orders_customer_fk { ... }`）用于消歧；**metadata 写在独立 `Ref:` 行的行尾**，不要依赖命名块承载（历史实测 3063，版本间不一致）。
- `delete:` / `update:` 只在确有引用动作要求时写（会进 DDL）；不写＝默认行为。
- 关系也要有业务语义：桥表、连接表用**实体名**（`customer_address`），不要叫 `customer_has_address`。

## 4. 多工程文件组织的技巧

```text
models/<project-slug>/
├── model.yaml          # 工程清单：name/version/paradigm/lifecycle_state/inputs.entry/…
├── main.dbml           # 入口：只放 use * from + Project Note
├── audit.dbml          # 可选：TablePartial 公共块
├── crm.dbml            # 主题域 crm
├── order.dbml          # 主题域 order
└── refs.dbml           # 可选：跨域关系集中处
```

```dbml
// main.dbml —— 入口只负责挂载与说明
use * from './audit.dbml'
use * from './crm.dbml'
use * from './order.dbml'
use * from './refs.dbml'

Project <project_slug> {
  Note: '''
  <一句话业务范围>。项目级治理属性见 model.yaml（Project 块不写自定义属性）。
  '''
}
```

- **`use * from` 不传递**（F6）：每个文件只能看见**自己直接 import** 的表；缺 import 报 `Table 'x' does not exist in Schema 'public'`。同一文件被多处 import 不会重复建表。
- 路径写 `./x.dbml`（或 `./x`）；**绝对路径不行**，缺文件报 `DSL-4001`。
- **一主题域一文件**（与 `domain` 键一致，CM-009 判据）、按域名字母序 import，diff 更稳；层用表头 `layer` 区分，一期不要按 layer 拆文件。
- 不许**循环 import**（A→B 且 B→A）：公共列/共用码表下沉到独立文件（`audit.dbml`、`common.dbml`）。
- 关系跨域时要么写进子表文件（自己 import 父域），要么统一进 `refs.dbml`；**不要两头都写**（会重复建关系）。
- 逆向产物落 `models/<slug>/reverse-<source>.dbml`（`govio_reverse_source` 的 `proposalPath`），
  进提议区，不与正式模型混排。

## 5. 示例数据怎么写

按优先级选，不要默认塞记录：

1. **值域用 metadata 描述**（首选，会被校验）：`code_set` / `allowed_values` / `unit` / `definition`。
   `allowed_values: "active,churned,frozen"` 比任何示例行都可靠。
2. **枚举**用 `Enum` 表达，值上可加 `note`。
3. **确需展示样例行**：用 `records [example]`，且只在设计稿/演示/skill 示例中出现。

```dbml
Table order_status_example {
  id     bigint [pk]
  status varchar(20)
  records [example] {
    1, 'pending'
    2, 'paid'
  }
}
```

约束与禁忌：

- 标 `[example]` 的 records **不进 SQL `INSERT`**；但**本仓检查链不消费 records**——写进正式模型只会增加 diff 噪声和过期风险，视为违规（写进 `Note` 或说明书更合适）。
- **禁止真实 PII / 生产数据**：身份证、手机号、真实姓名一律用化名（`张三`、`13800000000`）。
- 值类型按列类型写：字符串带单引号、枚举可用 `Status.active`、时间用 ISO 字符串、表达式用反引号 `` `now()` ``；空值写 `null`。
- 每个表**最多一个** records 块；表外写法 `records table_name(id, cols...) { ... }` 时列名必须显式列出。

## 6. 注释的书写

注释是给人读的，**不参与任何校验**——不要指望写注释消掉 finding，命中判定只认 metadata 键。

- **文件头 3–6 行**：主题域 / 层 / 责任 / 关键决策号 / 特殊约定。例：
  ```dbml
  // 主题域：order（订单）· 贴源 3NF · 一期（D27/D29 只跑 3NF）
  // 事实粒度：一行 = 一个订单行（order_line），订单头冗余金额供对账
  ```
- **表上方一行说明「为什么这样建模」**，而不是复述字段名；业务定义进 `definition`（会被校验），不要只写在注释。
- **行尾注释解释反直觉处**：冗余列、故意保留的反范式、逆向未确认项。`Ref:` 行尾注释写确认状态。
- 标记待办要带**责任人与依据码**：`// TODO(chenxin): RV-007 待 TDS 回填`。
- 只写 `//`；`/* ... */` 用于整段临时注释；不要用 `--`、`#`；注释里不要画 ASCII 表格（diff 噪声）。
- 中文注释允许（UTF-8），**标识符必须 ASCII**（CM-001）。
- 被注释掉的旧模型不要留在文件里：Git 就是历史，`//` 死代码只制造困惑。

## 7. 交稿前自检（12 条）

1. 用 `dbmlv2`/`parseDbmlProject` 解析通过，无 `DSL-` 诊断。
2. 每个表有 `layer/kind/domain`，每列有 `definition`（CDE 列另有 `term_id`/`cde`）。
3. 工程级键不在 `Project` 块，在 `model.yaml`。
4. `use * from` 齐全：跨文件关系两端的文件、`audit.dbml` 等 partial 文件都被 import。
5. 所有 `Ref:` 独立成行、方向「多 → 一」、带 `cardinality`（未知写 `"unknown"`）。
6. `varchar(n)` 有长度、`decimal(p,s)` 有精度、金额不用 float/double。
7. 标识符 snake_case、ASCII、非保留字、无 `col_` 前缀；表名按 kind 带前缀（`code_` 等）。
8. 审计列走 `TablePartial` 且 partial 上无自定义属性。
9. 无 records 正式数据；示例值只出现在允许值/枚举/化名示例中。
10. 注释有文件头、表级「为什么」、反直觉处说明；无注释掉的死代码。
11. 键序/字段序/缩进/空行符合 §1；文件末尾有换行。
12. 跑一次仓内校验（`npm run verify:dsl` 或编辑器 check），确认 `error` 清零、`unknown` 有出处。

## 8. 参考

| 内容 | 位置 |
|---|---|
| 语法约束全表、编码约定、诊断码对照 | `references/syntax-contract.md` |
| 完整可复制骨架（多文件工程 / 表 / 关系 / partial / 注释） | `references/patterns.md` |
| 键注册表（54 键、位置、允许值、一期/二期） | `src/dsl/metadata.ts`（权威）、`references/syntax-contract.md` §4（位置与允许值）、`skills/govio-model/references/model-yaml.md`（项目级键与清单） |
| DBML 是什么、官方链接 | `docs/dbml.md` |
| 命名与类型判据 | `config/naming.default.yaml` |
| 实测取证（门径、诊断形状、多文件） | `tests/contracts/dbml-core.test.mjs` |
| 技能分工与口径基线 | `docs/skills.md` |
