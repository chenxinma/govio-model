# govio-model 模型检查清单 v1.1（定稿，作为验收基线）

> 2026-12-13 定稿 / **2026-12-18 修订 v1.1** · 起草：规格起草 · 配套：`2026-12-12-govio-model-spec.md` §5、**`2026-12-18-govio-model-roadmap.md`（一期执行基线）**
> **裁决记录（2026-12-13 owner）**：① error/warn 分档**按本清单现状**；② **一期不设 Scorecard 分数阈值，只用 error 阻塞定稿**（分数与证据仍出，作为参考与试点基线）；③ ~~一期 138 条一次做完，不分批~~ → **已被 2026-12-18 裁决修订（见下）**。
> **裁决记录（2026-12-18 owner 两轮，D23–D34）**：**D27 Data Vault 整组延后**、**D29 Star 整组延后（一期只做 3NF）**、**D30 规则集配置化**（一期 = `checks.yaml` 中 enabled 集合，验收基线随它浮动）。→ 一期 **93 条 · 10 组**，延后 **48 条**（ST 25 + DV 17 + CV-003/005/006 + XS-002/010 + RV-007）。
> 用途：把「范式 + 治理 + 术语 + 覆盖 + 质量 + 物理方言 + 门槛」的检查项摊开成可评审、可排期的清单。共 **12 组 · 141 条**：**93 条一期落地**、48 条延后；一期的 93 条中 **90 条可机器自动判定**、3 条需人参与（GL-005、GL-011、SC-003）。
> **编号权威性（D24）**：本清单是码号的**唯一权威**，spec §5.1 已按本表回改（v1.1）；产品默认码表 `checks.default.yaml` 与本表逐条对应，`verify:catalog` 守漂移。
> 编号规则：`组前缀-序号`；级别 = error（阻塞定稿）/ warn（提示，不阻塞）/ info（留痕与清单）；「自动」= 是否可机器判定（否则 Agent 出草案 + 人裁决）；**⏸ = 延后二期（`checks.yaml` 中 `phase: 2` / `enabled: false`）**。

## 0. 通则

**三态判定**（沿用 govio caliber 纪律）
- `conflict`：有明确证据违反规则 → 报 error/warn
- `unknown`：证据不足（如函数依赖未声明、素材缺失、基数未确认）→ **不报违规，进「人工确认清单」**
- `consistent`：规则可判且通过
- **禁止启发式猜测**（不用同义词词典、不按名称相似度下结论）；异名同义一类只提示、不自动合并

**执行时机**（v1.1：按 `checks.yaml` 的 `needs` 字段分层，D28/D30）
| 时机 | 跑哪些 | 说明 |
|---|---|---|
| 编辑时（防抖 ~300ms） | **只跑 `needs: [dsl]` 且非 PH 的 53 条**（Tier-0 共 **59**，其中 PH 6 条需目标方言、随保存跑）：语法 + CM- 9 + N3- 14 + XS- 7 + GV- 12 + GL- 6 + DQ- 3 + CV- 2 | 实测 parse 36ms，可实时；**同步、无 IO** |
| 保存/生成说明书前 | 全量（含 GL/CV/GV 需查素材、XS-003/DQ-/GL-006/009/GV-006/007 需查 TDS 与图谱的项） | 需要读 TDS 与素材 |
| 定稿（`lifecycle_state → approved`）前 | 全量 + SC- 门槛 | error > 0 或 SC-00x → 阻塞 |
| PR 评审 | findings 导出为 `path:line:code:message` 行内评论 | 走 CODEOWNERS 派给对应 steward |

**外部输入降级契约（v1.1 新增，D28）**：凡需素材 / 图谱 / TDS 的检查一律 **async + 结果缓存（标注拉取时间）+ 失败降 `unknown`，不抛、不重试、不阻断**（沿用 govio-map `server/caliber-check.ts` 纪律）；TDS 侧另需启动结构自检（`tds-source.yaml` 的 `selfcheck`，D33），自检失败则该实体整体降 `unknown` 并提示。

