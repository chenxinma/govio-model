# 什么是 DBML

> 面向 govio-model 的 DBML 入门与速查 · 2026-12-26 · 实测环境：`@dbml/core` 13.1.1（见 `docs/proposal/probes/dbml/`）

**一句话**：DBML（Database Markup Language）是一个开源的**纯文本数据库模式描述语言**——用类似 SQL 但更接近人类阅读习惯的语法写表、字段、索引、关系、枚举，然后由工具把它画成 ER 图、生成文档、或翻译成各方言 DDL。

```dbml
Table customer {
  id     bigint      [pk, increment]
  code   varchar(32) [not null, unique, note: '客户编码：全局唯一']
  name   varchar(200) [not null]
  region_code varchar(10)
}

Table customer_contact {
  id          bigint [pk, increment]
  customer_id bigint [not null, ref: > customer.id]
  value       varchar(200)
}
```

上面十几行就是一张可 diff、可评审、可进 Git 的模型文件。它**不是** SQL：没有 `CREATE`、没有执行引擎、没有连接串，只是一份能被工具读取的**结构声明 + 元数据**。

---

## 1. 它解决什么问题

| | SQL DDL | DBML |
|---|---|---|
| 面向对象 | 数据库（执行） | 人、评审、图表、文档、CI |
| 语法噪声 | `CREATE TABLE`、`CONSTRAINT`、引号、方言差异 | 表名 + 花括号，逗号分列 |
| 方言 | 一库一写法 | 一份文本 → 多种方言 |
| 可读性 | 中等 | 高（列宽对齐、无模板字面） |
| 能否表达业务语义 | 只能靠注释 | 一等公民：自定义属性（`definition`、`owner`、`cde`…） |
| 用途 | 建库 | **设计真源**：图 / 文档 / SQL / 校验都从它派生 |

在 govio-model 里，这个差别正是立项前提（决策 D9）：**模型文本是唯一真源，画布是视图，DDL 是派生物**。DBML 之于 SQL，约等于 Markdown 之于 HTML。

---

## 2. 生态四件套

