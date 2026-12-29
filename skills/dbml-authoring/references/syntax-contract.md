# DBML v2 语法约束与判据速查（govio-model）

实测环境：`@dbml/core` 13.1.1。钩子：`src/dsl/parse.ts`（唯一合法解析入口）、`src/dsl/metadata.ts`（键注册表）。

## 1. 先选对语法层

`@dbml/core` 同时带**两套语法**，能力不同：

| 构造 | `parse(text,'dbml')`（旧） | `parse(text,'dbmlv2')` / `parseDbmlProject()`（新） |
|---|---|---|
| 表/列自定义属性 | ❌ `Expected "headercolor","note:"...` | ✅ |
| `TablePartial` + `~` | ❌ | ✅ |
| `records { }` | ❌ | ✅ |
| `checks { }` | ❌ | ✅ |
| 关系可选侧 `>?` | ❌ | ✅ |
| `enum … as Alias` | ❌ | ✅ |
| 索引 `([desc])` 排序 | ❌ | ✅ |
| Ref 块自定义属性 | ❌ | ✅ |

**结论**：本仓模型一律走 `dbmlv2`（`parseModel()` → `parseDbmlProject()`）。写探针/一次性脚本时也必须显式传 `'dbmlv2'`，否则所有 metadata 会被语法层拒掉，容易误判成「DBML 不支持自定义属性」。

另外两条 API 陷阱：

- `parse(text)` 产出的 token 文件路径恒为 `/main.dbml`（F3）→ 诊断无法定位到真实文件。要真实路径必须 `setDbmlSource(path, text)` + `parseDbmlProject(path)`。
- `ModelExporter.export(db, 'json')` 缺 `{ isNormalized: false }` 会因循环引用抛错。

## 2. 值、引号与字符串

| 场景 | 写法 | 说明 |
|---|---|---|
| 自定义属性字符串 | `owner: "张三"` | **必须带引号**；裸标识符报错 |
| 数字 / 布尔 | `confidence: 0.91` / `cde: true` | 不加引号；`"0.91"` 会被当字符串（META-003） |
| 颜色（表头） | `headercolor: #3498DB` | 仅展示 |
| 类型带空格 | `"double precision"` | 类型名不能含空格，除非加双引号 |
| 类型带参数 | `varchar(32)`、`decimal(18,2)` | 参数是类型名的一部分，原样写 |
| 默认值 | `default: 123` / `default: 'active'` / `` default: `now()` `` / `default: false` | 表达式用反引号 |
| 多行文本 | `Note: '''...'''` | 缩进取公共前导空格；`\` 续行；`\'` 转义 |
| 枚举值含空格 | `"On Hold"` | 双引号 |
| 注释 | `// 行注释`、`/* 块注释 */` | 不用 `--`、`#` |

**不支持**：数组/对象字面量、列表语法糖、`${}` 插值。自定义属性值只可能是 string / number / bool（+ 颜色字面量）。

## 3. 列表与结构化值一律编码成字符串

| 键族 | 编码 | 分隔符 | 例 |
|---|---|---|---|
| `synonyms`、`allowed_values`、`not_additive_over` | 列表字符串 | `,` | `synonyms: "客户号,客户编号"` |
| `hierarchy` | 细→粗路径 | `>` | `hierarchy: "天>月>季>年"` |
| `dependencies` | FD 列表；条内 `a+b>c` | 条间 `,`（条内 `>`） | `dependencies: "region_code>region_name,order_no>order_date"` |
| `dq_rules`、`requirement_refs` | JSON 串 | — | `dq_rules: "[{\"type\":\"unique\"}]"` |
| `evidence` | 多个来源 | `,` | `evidence: "explore:overlap=0.83,human"` |

解码失败不抛，报 `META-007`（warn）；类型不对报 `META-003`（error）。

## 4. 键位置（写错位置 = META-002 error）

| 位置 | 键 |
|---|---|
| `model.yaml`（工程级，表级可覆盖） | `paradigm`、`lifecycle_state`、`owner`、`steward`、`custodian`、`system_of_record`、`change_set` |
| 表级 `[...]` | `layer`、`kind`、`domain`、`business_process`、`source`、`dependencies`、`update_frequency`、`freshness_sla`、`partition_by`、`retention`、`definition`、`dq_rules`、`evidence`、`confidence`、`charset`、`collation`、`requirement_refs`、`known_issue` |
| 字段级 `[...]` | `definition`、`term_id`、`synonyms`、`standard`、`metric_code`、`code_set`、`allowed_values`、`unit`、`cde`、`sensitivity`、`masking`、`derived`、`dq_rules`、`tds_rule_id`、`known_issue`、`timezone`、`source`、`retention`、`charset`、`collation`、`requirement_refs` |
| `Ref:` 行尾 | `cardinality`、`optional`、`evidence`、`confidence` |
| 二期占位（可写不校验，`META-008` info） | `grain`、`fact_type`、`hierarchy`、`measure`、`additivity`、`not_additive_over`、`degenerate`、`junk`、`role`、`weighting_factor`、`scd`、`bk`、`sys`、`hub` |

允许值（枚举键）：