**门槛（D17 修订版）**
- **一期：唯一门槛 = error 级 findings > 0 → 不得定稿**。Scorecard 分数与证据照常计算并写进说明书第 11 节，但**不阻塞**（没有基线数据时定阈值是拍脑袋）；SC-001/SC-002 一期停用，SC-003（人判三类未裁决）降为 info 并进「人工确认清单」。
- **二期：试点跑过一批真实模型后启用分数阈值**（总分/单类，按范式档位区分），届时 SC-001/002/003 升为 error；切换与放宽均必须留痕（SC-004）。**v1.1：试点已划归二期入口 P2-0（D31），一期出口不含试点。**
- **规则级覆盖（v1.1 新增，D30）**：工程级 `checks.yaml` 可覆盖单条规则的 `severity` / `enabled` / 参数阈值；把 error 降为 warn 或关闭规则必须写 `reason` + `approved_by` 并出 SC-004 类 info 留痕；说明书第 11 节**同时呈报「默认 severity」与「覆盖后 severity」两个口径**，门槛按覆盖后算（R13）。
- **验收基线浮动（v1.1，D30）**：A4 的「逐条有用例」与「每组 ≥2 违例」**对当时 enabled 的集合成立**（一期默认 93 条 · 10 组）；夹具目录名 = 码号，`verify:catalog` 报「enabled 但无夹具」。

**与 Hoberman Scorecard 十类的映射**：Correctness ← N3/ST/DV/XS · Completeness ← CV/GV/GL 的缺失项 · Scheme ← 分层与主题域归属 · Structure ← 键/范式/关系 · Standards ← CM/GL 贯标 · Consistency ← XS/GL · Data ← DQ/PH · **Abstraction / Readability / Definitions ← 人判（Agent 出草案评分 + 证据）**

---

## A. 通用与命名（CM-，9 条，全档位，全一期）

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| CM-001 | 名称非普通标识符 | 含空格、连字符、保留字、非 ASCII（规范包可放宽中文） | warn | ✅ |
| CM-002 | 名称超长 | 超过目标方言上限（取最严：PG 63 / MySQL 64 / Oracle 128） | error | ✅ |
| CM-003 | 命名不符规范包 | 前缀/后缀/单复数/大小写风格（`dim_`/`fct_`/`hub_`/`lnk_`/`sat_` 等，规范包可配） | error | ✅ |
| CM-004 | 拼音缩写或无意义名 | 命中规范包黑名单（`tmp`/`test`/`a1`/纯拼音首字母） | warn | ✅ |
| CM-005 | 同名不同义 | 不同 domain 下同名表/列但 `definition`/`term_id` 不同；O15 追认（2026-12-25）：必须跨 domain，两侧均挂互不相同 `term_id` → 降 info，否则 error（表/列同口径） | error | ✅ |
| CM-006 | 缺 note/定义 | 表或列既无 `definition` 也无 note | warn | ✅ |
| CM-007 | 类型不在企业允许清单 | 如禁用 float 存金额、禁用 text 存码值、禁用无精度 decimal | error | ✅ |
| CM-008 | 精度/标度不合理 | decimal 无 precision；scale > precision；长度 0 或超上限 | error | ✅ |
| CM-009 | 表名与主题域不一致 | 表在 domain A 但命名前缀属 B | warn | ✅ |

## B. 3NF / 实体档（N3-，14 条，**全一期 · 一期核心**）

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| N3-001 | 实体无声明键 | 无 PK 且无候选键声明 | error | ✅ |
| N3-002 | 部分依赖 | 复合键的非键属性只依赖键的一部分（需 `dependencies` 声明） | error | ✅ |
| N3-003 | 传递依赖 | 非键属性决定另一非键属性 | error | ✅ |
| N3-014 | 函数依赖未声明 | 表有 ≥3 个非键属性但无 `dependencies` → N3-002/003 降级 | **unknown** | ✅ |
| N3-004 | 重复组/多值列 | 一列存逗号分隔多值、JSON 数组当属性（**owner 2026-12-24 裁决：本项目不做**） | error | ✅ |
| N3-005 | FK 悬空 | 引用的表/列不存在 | error | ✅ |
| N3-006 | FK 类型不一致 | 与被引列类型/长度/字符集不同 | error | ✅ |
| N3-007 | 循环依赖 | FK 成环（自引用除外） | warn | ✅ |
| N3-008 | 自引用无说明 | 自引用未声明层级或终止条件 | warn | ✅ |
| N3-009 | 孤立实体 | 无任何关系且不归属任何业务过程 | warn | ✅ |
| N3-010 | 冗余列 | 可由同表其他列推导但未标 `derived` + 公式 | warn | ✅ |
| N3-011 | M:N 未落关联表 | ref 使用 `<>` 而无中间表 | error | ✅ |
| N3-012 | 关联表缺复合唯一 | 两个 FK 组合无 unique/PK | warn | ✅ |
| N3-013 | 声明的键与 FD 冲突 | 声明键不能函数决定所有非键属性 | error | ✅ |

