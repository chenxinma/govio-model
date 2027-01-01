# 可复制骨架（DBML v2 · govio-model）

以下骨架均已用 `parseModel()`（`parseDbmlProject` + `dbmlv2`）在 13.1.1 上通过，可直接改字段使用。
路径前缀 `models/<project-slug>/`；§2 模板里的 `<entity_snake>` 等**尖括号是占位符**，替换后再解析。

## 1. 完整工程骨架（四文件 + 入口）

```dbml
// models/acme/main.dbml —— 入口：只放 use 与项目说明
use * from './audit.dbml'
use * from './crm.dbml'
use * from './order.dbml'

Project acme {
  Note: '''
  ACME 交易域贴源模型（3NF，一期）。
  工程级治理属性见 model.yaml；本块不写自定义属性（DSL-3006）。
  '''
}
```

```dbml
// models/acme/audit.dbml —— 审计字段公共块：只放列，不放表级治理属性
TablePartial audit_columns {
  created_at timestamp [not null, default: `now()`, definition: "记录插入时间", timezone: "UTC"]
  updated_at timestamp [not null, default: `now()`, definition: "记录最后修改时间", timezone: "UTC"]
  created_by varchar(64) [definition: "写入方标识（ETL 作业或系统账号）"]
}
```

```dbml
// models/acme/crm.dbml —— 主题域 crm（自己 import partial，才能 ~audit_columns）
use * from './audit.dbml'

Table customer [
  layer: "source",
  kind: "entity",
  domain: "crm",
  owner: "张三",
  steward: "李四",
  custodian: "DBA 组",
  system_of_record: "crm_prod.public.customer",
  update_frequency: "实时",
  lifecycle_state: "draft",
  dependencies: "region_code>region_name"
] {
  ~audit_columns
  id          bigint      [pk, increment, definition: "客户代理主键（无业务含义）", term_id: "T_CRM_CUST_ID"]
  code        varchar(32) [not null, unique, cde: true, definition: "客户编码：全局唯一，来源 CRM", term_id: "T_CUST_CODE", synonyms: "客户号,客户编号"]
  name        varchar(200) [not null, definition: "客户名称", term_id: "T_CUST_NAME"]
  status      varchar(20) [not null, default: 'active', definition: "客户状态", code_set: "CS_CUST_STATUS", allowed_values: "active,churned,frozen"]
  region_code varchar(10) [definition: "所属大区编码", term_id: "T_REGION"]
  region_name varchar(50) [definition: "所属大区名称（冗余，由 region_code 决定）", derived: "region_code → dim_region.name"]

  Note: '客户主数据（贴源 3NF）。region_name 故意保留传递依赖供 N3-003 判定。'
}
```

```dbml
// models/acme/order.dbml —— 主题域 order；跨域关系在本文件声明（自己 import 父域）
use * from './audit.dbml'
use * from './crm.dbml'

Table orders [
  layer: "source",
  kind: "entity",
  domain: "order",
  owner: "王五",
  steward: "李四",
  system_of_record: "oms_prod.public.orders",
  update_frequency: "实时",
  lifecycle_state: "draft"
] {
  ~audit_columns
  id          bigint       [pk, increment, definition: "订单代理主键", term_id: "T_ORD_ID"]
  customer_id bigint       [not null, definition: "下单客户", term_id: "T_ORD_CUST"]
  order_no    varchar(32)  [not null, unique, definition: "订单业务单号", term_id: "T_ORD_NO"]
  total_amount decimal(18,2) [not null, definition: "订单含税总额（币种见 currency）", unit: "CNY"]
  currency    char(3)      [not null, default: 'CNY', definition: "订单币种（ISO 4217）", code_set: "CS_CURRENCY"]
  status      varchar(20)  [not null, default: 'pending', definition: "订单状态", code_set: "CS_ORD_STATUS"]
}

Table order_line [
  layer: "source",
  kind: "entity",
  domain: "order",
  owner: "王五",
  steward: "李四",
  lifecycle_state: "draft"
] {
  ~audit_columns
  id         bigint       [pk, increment, definition: "订单行代理主键"]
  order_id   bigint       [not null, definition: "所属订单"]
  sku        varchar(64)  [not null, definition: "商品 SKU"]
  qty        decimal(18,4) [not null, definition: "订购数量", unit: "件"]
  unit_price decimal(18,2) [not null, definition: "成交单价（含税）", unit: "CNY"]

  Note: '车行粒度：一行 = 一个 SKU 一次成交；订单头 total_amount 为汇总冗余。'
}

// ---- 关系：独立 Ref 行，方向「多 → 一」 ----
Ref: customer.id < orders.customer_id [cardinality: "1:N", optional: false, evidence: "human"]
Ref: orders.id < order_line.order_id [cardinality: "1:N", optional: false, evidence: "human"]
```