| 工具 | 作用 | 备注 |
|---|---|---|
| [dbdiagram.io](https://dbdiagram.io) | 左边写 DBML、右边实时出 ER 图 | 免费在线工具 |
| [dbdocs.io](https://dbdocs.io) | 把 DBML 渲染成可发布的表文档站 | `dbdocs build x.dbml` |
| [`@dbml/core`](https://dbml.dbdiagram.io/js-module/core/) | JS/TS API：DBML ⇄ SQL ⇄ JSON | 本仓依赖，pin `13.1.1` |
| [`@dbml/cli`](https://dbml.dbdiagram.io/cli/) | 命令行：`dbml2sql` / `sql2dbml` | 逆向与导出 |

DBML 本身开源（[holistics/dbml](https://github.com/holistics/dbml)，`@dbml/core` 为 Apache-2.0）。

---

## 3. 核心语法

语法层面只有十几个构造，全部见 [官方 Core syntax](https://dbml.dbdiagram.io/docs/)。下面按「写模型时真正会用到的顺序」排。

### 3.1 Project

```dbml
Project govio_sample {
  database_type: 'PostgreSQL'
  Note: '三主题域 3NF 贴源样例'
}
```

`database_type` 影响导出 DDL 的方言倾向；`Note` 只用于展示。
⚠️ **govio-model 约定**：业务/治理类键（`owner`、`paradigm`…）不放 Project 块，放工程级 `model.yaml`——Project 块的自定义属性在不同版本上支持不一致。

### 3.2 Schema

```dbml
Table core.customer {
  id bigint [pk]
}
```

表名写成 `schema.table` 即落入该 schema；不写 schema 的一律进 `public`。别名：`Table very_long_name as C { ... }`，之后 `Ref: C.id < x.c_id` 可用。

### 3.3 Table 与字段

```dbml
Table customer [
  note: '客户主数据'
] {
  id        bigint       [pk, increment]
  code      varchar(32)  [not null, unique]
  status    varchar(20)  [not null, default: 'active']
  amount    decimal(18,2)
  created_at timestamp   [default: `now()`]
}
```

- 类型**不校验**：写数据库叫得出来的任何类型都行；类型名含空格要加双引号（`"double precision"`）。
- 字段设置（方括号里，逗号分隔）：

| 设置 | 含义 |
|---|---|
| `pk` / `primary key` | 主键（复合主键走 `indexes`） |
| `not null` / `null` | 空值约束（**默认可空**） |
| `unique` | 唯一 |
| `increment` | 自增 |
| `default: ...` | 默认值（见下） |
| `note: '...'` | 备注（仅展示） |
| `ref: > t.c` | 行内声明外键 |
| ``check: `expr` `` | 列级 check 表达式 |
| 任意键 | **自定义属性**（DBML v2），如 `definition: "客户编码"` |

默认值四种写法：数字 `default: 123`、字符串 `default: 'direct'`、表达式反引号 ``default: `now()` ``、布尔 `default: false`。

### 3.4 索引

```dbml
Table booking {
  id          bigint
  country     varchar(2)
  booking_date date
  created_at  timestamp
  indexes {
    (id, country) [pk]                    // 复合主键
    created_at [name: 'idx_created_at']   // 命名索引
    booking_date [type: hash]             // 索引类型
    (country [asc], created_at [desc])    // 排序
    (`lower(country)`)                    // 表达式索引
  }
}
```

### 3.5 关系（Ref）：四种基数

| 写法 | 含义 | 例 |
|---|---|---|
| `<` | 一对多 | `customer.id < contact.customer_id` |
| `>` | 多对一 | `contact.customer_id > customer.id` |
| `-` | 一对一 | `customer.id - customer_profile.customer_id` |
| `<>` | 多对多 | `author.id <> book.id` |

同一关系有三种写法（下面用三条不同关系分别演示，语义等价）：

```dbml
Table customer { id bigint [pk] }

// 1) 短式：一行一条关系
Table contact {
  id bigint [pk]
  customer_id bigint
}
Ref: contact.customer_id > customer.id [delete: cascade]

// 2) 块式：可命名，适合在块里写明引用动作
Table invoice {
  id bigint [pk]
  customer_id bigint
}
Ref invoice_customer_fk {
  invoice.customer_id > customer.id [update: no action]
}

// 3) 行内式：写在字段设置里，最紧凑
Table shipment {
  id bigint [pk]
  customer_id bigint [ref: > customer.id]
}
```

补充能力：

- **可选侧**：关系符任一侧加 `?`，表示该侧不必匹配（如 `[ref: >? customer.id]`：联系人可以没有客户）。
- **复合外键**：`Ref: m.(id, country) > p.(id, country)`。
- **跨 schema**：`Ref: blogging.posts.user_id > core.users.id`。
- **引用动作**：`delete` / `update` ∈ `cascade | restrict | set null | set default | no action`。
- **一对一方向**：短式/块式里**第二个**列是外键列；行内式里写 `ref` 的那一列是外键列。

### 3.6 Enum

```dbml
enum order_status {
  pending [note: '待支付']
  paid
  shipped
  "On Hold"        // 含空格/特殊字符用双引号
}

Table orders {
  id     bigint [pk]
  status order_status [not null, default: 'pending']
}
```

### 3.7 TablePartial（可复用字段块）

```dbml
TablePartial audit_columns {
  created_at timestamp [not null, default: `now()`]
  updated_at timestamp [not null, default: `now()`]
}

Table orders {
  ~audit_columns
  id bigint [pk]
}
```

注入用 `~name`。冲突优先级：**表内本地定义 > 后注入的 partial**。适合把审计列、软删列、公共索引抽出来。

### 3.8 Records（示例数据）

```dbml
Table customer {
  id   bigint
  name varchar(200)
  records [example] {
    1, '张三'
    2, '李四'
  }
}
```

可写在表内或表外（`records customer(id, name) { ... }`）。标 `[example]` 的只做文档示例，导出 SQL 时不落 `INSERT`。**govio-model 不启用此特性**（样例数据不进模型，避免模型漂移）。

### 3.9 多文件工程

```dbml
// main.dbml（入口）
use * from './customer.dbml'
use * from './order.dbml'

Project sample {
  Note: '入口只负责挂载与项目说明'
}
```

实测约束（`docs/proposal/probes/dbml/`、`models/sample/main.dbml` 注释）：

- `use * from` **不传递**：每个文件只能看见自己**直接** import 的表；跨文件引用时，引用方必须自己 import 被引用方。
- 同一文件被多处 import 不会重复建表。
- 可用 `./x.dbml` / `./x` / `x.dbml`；**绝对路径不行**。

### 3.10 注释与多行字符串

```dbml
// 单行注释
/* 块注释 */

Project p {
  Note: '''
  多行文本：
  缩进取公共前导空格，`\` 续行，`\'` 转义。
  '''
}
```

---

## 4. 在 govio-model 里怎么用（DBML v2 + metadata）

govio-model 的 DSL = **DBML v2 + 自定义属性（metadata）**，不是原生 DBML 的全部能力：

- **唯一合法解析入口**：`src/dsl/parse.ts` 的 `parseModel()` → `Parser.parseDbmlProject()`。
  直接用 `Parser.parse(text, 'dbml')` 是**旧语法**，自定义属性会被语法错误拒掉（见 §5）。
- **键注册表**：`src/dsl/metadata.ts` 的 `META_KEYS`（54 个键），键位置与允许值速查见 `skills/dbml-authoring/references/syntax-contract.md` §4。改键先改注册表。
- **值的类型只有三种**：`string` / `number` / `bool`（另允许颜色字面量）。列表、函数依赖、JSON 结构一律**编码成字符串**：

| 键 | 编码 | 例 |
|---|---|---|
| `synonyms` / `allowed_values` | 逗号分隔 | `synonyms: "客户号,客户编号"` |
| `hierarchy` | `>` 分隔（细→粗） | `hierarchy: "天>月>季>年"` |
| `dependencies` | 多条 `;`、条内 `>` | `dependencies: "region_code>region_name"` |
| `dq_rules` | JSON 串 | `dq_rules: "[{\"type\":\"unique\"}]"` |

- **位置**：工程级键（`paradigm`、`lifecycle_state`、`owner`…）写 `model.yaml` 的表级可覆盖；表级键（`layer`、`domain`、`source`…）写表头方括号；字段级键（`definition`、`term_id`、`cde`、`sensitivity`…）写字段方括号；关系级键（`cardinality`、`evidence`、`confidence`）写 `Ref:` 行尾。
- **Star / Vault 键**（`grain`、`additivity`、`scd`…）一期可写但不跑规则（D27/D29 二期占位）。
- **DDL 出口**：postgres / mysql / oracle 走 `@dbml/core` 原生导出；duckdb / trino 走 emit-from-model（D25），因此模型里不要依赖 DBML 的方言特化写法。
- **目标方言**：`model.yaml` 写 `targets: [duckdb, trino]`（可多选，允许 postgres / mysql / oracle / duckdb / trino）。`verify:ddl` 只校验这里声明的库；**不写则五种都校验**。不写时 PH-001/002/007 判据降 `unknown`（不猜目标库，D28）。

推荐写法（取自 `models/sample/crm.dbml`）：

```dbml
Table customer [
  layer: "source",
  domain: "crm",
  owner: "张三",
  system_of_record: "crm_prod.public.customer",
  dependencies: "region_code>region_name"
] {
  id bigint [pk, increment, definition: "客户代理主键", term_id: "T_CRM_CUST_ID"]
  code varchar(32) [not null, unique, cde: true, definition: "客户编码", synonyms: "客户号,客户编号"]
  region_code varchar(10) [definition: "所属大区编码"]
  region_name varchar(50) [definition: "所属大区名称（冗余）", derived: "region_code → dim_region.name"]
}
```

---

## 5. 版本陷阱（实测，`@dbml/core` 13.1.1）

| 现象 | 原因 | 对策 |
|---|---|---|
| 自定义属性报 `Expected "headercolor", "note:"...` | 走了旧语法 `parse(text, 'dbml')` | 用 `parse(text, 'dbmlv2')` 或 `parseDbmlProject()` |
| `Must be a string, a color literal, a number literal, or a boolean literal` | 写了数组字面量 `synonyms: ["a","b"]` | 编码成字符串（§4） || `parse(text)` 的 token 路径永远是 `/main.dbml` | 单文件 API 不给真实路径 | 只能走 `setDbmlSource()` + `parseDbmlProject()`（F3） |
| `ModelExporter.export(db, 'json')` 抛循环引用 | 缺 `{ isNormalized: false }` | 固定带上该选项 |
| 复合主键想用多个 `[pk]` | 语法上只认 `indexes` 里的 `(a, b) [pk]` | 改 `indexes` |

同一份模型在不同语法层的能力差异（13.1.1 实测）：

| 构造 | `parse(..., 'dbml')` | `parse(..., 'dbmlv2')` / `parseDbmlProject()` |
|---|---|---|
| 表/列自定义属性 | ❌ | ✅ |
| TablePartial `~` | ❌ | ✅ |
| Records | ❌ | ✅ |
| `checks { }` | ❌ | ✅ |
| 关系 `?` 可选侧 | ❌ | ✅ |
| Enum 别名 `as` | ❌ | ✅ |
| 索引 `[desc]` 排序 | ❌ | ✅ |
| Ref 块自定义属性 | ❌ | ✅ |

> 结论：**「DBML v2」不是营销词，是另一套语法。** 写文档、写工具、写检查时都要问一句「这是哪一层的语法」。

---

## 6. 常见坑清单

1. **类型名带空格**必须加双引号：`"double precision"`；带括号的类型照写 `decimal(18,2)`。
2. **默认可空**：不写 `not null` 就是可空，治理检查里这是常见漏项。
3. **`varchar` 不带长度**在 govio-model 会报 CM-007；`decimal` 不带精度报 CM-008。
4. **关系方向**别写反：`>` 是「左边多、右边一」；`posts.user_id > users.id` 指 posts 是多方。
5. **一对一方向**：短式第二个列 / 行内式带 `ref` 的列才是外键列。
6. **枚举引用**保持模型里声明的大小写（归一化 pass 会保护枚举引用）。
7. **一列一行**：不要把 `Table a { id int }` 写在一行里，DBML 按行解析。
8. **多文件 import 不传递**（§3.9），缺 import 的报错是「Table 'x' does not exist in Schema 'public'」。
9. **注释用 `//`**，不要用 `--`（SQL 习惯）；`#` 只在颜色字面量里有意义。
10. **自定义属性里的引号**：字符串必须带引号（裸标识符报 DSL-3076，本版实测报 DSL-3025，码随版本变动，语义一致）；字符串里再放 JSON（`dq_rules`）要转义。

---

## 7. 动手三分钟

```bash
# DBML → SQL（postgres）
npx @dbml/cli dbml2sql schema.dbml --postgres -o schema.sql

# SQL → DBML（逆向）
npx @dbml/cli sql2dbml --postgres schema.sql -o schema.dbml

# 文档站
npx dbdocs build schema.dbml
```

```js
// 代码里用：语义化读取 + 导出
import { Parser, ModelExporter } from "@dbml/core";
const parser = new Parser();
parser.setDbmlSource("/main.dbml", fs.readFileSync("main.dbml", "utf8"));
const db = parser.parseDbmlProject("/main.dbml");
const json = JSON.parse(ModelExporter.export(db, "json", { isNormalized: false }));
```

---

## 8. 延伸阅读

| 主题 | 位置 |
|---|---|
| 官方核心语法（本文件 §3 的权威源） | <https://dbml.dbdiagram.io/docs/> |
| 语言基础（标识符、字符串、注释、多行文本） | <https://dbml.dbdiagram.io/syntax/language-basics/> |
| 富化与可视化（自定义属性、Note、Metadata 块、颜色） | <https://dbml.dbdiagram.io/syntax/enrichment-visualization/> |
| JS API（`@dbml/core`） | <https://dbml.dbdiagram.io/js-module/core/> |
| 源仓库与 issue | <https://github.com/holistics/dbml> |
| **本仓的书写口径**（键、编码、位置、ref 写法） | `skills/dbml-authoring/references/syntax-contract.md` |
| 本仓实测取证（门径、诊断、round-trip 缺陷） | `docs/proposal/probes/dbml/README.md` |
| 为什么选 DBML 而非画布/纯 DDL | `docs/proposal/2026-12-12-govio-model-spec.md` §4 / §1.1（D9、D3） |
| 示例模型工程 | `models/sample/`（多文件）、`models/crm/`（逆向产物） |

> 本文所有 `dbml` 片段均已在 `@dbml/core` 13.1.1 的 `dbmlv2` 语法下解析通过，仅 §3.9 的多文件布局为结构示意（需真实文件才能解析）。