## C. 维度星型档（ST-，25 条，**⏸ 整组延后二期（D29）**）

> **⏸ 本组 25 条一期全部不启用**（`checks.yaml` 中 `phase: 2` / `enabled: false`），随 Star 档延后；`grain`/`fact_type`/`measure`/`additivity`/`not_additive_over`/`hierarchy`/`scd`/`degenerate`/`junk`/`role` 等 **metadata 键一期仍进 JSON Schema 占位**（二期开规则即可，既有模型文件不返工）。下表保留作为**二期基线**，不删。

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| ST-001 | fact 无 grain | `kind: fact` 但无 `grain` | error | ⏸ 二期（D29） |
| ST-002 | grain 不决定所用属性 | grain + 维度组合无法唯一确定一行 | error | ⏸ 二期（D29） |
| ST-003 | grain 属性无列 | grain 里点名的属性在 fact 无对应列 | error | ⏸ 二期（D29） |
| ST-022 | fact_type 与 grain 不匹配 | 如 `periodic_snapshot` 但 grain 未含周期 | error | ⏸ 二期（D29） |
| ST-004 | fact 直连 fact | 两 fact 间存在 ref 且不经维度 | error | ⏸ 二期（D29） |
| ST-005 | 非退化维度无 dim | fact 有维度语义列但无对应维表且未标 `degenerate` | error | ⏸ 二期（D29） |
| ST-006 | 一致性维度重复定义 | 同一实体存在多个 dim 表且属性集重叠 | warn | ⏸ 二期（D29） |
| ST-011 | fact 的维度 FK 可空 | 维度外键未 NOT NULL 且无「未知成员」约定 | warn | ⏸ 二期（D29） |
| ST-012 | 缺日期维 | fact 有时间列但未连 `dim_date`（或 role-playing 日期维） | warn | ⏸ 二期（D29） |
| ST-013 | 角色扮演维未声明 | 同一 dim 被多次引用但无 `role` | warn | ⏸ 二期（D29） |
| ST-014 | flag 列过多未收 junk | fact/维表布尔标记列 > 阈值（默认 5）且无 junk 维 | warn | ⏸ 二期（D29） |
| ST-015 | M2M 缺 bridge | 多对多关系无 bridge 表，或 bridge 缺 `weighting_factor` | error | ⏸ 二期（D29） |
| ST-007 | 度量未声明可加性 | `measure: true` 但无 `additivity` | warn | ⏸ 二期（D29） |
| ST-008 | 半可加未说明范围 | `semi_additive` 但无 `not_additive_over` | warn | ⏸ 二期（D29） |
| ST-009 | 可加度量非数值 | `additive` 但类型非数值 | warn | ⏸ 二期（D29） |
| ST-010 | 比率类被声明可加 | 类型/名称为比率占比却标 `additive` 且无反证 | error | ⏸ 二期（D29） |
| ST-021 | fact 无度量 | fact 全是维度列 | warn | ⏸ 二期（D29） |
| ST-025 | 累积快照缺里程碑 | `accumulating_snapshot` 但里程碑日期列不足 2 个 | warn | ⏸ 二期（D29） |
| ST-016 | SCD2 缺三列 | `scd: 2` 但缺 valid_from/valid_to/is_current | error | ⏸ 二期（D29） |
| ST-017 | SCD2 代理键问题 | 无代理键或代理键非唯一 | error | ⏸ 二期（D29） |
| ST-018 | SCD3 缺前值列 | `scd: 3` 但无 `previous_<attr>` | warn | ⏸ 二期（D29） |
| ST-019 | 维表无层级或层级断裂 | 无 `hierarchy`，或 levels 细→粗不连续 | warn | ⏸ 二期（D29） |
| ST-020 | 维度里混度量 | 维表含聚合数值列且未说明 | warn | ⏸ 二期（D29） |
| ST-023 | 退化维重复 | 标 `degenerate` 的列同时存在于某 dim 表 | warn | ⏸ 二期（D29） |
| ST-024 | 雪花化过度 | 维度层级拆成多表但无 hierarchy 声明 | warn | ⏸ 二期（D29） |