说明：`order.dbml` 自己 `use` 了 `crm.dbml`，所以能解析 `customer.id`；`main.dbml` 不需要为 ref 额外 import（它只挂载）。

## 2. 表块模板（贴源 3NF 实体）

```dbml
Table <entity_snake> [
  layer: "source",
  kind: "entity",
  domain: "<domain>",
  owner: "<业务 owner>",
  steward: "<steward>",
  custodian: "<IT custodian>",
  system_of_record: "<db>.<schema>.<table>",
  source: "<db>.<schema>.<table>",
  update_frequency: "实时",
  retention: "长期保留",
  lifecycle_state: "draft"
] {
  ~audit_columns
  id      bigint      [pk, increment, definition: "<代理主键>", term_id: "<T_...>"]
  <bk>    varchar(32) [not null, unique, definition: "<业务主键>", term_id: "<T_...>"]
  <attr>  varchar(200) [definition: "<对象类 + 特性 + 表示>", term_id: "<T_...>"]
  <code>  varchar(20) [definition: "<码值语义>", code_set: "<CS_...>", allowed_values: "a,b,c"]
  <amount> decimal(18,2) [definition: "<金额语义>", unit: "CNY"]
  <flag>  boolean     [not null, default: false, definition: "<布尔语义>"]
  <pii>   varchar(32) [definition: "<个人信息字段>", sensitivity: "个人信息", masking: "保留前 3 后 4", retention: "脱敏后 5 年"]

  Note: '<一句话：这表解决什么问题、粒度是什么>'
}
```

要点：`definition` 三段式（对象类 + 特性 + 表示），一句话能回答「这是什么、怎么表示」；不要写「客户名称字段」这种同义反复。

## 3. 关系模板

基础四式（自带演示表，可整段解析）：

```dbml
// 演示用最小表（真实模型里由各域文件定义，这里内联只为可解析）
Table customer {
  id bigint [pk]
}
Table customer_profile {
  customer_id bigint [pk]
}
Table orders {
  id bigint [pk]
  customer_id bigint
  billing_customer_id bigint
}
Table order_line {
  id bigint [pk]
  order_id bigint
  sku varchar(64)
}
Table product {
  sku varchar(64) [pk]
}

// 多对一（最常用）：FK 在左
Ref: orders.customer_id > customer.id [cardinality: "1:N"]

// 一对一：第二个列是 FK；先确认业务上真的不分表
Ref: customer.id - customer_profile.customer_id [cardinality: "1:1"]

// 可选关系：不要同时用 ? 和 optional
Ref: order_line.sku > product.sku [cardinality: "1:N", optional: true]

// 一表多条关系时才命名（消歧用）
Ref orders_billing_customer_fk {
  orders.billing_customer_id > customer.id [delete: restrict]
}
```

复合外键与跨 schema：

```dbml
Table core.users {
  id bigint [pk]
}
Table blogging.posts {
  id bigint [pk]
  user_id bigint
}
Table merchants {
  id bigint [pk]
  country_code char(2)
}
Table merchant_periods {
  merchant_id bigint
  country_code char(2)
  indexes {
    (merchant_id, country_code) [pk]
  }
}

// 复合外键：两端都用 (a, b)
// 当前解析器要求左右列数相同；四列对五列会报 DSL-5007
Ref: merchant_periods.(merchant_id, country_code) > merchants.(id, country_code) [cardinality: "1:N"]

// 跨 schema：写全 schema.table
Ref: blogging.posts.user_id > core.users.id [cardinality: "1:N"]
```

