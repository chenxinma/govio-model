# DSL 与 metadata 键速查（govio-model）

权威注册表在 `src/dsl/metadata.ts`（META_KEYS）；本文是书写口径，改键必须先改注册表。

## 值的三种类型（F2，实测）

DBML 自定义属性**只接受 string / number / bool**：

| 写法 | 结果 |
|---|---|
| `owner: "张三"` | ✅ string（**必须带引号**，裸标识符报 3076） |
| `confidence: 0.91` | ✅ number |
| `cde: true` | ✅ bool |
| `synonyms: ["客户号", "客户编号"]` | ❌ 3076（数组字面量不支持） |
| `cardinality: 1:N` | ❌ 3076 |

**列表/结构化值一律编码成字符串**：

| 键 | 编码约定 | 例 |
|---|---|---|
| `synonyms` / `allowed_values` / `hierarchy` / `not_additive_over` | 逗号分隔 | `synonyms: "客户号,客户编号"` |
| `hierarchy`（细→粗路径） | `>` 分隔 | `hierarchy: "天>月>季>年"` |
| `dependencies`（函数依赖） | `a>b` 多条用 `;` | `dependencies: "region_code>region_name;order_no>order_date"` |
| `dq_rules` / `requirement_refs` | JSON 串（单引号包裹时内部用双引号转义） | `dq_rules: "[{\"type\":\"unique\"}]"` |
| `evidence` | 多个来源逗号分隔，每个 `kind:值` | `evidence: "name:similarity=0.91, explore:overlap=0.83"` |

## 位置与归属

| 键 | 允许位置 | 一期状态 |
|---|---|---|
| `paradigm` · `lifecycle_state` · `owner` · `steward` · `custodian` · `system_of_record` · `change_set` | **`model.yaml`（工程级）**，表级可覆盖 | 一期 |
| `layer` · `domain` · `kind` · `business_process` · `source` · `dependencies` · `update_frequency` · `freshness_sla` · `partition_by` · `retention` | 表 | 一期 |
| `cardinality` · `optional` · `evidence` · `confidence` | **ref**（写在 `Ref:` 行尾方括号里） | 一期 |
| `definition` · `term_id` · `synonyms` · `standard` · `metric_code` · `code_set` · `allowed_values` · `unit` · `cde` · `sensitivity` · `masking` · `derived` · `dq_rules` · `tds_rule_id` · `known_issue` · `timezone` · `requirement_refs` | 字段（`definition`/`term_id`/`retention` 等也可写表级） | 一期 |
| `grain` · `fact_type` · `measure` · `additivity` · `hierarchy` · `degenerate` · `junk` · `role` · `scd` · `bk` · `sys` · `hub` · `weighting_factor` | Star / Vault 档 | **二期占位**（键可用，规则不加载，D27/D29） |

## 关系（ref）写法

```dbml
// 匿名 ref + 行内 metadata（唯一可行形式；命名 ref 块里写属性报 3063）
Ref: customer.id < orders.customer_id [cardinality: "1:N", evidence: "graph:RELATES_TO", confidence: 0.91]
```

- 关系符：`<`（左一右多）、`>`（左多右一）、`-`（一对一）、`<>`（多对多）。
- 逆向产物是 `?<?`（基数未知）+ `cardinality: "unknown"`；**确认后才改**。
- `evidence` 至少一条可复现来源；只有 `name:similarity` 不足以定论（RV-002）。
- `confidence` 0–1；< 0.6（默认阈值）说明还在提议阶段（RV-003）。

## 类型（F9）

- 类型名**小写**；参数是类型名的一部分：`varchar(32)`、`decimal(18,2)`。
- 白名单按**基础类型**匹配（`varchar` 匹 `varchar(32)`）；`decimal` 缺 precision 报 CM-008，
  `varchar` 无长度报 CM-007。
- 枚举引用保持模型里声明的**原样大小写**（归一 pass 会保护 Enum 引用）。

## 工程清单（`model.yaml`）最小形状

```yaml
name: sample-3nf
version: "0.1.0"        # 引号！1.10 会被 YAML 当数字 → 1.1
paradigm: 3nf
lifecycle_state: draft
owner: 张三
inputs:
  entry: models/sample/main.dbml
  materials: []
  tds_source: null
checks: default          # 或工程级 checks.yaml 路径（覆盖 severity/params 必须留痕）
gate:
  mode: strict           # strict | reference_only（后者需留痕，SC-004）
  block_on: [error]
```