## D. Data Vault 档（DV-，17 条，**⏸ 整组延后二期（D27）**）

> **⏸ 本组 17 条一期全部不启用**（含原本就延后的 DV-014），Vault 设计规范与脚手架模板同步延后；`bk`/`sys`/`hub` 与 `kind: hub/link/satellite/pit/bridge` 等**键一期仍进 schema 占位**。DSL 里出现 `paradigm: datavault` 时出一条 info「本期未启用 Vault 校验」。下表保留作为**二期基线**。

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| DV-001 | Hub 无业务键 | `kind: hub` 但无 `bk: true` 列 | error | ⏸ 二期（D27） |
| DV-002 | 复合 BK 未声明顺序 | Hub 多个 bk 列但未声明组合与顺序 | warn | ⏸ 二期（D27） |
| DV-003 | Link 未连 ≥2 Hub | Link 的 ref 指向 Hub 数 < 2 | error | ⏸ 二期（D27） |
| DV-004 | Link 缺审计列 | Link 无代理键或无 load_dts/record source | warn | ⏸ 二期（D27） |
| DV-005 | Hub/Link 无 Satellite | 无任何 Sat 挂靠 | error | ⏸ 二期（D27） |
| DV-006 | Sat 未声明归属 | `kind: satellite` 但无 `hub`/`link` 指向 | error | ⏸ 二期（D27） |
| DV-007 | Sat 之间互引 | Sat 的 ref 指向另一 Sat | error | ⏸ 二期（D27） |
| DV-008 | Sat 缺 delta/审计列 | 无 hashdiff，或缺 load_dts / load_end_date / record source | warn | ⏸ 二期（D27） |
| DV-009 | 命名不符前缀 | 未按 `hub_/lnk_/sat_`（规范包可配） | error | ⏸ 二期（D27） |
| DV-010 | Hub 存描述性属性 | Hub 里出现非键、非审计的描述列（应入 Sat） | error | ⏸ 二期（D27） |
| DV-011 | Link 存非键属性未挂 Sat | Link 有描述列但无 Link Satellite | warn | ⏸ 二期（D27） |
| DV-012 | PIT/Bridge 放错层 | PIT/bridge 标在 `layer: vault` 而非集市/business vault | warn | ⏸ 二期（D27） |
| DV-013 | 多 Sat 列重叠 | 同 Hub 多个 Sat 出现相同属性 | warn | ⏸ 二期（D27） |
| DV-015 | Hub BK 追不到源列 | 无 `source` 映射或映射列不存在 | warn | ⏸ 二期（D27） |
| DV-016 | Sat 缺生效时间 | 无 SCD 语义列（无法表达历史） | warn | ⏸ 二期（D27） |
| DV-017 | 多活 Sat 未声明分工 | 同 Hub ≥2 个 Sat 但未说明各自承载什么 | info | ⏸ 二期（D27） |
| DV-014 | 违反追加式演进 | 对已发布 Hub/Link/Sat 删列/改类型/改 BK | error | ⏸ 二期（D27；需版本 diff） |

## E. 跨层与映射（XS-，10 条，**一期 8 条**）

> **v1.1 判据去星型化（D29/O8）**：一期只有 3NF 一档，XS-001/008 的「一致性维度」口径改为「**共享实体**」，映射目标为上游 `source` 表（vault Hub 分支二期启用）；XS-002 随 DV 延后。若模型只有单层，本组平凡通过。

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| XS-001 | 共享实体/一致性维度追不到源 | mart 的**共享实体**（二期含 dim）未映射到上游 `source` 表（vault Hub 分支二期启用） | error | ✅ |
| XS-002 | Hub BK 追不到源列 | 见 DV-015（跨层视角复核） | error | ⏸ 二期（随 DV，D27） |
| XS-003 | 权威源未命中 | `standard`/`metric_code`/`term_id` 在 TDS/图谱查不到 | error | ✅ |
| XS-004 | 层间缺映射 | mart 的表未映射到上游（vault/source） | warn | ✅ |
| XS-005 | 层间类型不一致 | 如 source `varchar(32)` → mart `varchar(20)` 且无截断说明 | error | ✅ |
| XS-006 | 可空性收紧无说明 | 上游可空 → 下游 NOT NULL 且无默认值/清洗规则 | warn | ✅ |
| XS-007 | 下游出现无来源列 | mart 列在上游找不到且未标 `derived` + 公式 | error | ✅ |
| XS-008 | domain 归属冲突 | 被跨 domain 引用为**共享实体**（二期含一致性维度）但定义不同 | warn | ✅ |
| XS-009 | 码值集冲突 | 同一 `code_set` 在两处允许值不同 | error | ✅ |
| XS-010 | 跨模型工程引用未声明 | 引用了另一个模型工程的表 | warn | ⏸ 二期（多工程） |