反例（不要写）：

```text
Ref: orders.customer_id > customer.id [cardinality: "1:N"]   // 在两个文件各写一次 → DSL-5001 端点重复
Ref: customer.id - customer_profile.customer_id               // 方向/位置记反了（第二个列才是 FK）
author.id <> book.id                                          // 3NF 一期不用 M:N，显式建桥表
```

## 4. 审计字段：partial + 局部覆盖

只用公共定义（前置：本文件已 `use * from './audit.dbml'`）：

```dbml
// audit.dbml（同 §1，这里内联以便解析）
TablePartial audit_columns {
  created_at timestamp [not null, default: `now()`, definition: "记录插入时间", timezone: "UTC"]
  updated_at timestamp [not null, default: `now()`, definition: "记录最后修改时间", timezone: "UTC"]
}

// crm.dbml
Table customer {
  ~audit_columns
  id bigint [pk]
}
```

某表语义不同 → **表内重写该列**（覆盖优先于 partial，别复制三列）：

```dbml
TablePartial audit_columns {
  created_at timestamp [not null, default: `now()`, definition: "记录插入时间", timezone: "UTC"]
  updated_at timestamp [not null, default: `now()`, definition: "记录最后修改时间", timezone: "UTC"]
}

Table import_batch {
  ~audit_columns
  updated_at timestamp [definition: "批次最后重跑时间（非行级更新）", timezone: "UTC"]
  id bigint [pk]
}
```

不要这样写：

```text
TablePartial audit_columns [owner: "张三"] {   // DSL-3075 Unknown setting
  ...
}
```

## 5. 示例数据（仅设计稿 / 演示，正式模型禁用）

```dbml
Table customer_demo {
  id     bigint      [pk]
  name   varchar(200)
  status varchar(20)
  records [example] {
    1, '张三', 'active'
    2, '李四', 'churned'
  }
}
```

正式模型里描述值域，用 metadata 而不是行数据：

```dbml
Table customer_status_ref {
  status varchar(20) [not null, definition: "客户状态（码值）", code_set: "CS_CUST_STATUS", allowed_values: "active,churned,frozen"]
}
```

## 6. 注释模板

```dbml
// 主题域：order（订单）· 贴源 3NF · 一期（D27/D29 只跑 3NF）
// 事实粒度：一行 = 一个订单行（order_line）；订单头 total_amount 为汇总冗余
// 责任人：王五（owner）/ 李四（steward）· 依据：需求 REQ-2026-114

Table orders [
  layer: "source",
  domain: "order"
] {
  id           bigint      [pk, definition: "订单代理主键"]
  customer_id  bigint      [not null, definition: "下单客户"]  // 跨域：见 Ref 行，本文件已 import crm.dbml
  total_amount decimal(18,2) [not null, definition: "订单含税总额", unit: "CNY"]
  // TODO(chenxin): RV-007 待 TDS 回填质量规则后补 dq_rules
}
```

## 7. ❌ / ✅ 对照

| ❌ 写法 | ✅ 写法 | 原因 |
|---|---|---|
| `Table customer { id int [pk] }` | 每列一行 | DBML 按行解析 |
| `owner: 张三` | `owner: "张三"` | 裸标识符报错 |
| `synonyms: ["客户号"]` | `synonyms: "客户号,客户编号"` | 不支持数组字面量 |
| `varchar` | `varchar(200)` | CM-007 |
| `decimal` | `decimal(18,2)` | CM-008 |
| `amount float` | `amount decimal(18,2)` | 金额禁用浮点 |
| `Table order { ... }` | `Table orders { ... }` | `order` 是保留字（CM-001） |
| `col_name` | `name` | 禁止 `col_` 前缀（CM-003） |
| 注释里写业务定义 | `definition: "..."` | 注释不参与校验 |
| 注释掉的旧表 | 删除 | Git 留历史 |
