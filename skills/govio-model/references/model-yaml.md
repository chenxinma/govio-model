# 工程清单 `model.yaml`（govio-model）

> 工程级键与清单字段的**唯一出处**。语法硬约束、值编码、键位置与允许值、诊断码见
> `skills/dbml-authoring/references/syntax-contract.md`；继承优先级（R14）见 `../SKILL.md`。
> 本文件与那份的分工见 `docs/skills.md` §3。

## 为什么在 `model.yaml` 而不在 DBML

DBML 的 `Project` 块**拒绝自定义属性**（`DSL-3006 A Project shouldn't have a setting list`），
spec §4 原写的「paradigm 位置 = 文件/Project」在 DBML 里写不出来 → **工程级键一律落这里**。

`META_KEYS.targets` 含 `project` 的键就是项目级键，表级可覆盖：

| 键 | 允许值 / 说明 |
|---|---|
| `paradigm` | `3nf` \| `star` \| `datavault`（一期只 `3nf`，D29） |
| `lifecycle_state` | `draft` \| `in_review` \| `approved` \| `published` \| `retired` |
| `owner` / `steward` / `custodian` | Data Owner（Accountable）/ Steward（Responsible）/ Custodian（IT） |
| `system_of_record` | 源系统登记 |
| `change_set` | 变更集 |

**项目级键写一次就够**，不要逐表复制 —— 表级一旦与工程级不一致，GV 组判据按表级为准报冲突（R14）。

## 最小形状

```yaml
name: sample-3nf
version: "0.1.0"        # 引号！1.10 会被 YAML 当数字 → 1.1
paradigm: 3nf
lifecycle_state: draft
owner: 张三
steward: 李四
custodian: DBA 组
system_of_record: crm_prod

inputs:
  entry: models/sample/main.dbml
  materials: []
  tds_source: null      # tds-source.yaml；null = 走 CSV adapter 或降 unknown

checks: default         # 或工程级 checks.yaml 路径（覆盖 severity/params 必须留痕）

gate:
  mode: strict          # strict | reference_only（后者需留痕，SC-004）
  block_on: [error]
  scorecard_thresholds: null   # 一期不启用（D17 修订）
```

真实样例：`models/sample/model.yaml`（多文件工程）、`models/demo01/model.yaml`（Studio 新建）。

## 三个坑

1. **`version` 必须带引号**：`1.10` 会被 YAML 解析成数字 `1.1`，指纹与版本比对全错。
2. **`inputs.entry` 是工程入口 DBML 的相对路径**，入口文件只放 `use * from` + `Project` 块。
3. **`checks` / `gate` 是校验与门槛的配置位**：改 `severity`/`params` 必须留痕（否则规则集漂移无从追溯）。