## F. 治理与责任（GV-，15 条，全一期）

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| GV-001 | 缺 owner | 表与所属 domain 都无 `owner` | **error（门槛）** | ✅ |
| GV-002 | 缺 steward | 同上 | **error（门槛）** | ✅ |
| GV-003 | 缺 custodian | 同上 | warn | ✅ |
| GV-004 | 三角色混填 | owner = steward = custodian 且无说明 | warn | ✅ |
| GV-005 | 缺权威源 | 无 `system_of_record` | **error（门槛）** | ✅ |
| GV-006 | 权威源与来源不一致 | `source` 指向 A，`system_of_record` 写 B | warn | ✅ |
| GV-007 | CDE 未标识 | 素材/图谱标为关键数据元素但模型未标 `cde` | warn | ✅ |
| GV-008 | 敏感列未分级 | 命中个人信息/敏感词但无 `sensitivity` | **error（合规）** | ✅ |
| GV-009 | 个人信息缺脱敏或保留期 | `sensitivity` 为个人信息但无脱敏说明或 `retention` | **error（合规）** | ✅ |
| GV-010 | 缺保留期 | 无 `retention` | warn | ✅ |
| GV-011 | 缺更新频率/时效 | 无 `update_frequency` 且无 `freshness_sla` | warn | ✅ |
| GV-012 | 未过门槛却标定稿 | `lifecycle_state: approved` 但存在 error findings | **error** | ✅ |
| GV-013 | 已发布模型无变更单 | `published` 后被改但无 ChangeSet | **error** | ✅ |
| GV-014 | 责任人不在归属表 | `owner`/`steward` 未出现在 T4 素材中 | warn | ✅ |
| GV-015 | domain 无归属 | 主题域继承不到 owner/steward | **error** | ✅ |

## G. 术语与定义（GL-，11 条，全一期）

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| GL-001 | 未挂术语 | 表/列无 `term_id`（术语挂接率的分母） | warn | ✅ |
| GL-002 | 缺定义 | 无 `definition` | warn | ✅ |
| GL-003 | 定义是占位 | 定义为「无/待补/TBD」或与名称完全相同 | warn | ✅ |
| GL-004 | 同名异义 | 同一 `term_id` 对应多个不同 `definition` | error | ✅ |
| GL-005 | 异名同义 | 定义高度重合但 `term_id` 不同 | **info（只提示，不自动合并）** | 🤖 草案 + 人判 |
| GL-006 | 定义与 TDS 不一致 | `definition` 与 TDS 标准定义冲突 | error（以 TDS 为准，标 drift） | ✅ |
| GL-007 | 缺同义词 | 图谱/历史里存在别名命中失败但无 `synonyms` | info | ✅ |
| GL-008 | 码值列无允许值 | 枚举/码值列未挂 `code_set` 也未列允许值 | warn | ✅ |
| GL-009 | 码值与标准不一致 | 允许值集合与 TDS 标准的码值定义不同 | error | ✅ |
| GL-010 | 缺单位/表示类 | 金额无币种、时长无单位、比例无基数（ISO 11179 表示类） | warn | ✅ |
| GL-011 | 定义含歧义词 | 定义里出现「大约/一般/原则上」等不可测措辞 | info | 🤖 草案 + 人判 |

## H. 覆盖率与追溯（CV-，9 条，**一期 6 条**）