| 键 | 允许值 |
|---|---|
| `paradigm` | `3nf` \| `star` \| `datavault` |
| `layer` | `source` \| `vault` \| `mart` |
| `kind` | `entity` \| `fact` \| `dimension` \| `hub` \| `link` \| `satellite` \| `pit` \| `bridge` \| `code` |
| `lifecycle_state` | `draft` \| `in_review` \| `approved` \| `published` \| `retired` |
| `cardinality` | `1:1` \| `1:N` \| `M:N` \| `unknown` |
| `additivity` | `additive` \| `semi_additive` \| `non_additive` · `fact_type`：`transaction` \| `periodic_snapshot` \| `accumulating_snapshot` |

> 完整 54 键以 `src/dsl/metadata.ts` 的 `META_KEYS` 为准；新增键必须先改注册表。

## 5. 类型与命名判据（`config/naming.default.yaml`）

| 规则 | 码 | 判据 |
|---|---|---|
| 标识符 ASCII、无空格、无连字符、非保留字 | CM-001 | `order`/`group`/`user`/`date`/`level` 等命中即错 |
| 标识符 ≤63 字符 | CM-002 | 取最严方言（PG 63） |
| snake_case；表名按 kind 前缀 | CM-003 | `code_` 前缀用于码表；`fact_/dim_/hub_/lnk_/sat_` 二期 |
| 无意义名/纯数字后缀 | CM-004 | `tmp`、`test`、`a`、`table1` 等 |
| 一级类型在白名单内 | CM-007 | `varchar/char/character/nvarchar` 必须带长度 |
| `decimal`/`numeric` 必须带 precision | CM-008 | 金额类禁用 `float/double/real` |

写模型的自检口令：**类型小写、带长度/精度、金额用 decimal、码值列用 varchar(n)+code_set、枚举引用保留声明大小写**。

## 6. 诊断码速查（实测）

`DSL-` 前缀 = DBML 解析器诊断（数字码加前缀，避免与规则码撞号），一律 error、阻塞后续规则判断。

| 码 | 含义 | 典型修法 |
|---|---|---|
| `DSL-1005` | 缺逗号/分隔符 | 设置项之间补 `,` |
| `DSL-3003` | 表重复定义 | 同名表被两个文件定义；删一个 |
| `DSL-3006` | `Project` 块写了自定义属性 | 挪到 `model.yaml` |
| `DSL-3022` | 非法列类型 | 类型名含空格加引号、去掉非法字符 |
| `DSL-3025` / `DSL-3076` | 自定义属性值类型非法（数组、裸标识符） | 换成带引号的字符串 / number / bool |
| `DSL-3063` | 命名 `Ref` 块里写 metadata | metadata 挪到独立 `Ref:` 行行尾 |
| `DSL-3075` | 未知设置项（如 `TablePartial [owner: ...]`、`Table [任意键]` 在个别语法层） | 只在支持自定义属性的对象/语法层写 |
| `DSL-4000` | 引用不存在的表 | 补 `use * from './x.dbml'`（import 不传递） |
| `DSL-4001` | `use * from` 文件不存在 | 修路径（必须相对、带 `.dbml` 亦可省略） |
| `DSL-5013` | 被 import 的文件自身有错 | 先修那个文件 |
| `DSL-5001` | 关系端点重复 | 同一条关系被写了两遍（两文件都写 Ref） |
| `DSL-5007` | 复合关系左右列数不同 | 核对两端列定义；当前解析器不接受四列对五列 |

`META-` 命名空间（schema 层，管「已写的键是否合法」）：

| 码 | 严重度 | 含义 |
|---|---|---|
| `META-001` | warn | 未知键（不静默丢弃，多半是拼错） |
| `META-002` | error | 键位置非法 |
| `META-003` | error | 值类型与注册表不符 |
| `META-004` | warn | 值为空 |
| `META-005` | error | 枚举值不在允许清单 |
| `META-006` | error | `confidence` 越出 0–1 |
| `META-007` | warn | 列表/JSON/FD 字符串解码失败 |
| `META-008` | info | 使用了二期占位键（一期不校验） |

缺失类问题（该有没写）不在这层：属规则引擎（GV-001 缺 owner、GL-002 缺定义、DQ-001 无质量规则），两层不交叉。

## 7. 常见报错 → 修法

| 报错 | 根因 | 修法 |
|---|---|---|
| `Expected " " but "P" found`（`TablePartial` 处） | 旧语法层 | 换 `dbmlv2` / `parseDbmlProject` |
| `Expected "headercolor","note:"...` | 旧语法层 + 自定义属性 | 同上 |
| `Table 'x' does not exist in Schema 'public'` | 跨文件未 import（不传递） | 引用方自己 `use *` |
| `Custom setting 'synonyms' must be a string, a color literal, a number literal, or a boolean literal` | 数组字面量 | 编码成字符串 |
| `Unknown 'owner' setting` | 写在 `TablePartial` 或旧语法层的表头 | 表级写，partial 只放列 |
| `Expected " ", ")", or "," but "[" found` | 旧语法层的索引排序 | 用 `dbmlv2` |
| 一对一外键建在了错误的列 | 短式/块式第二个列才是 FK | 核对方向 |
| DDL 里缺约束 | 类型/约束写法超出方言能力 | 见五方言矩阵（duckdb/trino 走 emit-from-model） |