> **v1.1（D29/O8）**：CV-003/005/006 的判据依赖 fact / 维度 / grain，**随 Star 延后二期**；CV-001/008 的「维度/fact」口径改为「**实体/表**」（Bus Matrix → 业务过程 × 实体/表 覆盖矩阵）。

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| CV-001 | 业务过程未建模 | T1 素材里的业务过程在覆盖矩阵无对应 **entity/表**（二期含 fact） | **error** | ✅ |
| CV-002 | 需求未落地 | `requirement_refs` 指向的需求无对应模型元素 | warn | ✅ |
| CV-003 | 指标不可算 | T3 指标找不到 fact + 维度 + grain 组合 | **error** | ⏸ 二期（随 Star，D29） |
| CV-004 | 孤儿元素 | 模型元素无需求来源且无「通用性」理由 | warn | ✅ |
| CV-005 | 维度未被复用 | 某维度只服务一个业务过程（可能漏了一致性维度复用） | info | ⏸ 二期（随 Star，D29） |
| CV-006 | 一致性维度列不一致 | 同名维度在多个 fact 中属性集不同 | error | ⏸ 二期（随 Star，D29） |
| CV-007 | 素材缺失 | 缺 T1/T3/T4 → 覆盖率与可算率无法计算 | **unknown**（不阻塞，列清单） | ✅ |
| CV-008 | 指标维度/实体不存在 | T3 里点名的维度（**一期口径：实体/表**）在模型中不存在 | warn | ✅ |
| CV-009 | 空主题域 | domain 下无任何表（**owner 2026-12-24 裁决：允许空主题域存在，本项目不做**） | info | ✅ |

## I. 质量规则与 TDS 映射（DQ-，11 条，全一期；执行在 TDS）

> **owner 2026-12-24 裁决**：质量规则在本项目内仅做与数据库设计的关联（保留 `dq_rules` 等 metadata），**不作为检查规则**（DQ 全组不做）。

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| DQ-001 | 列无质量规则 | 无任何 `dq_rules` 声明 | warn | ✅ |
| DQ-002 | 规则无法映射 TDS | 规则类型/粒度 TDS 不支持 | warn | ✅ |
| DQ-003 | CDE 无规则或 TDS 未建 | `cde: true` 但无强规则，或 TDS 里查不到对应规则（**覆盖缺口**） | **error** | ✅ |
| DQ-004 | 无时效声明 | 无 `freshness_sla` | warn | ✅ |
| DQ-005 | 与 TDS 已建规则不一致 | 阈值/类型/有无不同 → **drift，以 TDS 为执行权威** | error | ✅ |
| DQ-006 | PK 无唯一性规则 | 声明了 PK/unique 但 TDS 无对应唯一性检核 | warn | ✅ |
| DQ-007 | NOT NULL 无非空规则 | 同上（非空） | warn | ✅ |
| DQ-008 | 码值列无值域规则 | 有 `code_set` 但无值域检核 | warn | ✅ |
| DQ-009 | FK 无完整性规则 | 有 ref 但无孤儿率检核 | warn | ✅ |
| DQ-010 | 长期不合格未标注 | TDS 合格率持续低于阈值但模型未记「已知问题」 | info | ✅ |
| DQ-011 | 规则阈值不可测 | 阈值为「少量重复」等不可比表述 | warn | ✅ |

## J. 逆向与证据（RV-，7 条，一期 6 条）

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| RV-001 | 基数未确认 | 逆向得到的 ref `cardinality: unknown` | info（进人工确认清单） | ✅ |
| RV-002 | 证据只有名称相似 | `evidence` 仅为 `name:similarity`，无值重叠证据 | info | ✅ |
| RV-003 | 低置信被采纳 | `confidence` < 阈值（默认 0.6）却已进正式模型 | warn | ✅ |
| RV-004 | 类型被归一改写 | 逆向后类型归一 pass 改写过（记录前后值） | info | ✅ |
| RV-005 | 源表未登记 | 源表在 TDS/图谱元数据中不存在 | warn | ✅ |
| RV-006 | 提议区未处理 | Agent 提议的构件既未采纳也未拒绝 | info | ✅ |
| RV-007 | 模型与实库漂移 | 与实库结构比对不一致 | error | ⏸ 二期 |

## K. 物理与方言（PH-，8 条，**全一期**）

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| PH-001 | 目标方言不支持的构造 | Trino 无 PK/FK/UNIQUE/CHECK/INDEX/ENUM/SEQUENCE → 降级为「逻辑约束」 | info（说明书列出） | ✅ |
| PH-002 | DuckDB 无 identity | `increment` → 自动改写为 SEQUENCE + nextval | info | ✅ |
| PH-003 | 缺索引 | 高频查询/连接列无索引（需查询模式素材，无素材则 unknown） | info | ✅ |
| PH-004 | 大表无分区/分布声明 | 行数量级超阈值（默认 1 亿）但无分区/分布键说明 | warn | ✅ |
| PH-005 | 超宽表 | 列数 > 阈值（默认 200） | info | ✅ |
| PH-006 | 大字段进键或索引 | text/blob/长 varchar 参与 PK/索引 | warn | ✅ |
| PH-007 | 缺字符集/排序规则 | 跨库迁移目标含 MySQL/Oracle 但未声明 | info | ✅ |
| PH-008 | 时间列无时区语义 | timestamp 未声明时区或 UTC 约定 | warn | ✅ |

## L. Scorecard 与门槛（SC-，5 条，全一期）

| 码 | 检查什么 | 判据/触发 | 级别 | 自动 |
|---|---|---|---|---|
| SC-001 | 总分低于阈值 | Scorecard 总分 < 配置阈值（按档位） | **一期停用**（只出分）；二期 error | ✅ |
| SC-002 | 单类低于阈值 | 任一类别得分 < 单类阈值 | **一期停用**；二期 error | ✅ |
| SC-003 | 人判三类未裁决 | Abstraction / Readability / Definitions 未由人确认 | **一期 info**（进人工确认清单）；二期 error | 🤖 草案 + 人判 |
| SC-004 | 门槛被放宽 | 当前为「仅参考」模式 | info（留痕：谁、何时、为何） | ✅ |
| SC-005 | 分数比上版下降 | 与上一版本 Scorecard 比较 | warn | ✅ |

---

## 样例：三段 DSL 会报什么

> **v1.1 注（D27/D29）**：例 1（星型）与例 2（Vault）的 `ST-` / `DV-` findings **一期不产出**（整组延后），一期只会报出其中的 GV-/GL-/DQ-/CM-/PH- 部分；**例 3（3NF）一期完整生效**。三例保留作为二期回归基线。

**例 1 · 星型 fact 表（最常见的一批）**
```dbml
Table fct_sales [paradigm: "star", kind: "fact", layer: "mart"] {
  fct_id bigint [pk]
  order_date date
  amount decimal(18,2) [measure: true]
}
```
→ `ST-001` error（无 grain）· `ST-012` warn（有时间列未连 dim_date）· `ST-007` warn（度量未声明可加性）· `GV-001/002` error（缺 owner/steward）· `GV-005` error（缺权威源）· `GL-001` warn（未挂术语）· `DQ-001` warn（无质量规则）· 若素材 T1 里有「销售」业务过程而此表未挂 → `CV-001` error
→ **结论：不得定稿**（存在 error），阻塞清单出现在说明书第 11 节与 PR 评论。

**例 2 · Data Vault Hub（典型误建）**
```dbml
Table hub_customer [paradigm: "datavault", kind: "hub", layer: "vault"] {
  hub_customer_id bigint [pk, increment]
  customer_name varchar(200)
  load_dts timestamp [sys: true]
}
```
→ `DV-001` error（Hub 无业务键）· `DV-010` error（Hub 里存了描述性属性，应入 Satellite）· `DV-005` error（无 Satellite）· `DV-008` warn（缺 hashdiff / record source）· `PH-002` info（DuckDB 下 increment 会改写为 sequence）

**例 3 · 3NF 实体（范式与多值）**
```dbml
Table customer [paradigm: "3nf", kind: "entity"] {
  id bigint [pk]
  city varchar(50)
  region varchar(50)
  tags varchar(500)
}
```
→ `N3-004` error（tags 多值列）· 若声明了 `city → region` 的函数依赖则 `N3-003` error（传递依赖）；**未声明则 N3-003 记 unknown** 并进人工确认清单（不猜测）· `GL-002` warn（region/tags 无定义）

---

## 一期落地取舍（v1.1 重算：D27 + D29 + D30）

| 组 | 条数 | 一期 | 延后 | 备注 |
|---|---|---|---|---|
| CM 通用命名 | 9 | **9** | 0 | 规范包可配，企业自有规范可替换（**M2 前必须先有默认规范包**，否则 CM-003/004/007 无法测） |
| N3 3NF | 14 | **14** | 0 | **一期核心**；N3-002/003 依赖 FD 声明，未声明降级 unknown（N3-014） |
| ST 星型 | 25 | **0** | **25** | **⏸ 整组延后二期（D29）**；与 Kimball 规则一一对应，键位一期占位 |
| DV Data Vault | 17 | **0** | **17** | **⏸ 整组延后二期（D27）**（含 DV-014 追加式演进需版本 diff） |
| XS 跨层映射 | 10 | **8** | **2** | XS-002 随 DV、XS-010 跨模型工程；XS-001/008 判据去星型化 |
| GV 治理责任 | 15 | **15** | 0 | **8 条为 error 级**：门槛级 GV-001/002/005/012/013/015 + 合规级 GV-008/009（旧版误写「7 条」） |
| GL 术语定义 | 11 | **11** | 0 | GL-005/011 由 Agent 出草案、人裁决 |
| CV 覆盖追溯 | 9 | **6** | **3** | CV-003/005/006 随 Star 延后；CV-001/008 口径改「实体/表」；依赖 T1/T3/T4 素材，缺则 unknown |
| DQ 质量与 TDS | 11 | **11** | 0 | 只声明与比对，**执行在 TDS**；8 条需 TDS（走 `tds-source.yaml` 标准结构，D33） |
| RV 逆向证据 | 7 | **6** | **1** | RV-007 实库漂移（二期） |
| PH 物理方言 | 8 | **8** | 0 | PH-003 需查询模式素材，无则 unknown；**与 M4（DDL）同期落地** |
| SC 门槛与评分 | 5 | **5** | 0 | 一期**只出分不阻塞**（SC-001/002 停用、SC-003 降 info）；二期试点后启用阈值门槛 |
| **合计** | **141** | **93** | **48** | **10 组启用**；人参与项：GL-005、GL-011、SC-003（其余 **90 条可机器自动判定**） |

**一期分层（按逐条 `needs` 统计，权威源 = `src/semantics/checks.default.yaml`；详见路线图 §2）**：
- **Tier-0（`needs: [dsl]`）= 59 条**：CM 9 + N3 14 + GV 12（除 007/008/014）+ XS 7（001/004–009）+ GL 6（001/002/003/004/008/010）+ PH 6（001/002/005–008）+ DQ 3（001/004/011）+ CV 2（004/009）
- **Tier-1（需素材/统计）= 8 条**：CV 4（001/002/007/008）+ GV 2（008/014）+ PH 2（003/004）
- **Tier-2（需 TDS/图谱）= 13 条**：DQ 8（002/003/005–010）+ GL 3（006/007/009）+ XS 1（003）+ GV 1（007）
- **Tier-3（逆向/汇总/需人）= 13 条**：RV 6 + SC 5 + GL 2（005/011，Agent 草案 + 人裁决）

> **判定规则**：一条检查的 Tier = 它需要的**最高权限输入**（同时需 dsl 与 tds 就归 Tier-2）。**v1.1.1 修正**：旧版按码组粗分得 Tier-0 = 43，逐条分析后实为 **59**——GL-001、GV-001/002/003/005 这类「键存不存在就能判」的检查并不需素材，只有要与外部权威源**比对**的（GL-006/009、GV-007）才升 Tier-2。

**里程碑归属（按模块内聚，与 Tier 正交；路线图 §3/§4）**：M2 = **35**（CM 9 · N3 14 · XS 7 · DQ 3 · CV 2）· M3 = **30**（GL 11 · GV 15 · CV 4）· M4 = **8**（PH）· M5 = **5**（SC）· M6 = **6**（RV）· M7 = **9**（DQ 8 · XS-003）；**合计 93**。需 TDS 的规则（GL-006/009、GV-006/007）在 **M3** 就用 stub adapter 实现并测完（D28 降 unknown），M7 只负责接上真数据 → **M7 不是任何规则的前置**。

**阈值（可配）**：`confidence` 采纳阈值 ≥ 0.6；宽表阈值 200 列；大表阈值 1 亿行；junk flag 阈值 5 列——**这四类一期即生效**（属 error/warn 判据的参数）。
**Scorecard 分数阈值一期不启用**（裁决 ②）；建议试点后以真实分布定值，参考起点：总分 ≥ 160/200、单类 ≥ 12/20。
