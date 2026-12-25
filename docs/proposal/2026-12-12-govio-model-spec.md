# govio-model 规格 v1.1（立项基线 · 一期范围按路线图 D23–D34 重定）

> 2026-12-12 起草 / **2026-12-18 修订 v1.1** · 起草：规格起草 · 状态：**定位、范式、技术栈、治理范围、分档、TDS 边界与集成面全部核实完毕，可立项；一期执行范围以 `2026-12-18-govio-model-roadmap.md` 为准**
> 本版变更（v1.1，2026-12-18）：新增裁决 **D23–D34**（详见路线图 §0）——**一期只做 3NF 一档**（Star 与 Data Vault 整组延后，V3 聚合契约与 I1 随之移二期）；一期检查改为 **`checks.yaml` 中 enabled 集合（默认 93 条 · 10 组）**且规则可逐步补充；duckdb / trino 改 **emit-from-model**；画布一期**只读渲染 + 双向定位**；**不做 git fork**（参考 govio-map 技术栈自建骨架 + 定点移植）；TDS 集成走**「标准结构 + SQL 取数配置」中转**；DuckDB 自检**进 CI**；**试点划归二期**；§5.1 码表编号按检查清单回改（15 处）。
> 上版变更（v1.0）：检查清单定稿为 **12 组 · 141 条**（一期 138 条一次做完 → **v1.1 已修订为 `checks.yaml` 的 enabled 集合，默认 93 条 · 10 组，见 D22/D30**）；error/warn 分档按清单现状；**一期不启用 Scorecard 分数阈值，定稿唯一门槛 = error 级 findings = 0**（分数与证据照算，作为试点基线，二期再启用阈值）。
> 上版变更（v0.9）：TDS **不做数据模型管理**（重复建设风险排除，范围不变）；集成面确认为**可直接访问 TDS 的治理信息库**（只读）→ 读侧集成从二期**提前到一期**，且经 govio-cli 数据源通道读取（凭据仍不进 Node 进程）；写侧仍只出文件由人导入。
> 上版变更（v0.8）：新增 **§13 与既有数据治理平台 TDS 的边界与集成**；数据质量职责从「自己执行规则」改为「向 TDS 供规则 + 从 TDS 回结果」；数据标准以 **TDS 为权威源**（govio 图谱为索引）。
> 定位（D12）：**治理与分析之间的「可执行合约」层**——补 govio 生态缺失的中间三层（逻辑模型 / 物理结构 / 聚合代数），并把治理侧的**责任与变更承诺**写进模型。
> 配套文档：**`2026-12-18-govio-model-roadmap.md`（实施路线图 v1.1，一期执行基线：裁决 D23–D34、里程碑 M0–M7、验收判据修订、工程约定）**、`2026-12-13-govio-model-check-catalog.md`（**检查清单 v1.1，141 条，验收基线**）、`2026-12-12-govio-model-value-positioning.md`（定位）、`2026-12-12-govio-model-governance-research.md`（四步法研究：标准、素材、方法、正确性证明）；~~`2026-12-12-govio-model-kickoff-brief.html`（立项汇报页）~~ **仓内不存在，待补或删引用**
> 取证：`probes/dbml/`、`probes/dialects/`（DBML / node-sql-parser / DuckDB v1.5.6 实测）；~~`memory/govio-model.md`~~ **仓内不存在，待补或删引用**

---

## 0. 决策台账（全部已裁决）

| # | 决策 |
|---|---|
| D5 | 新仓 **govio-model**（骨架 fork 自 govio-map），不在 govio-map 上扩展 |
| D1/D1b | **3NF + 维度星型 + Data Vault** 三档规范约束；**分层共存**（贴源 / Vault 集成 / Star 集市）+ 跨层映射与一致性规则。**v1.1 修订（D27/D29）：一期只做 3NF 一档；Star 与 Vault 整档延后二期，但其 metadata 键一期即进 schema 占位** |
| D2/D2b | 复用 govio-cli `query`/`observe` 做逆向与定义参考（**只消费不扩展**）；第一版**逆向优先** |
| D3 | **模型文件（DSL 文本）为真源**，Git 可 diff/PR；图谱为派生索引 |
| D4 | 引擎在 **Node 技术栈**，不扩展 govio-cli |
| D6 | 第一版交付物：**设计说明书（Markdown + 自包含 HTML）** |
| D7 | 第一版不自研多角色评审流 |
| D8 | 第一版**基数留 unknown**；`observe explore` 增强作为 govio 仓后续独立 PR |
| D9 | DSL 路线：**DBML v2 + metadata 语义扩展** |
| D10 | ~~**三档都校验**；lowering 先 **3NF + Star**；Vault 只做**校验 + 脚手架模板**~~ → **v1.1 修订（D27/D29）：一期只校验 3NF，lowering 只做 3NF；Star 与 Vault（含脚手架模板）整档延后二期** |
| D11 | 方言：**postgres + mysql + oracle + duckdb + trino**（mssql 移出第一版） |
| D12 | 主价值定位：**治理合约层**（主产物 = 说明书 + 校验报告；DDL 与聚合声明作支撑）。**v1.1 注（D29）：一期兑现 V1 + V4 + V2（3NF 部分）；V3 聚合契约与 I1（caliber 可加性判据）随 Star 移二期** |
| D13 | 评审承载：**外包给 Git PR**；findings 导出 `path:line:code:message`；ChangeSet 由 DSL diff 生成 |
| **D14** | **建模表达五类承诺**（业务 C1 / 语义 C2 / 结构 C3 / 责任 C4 / 变更 C5），第一版必须同时覆盖 C1–C5 的**声明与校验**（研究与裁决见 `governance-research.md` §0） |
| **D15** | **范围按「必做 / 可延后」分档**：必做 = 治理属性键 + 主题域与 Bus Matrix + 覆盖率 + Scorecard 可自动 7 类 + 证据包骨架；可延后 = ODCS/Ossie 导出、DQ 规则执行与基线、分级分类全量、CDE 血缘联动 |
| **D16** | **四份素材做成标准导入模板，作为第一版输入前提**（业务流程清单、术语表含同义词、指标/KPI 清单、owner-steward 归属表） |
| **D17** | **Scorecard 作可配置门槛**；**修订（2026-12-13）：一期不启用分数阈值，定稿唯一门槛 = error 级 findings = 0**；分数与证据照算并写进说明书，作为试点基线；二期按真实分布定阈值后启用（按范式档位区分） |
| **D22** | **检查清单 v1.0 定稿**：12 组 141 条（CM/N3/ST/DV/XS/GV/GL/CV/DQ/RV/PH/SC）；~~**一期 138 条一次做完不分批**（延后 3 条）~~ → **v1.1 修订（D27/D29/D30）：一期 = `checks.yaml` 中 enabled 集合（默认 93 条 · 10 组 · 只做 3NF）**，延后 48 条（ST 25 + DV 17 + CV-003/005/006 + XS-002/010 + RV-007）；**验收基线随 enabled 集合浮动**，规则可增量补充而不改引擎；error/warn 分档按清单现状 |
| **D18** | **公司已有数据治理平台 TDS**（数据标准管理 + 数据质量规则/任务的编制与执行 + 质量工单闭环；govio 部分元数据源自它）。因此：govio-model **不做质量规则执行与调度、不做质量工单流、不自建标准库**，只做「设计意图 → TDS 规则草案」与「TDS 结果/工单 → 模型回流」；详见 §13 |
| **D19** | **TDS 不做数据模型管理**（只管标准与质量）→ **重复建设风险排除**，govio-model 范围按 v0.8 不变 |
| **D20** | **集成面 = 可直接访问 TDS 提供治理信息的数据库**（只读）→ 读侧集成提前到一期；**访问路径经 govio-cli 数据源通道**（TDS 库注册为只读数据源，用 `observe load`/`query` 读），**凭据仍只在 CLI 侧、不进 Node 进程** |
| **D21** | 写侧：**一期只出文件，由人导入 TDS**（govio-model 不写 TDS 库）；冲突时 **TDS 为执行权威**，模型侧标 `drift` 交人裁决 |
| **D23** | **不做 git fork、不整仓复制代码**：参考 govio-map 技术栈与工程约定**自建骨架**（Vite + React + @xyflow/react + zustand + ws 双端口 + esbuild server + tsx `verify:*` + vitest + pi AgentSession），安全件与会话/bundle/share **按需定点移植**；`package.json` `type: module`（详见路线图 §6.7） |
| **D24** | **检查码编号以 check-catalog 为唯一权威**；spec §5.1 代表码已按其回改（15 处错位，v1.1）；后续重调走「码表单一真源 + `verify:catalog` 守漂移」（路线图 §6.4） |
| **D25** | **duckdb 与 trino 均走 emit-from-model**（从物理 model 直接生成），不改写 postgres 文本；DBML 原生导出只用于 postgres / mysql / oracle |
| **D26** | **画布一期只做只读渲染 + 双向定位**（A5）；画布 → DSL 写回（含 metadata 级 patch）延后二期评估 |
| **D27** | **Data Vault 整档延后二期**：设计规范、脚手架模板、`DV-` 组 17 条、`XS-002`（Hub BK 追源） |
| **D28** | **外部输入类检查统一降级契约**：需素材 / 图谱 / TDS 的检查一律 async + 缓存（标注拉取时间）+ **失败降 `unknown`，不抛、不重试、不阻断**；编辑防抖只跑 `needs: [dsl]`（Tier-0） |
| **D29** | **Star 档整组延后二期 → 一期只做 3NF**：连带 `ST-` 25 条、`CV-003/005/006`、Bus Matrix 一致性维度列、说明书第 7 节聚合契约实质内容、Star lowering、**V3 与 I1**；`grain`/`additivity`/`hierarchy`/`measure`/`scd` 等键一期仍进 schema 占位 |
| **D30** | **规则集配置化，验收基线不锁死条数**：产品级 `checks.default.yaml`（登记全部 141 条 + phase/enabled/severity/params/`needs`/Hoberman 映射）+ 工程级 `checks.yaml`（覆盖与自定义，**覆盖须留痕 + 双口径呈报**）；引擎按配置加载，A4 对 enabled 集合成立 |
| **D31** | **试点划归二期**（P2-0）；一期出口 = `verify:a1 … verify:a10` 全绿，不含真实模型试点 |
| **D32** | **Trino 一期不出 `WITH (...)`**（连接器属性、分区/分桶表达留二期）；目标连接器 M4 前定 |
| **D33** | **TDS 集成走「标准结构 + SQL 取数配置」中转**：`tds-source.yaml` 定义 5 类实体（standard/term/rule/check_result/ticket）标准字段 + 只读 SELECT + 结构自检；**SQL adapter 与 CSV adapter（R18 降级）喂同一标准结构**，下游不认 TDS 表名 |
| **D34** | **DuckDB 内存自检进 CI**（A2 硬判据）；CI 侧用 `@duckdb/node-api` 或 wasm |

---

## 1. 核心命题与定位

### 1.1 数据建模在表达什么（D14）

在数据治理范围内，模型表达的是**五类可审计的承诺**，不是表结构：

| 承诺 | 表达内容 | 权威依据 | 第一版覆盖方式 |
|---|---|---|---|
| **C1 业务承诺** | 企业承认哪些业务对象/关系/规则；数据按什么主题组织 | DAMA 概念模型；**DCMM 主题域模型**（主题域→概念→逻辑→物理四层） | 主题域模型 + 业务过程清单 + **覆盖矩阵（一期口径：业务过程 × 实体/表；一致性维度列随 Star 延后，D29）** |
| **C2 语义承诺** | 每个数据元素的唯一定义、表示与允许值 | **ISO/IEC 11179**（Data Element = DEC + Value Domain + Representation Class）；DAMA 术语表 | `definition` + `term_id`/`synonyms` + `standard`/码值挂接 + **数据元素注册表** |
| **C3 结构承诺** | 键、范式/星型/Vault、粒度、可加性、层级 | Kimball 四步法与 bus matrix；Inmon CIF；Data Vault 2.0；3NF 范式理论 | **一期：3NF 规则集 + 3NF lowering**；星型/Vault 规则集与 `grain`/`additivity`/`hierarchy` 校验**延后二期**（D27/D29，键位一期先占） |
| **C4 责任承诺** | owner/steward/custodian、权威源、CDE、分级分类、保留期、质量规则与 SLA | DAMA 角色体系；DCMM 数据分布；**BCBS 239**（CDE、授权数据源）；**ODCS v3.2**（team/sla/quality） | 治理属性键 + GV-/DQ- 校验 + **治理证据包** |
| **C5 变更承诺** | 版本、变更集、影响分析、发布与退役 | DAMA「Manage the Data Models」；DCMM 3 级证据（评审 + 版本管理 + 变更记录） | `lifecycle_state` + ChangeSet（DSL diff）+ PR 评审记录 |

**一句话**：**建模 = 把企业的「数据共识」变成可校验、可追溯、可执行的合约。**

### 1.2 价值主张与护城河

| 价值 | 兑现物 |
|---|---|
| **V1 可校验的共识**（治理，主价值） | 说明书 + findings 三态 + 人工确认清单 + 证据包 |
| **V2 可生成的结构**（物理，支撑） | 逆向流水线 + 五方言 DDL |
| **V3 可复算的聚合契约**（分析，支撑） | `grain`/`additivity`/`hierarchy` 一等键 + 说明书「聚合契约」节 · **⏸ 随 Star 延后二期（D29）；一期只保留键位与说明书占位节** |
| **V4 可追责的治理属性**（新增，C4/C5） | owner/steward/custodian、权威源、CDE、分级、保留期、生命周期状态 + 覆盖率与归属完整率 |

**护城河 = 五个接口**：**I1（⏸ 二期，D29）**模型的可加性/层级声明 → caliber 获得新判据（今天判不出「半可加度量跨维求和」；依赖 Star 档先落地）；I2 `standard`/`metric_code`/`term_id` 必须命中权威源（**标准以 TDS 为源，图谱为索引**）→ 贯标率与术语挂接率可算，定稿后 publish（publish 二期）；I3 逆向把既成事实变成可讨论的文本；**I4 模型的质量规则声明 → 导出为 TDS 规则草案，TDS 检核结果与工单回流到模型元素（D18，§13；读侧一期、写侧二期）**；**I5 集市层 → ODCS/Ossie 导出，供 AI 与 BI 消费（延后）**。

> **一期价值口径（D29）**：兑现 **V1（可校验的共识，主价值）+ V4（可追责的治理属性）+ V2（可生成的结构，3NF 部分）**；V3 与 I1 移二期。

**边界**：不重做指标定义与口径比对（govio 职责，只挂接与供给）；不做算子实现（预聚合选择、物化视图、cube 选择、聚合下推、查询重写、字典/bitmap 压缩属引擎与 BI）；不做 MDM 运行时（黄金记录、匹配清洗、survivorship 执行）；不做 DQ 执行引擎；不做 BPM 流程建模；不自造契约与语义标准；不做数学/算法模型。

### 1.3 角色与 RACI（C4 的组织前提）

| 层 | 角色 | 建模中的职责 | 模型上的字段 |
|---|---|---|---|
| 决策 | CDO / 数据治理委员会 | 批准建模计划与标准、裁决跨域冲突、验收证据 | —（PR approver） |
| 认责 | **Data Owner**（业务，Accountable，唯一） | 定义/质量/分级/保留期负责，批准概念模型与定稿 | `owner` |
| 定义 | **Business Data Steward**（Responsible，可多个） | 维护定义、术语、码值、贯标、日常质量处置 | `steward` |
| 技术保管 | **Data Custodian**（IT） | 存储、装载、运维、性能 | `custodian` |
| 设计 | Data Architect / Data Modeler / Business Analyst | 分层与主题域、CDM/LDM/PDM 与 bus matrix、需求与走查、追溯矩阵 | `architect`（工程级） |
| 质量与元数据 | Data Quality Analyst / Metadata Manager | 规则与基线、注册与血缘与影响分析 | `dq_rules` 引用 |
| 合规 | 安全隐私官 / 内审合规 / 报送负责人 | 分级分类、脱敏、保留期、CDE 与报送追溯 | `sensitivity`/`retention`/`cde` |
| 消费 | BI/分析工程师、数据科学家、指标管理员 | 提出查询与口径需求、验证可算性、消费语义模型 | `metric_code` 反向引用 |

> **硬约束**：`owner` / `steward` / `custodian` 是**三个独立字段**，不得合并为「数据负责人」——混同是中国企业治理落不了地的常见根因。
> **评审机制（D13 + D17）**：模型工程目录即 Git 仓，PR 用 **CODEOWNERS** 把 `domains/<x>/**` 指给对应 steward/owner；未获批准不得 `lifecycle_state: 定稿`。

---

## 2. 第一版范围（D15 分档）

### 2.1 必做（第一版）

1. **素材导入（D16，输入前提）**：四份标准模板（CSV/YAML）——业务流程清单、术语表（含同义词）、指标/KPI 清单、owner-steward 归属表；导入后成为覆盖率与挂接率的分母（字段契约见 §6.2）
2. **DSL 编辑与 Agent 生成**：DBML v2 + 语义/治理 metadata；多文件按主题域 `use * from './x.dbml'`（**v1.1 修正 F6：`use` 不传递** —— 每个文件只能看见自己直接 import 的表，跳域 ref 时引用方必须自己 import 被引用方的文件，否则报 “Table 'x' does not exist”；同一文件被多处 import **不会重复建表**）；~~prettier 规范化保证字节稳定~~ → **v1.1 修正 F8：源文本规范化待定**——prettier 无 DBML 解析器，而 `export(db,'dbml')` 实测会**丢掉全部 `//` 注释**、给所有标识符加引号、并把治理 metadata 挑到尾部 `Metadata Table` 块 —— **不得用作规范化器**（会毁掉真源可读性与 git diff，违 D3）。A1 的「字节一致」指的是**导出物**（说明书/DDL），已由 `verify:determinism` 保证；源文本 canonical 化归为待确认项 O13
3. **逆向**：govio-cli `observe info/load/explore` + `query` → 拼 DDL → `importer.import()` → 类型归一 → 证据回填 → Agent 提议 → 人定稿（基数默认 unknown）
3b. **TDS 只读集成（D20，一期）**：把 TDS 治理库注册为只读数据源，经 govio-cli 拉取**标准清单 / 已建质量规则 / 检核结果 / 质量工单** → ① 自动预填素材模板 T2（术语与标准，业务侧几乎不用手填）② 算**规则覆盖缺口**（尤其 CDE/主外键/敏感列）③ 算模型与 TDS 的 **drift**（DQ-005）④ 说明书第 10 节带上当前合格率与未关闭工单数。**只读、不写**（写侧走文件导出）
4. **主题域模型 + 覆盖矩阵**：**业务过程 × 实体/表**矩阵（C1）；~~含一致性维度检测与重复建设提示~~ **随 Star 延后二期（D29）**
5. **三档规则集校验 + 治理/术语/覆盖/质量声明校验**：N3-/ST-/DV-/XS-/CM-/RV- **+ GV-/GL-/CV-/DQ-**，三态输出，findings 带 code/severity/path + DSL 行列
6. **Scorecard 与门槛（D17 修订）**：Hoberman 十类中**可自动的 7 类**自动打分；Abstraction/Readability/Definitions 三类由 Agent 出**草案评分 + 证据**、人裁决；**一期分数只作参考不阻塞**（SC-001/002 停用、SC-003 降为 info 并进人工确认清单），定稿唯一门槛是 **error 级 findings = 0**
7. **范式 lowering**：**只做 3NF**（语义构件 → 物理表/列/约束）；~~Star~~ 与 ~~Vault 脚手架模板（Hub/Link/Sat 默认系统列、命名前缀）~~ **整档延后二期（D27/D29）**
8. **画布**：概念/逻辑/物理三视图（主题域视图 2026-12-25 去除），分层 + 分组折叠布局，**DSL → 画布只读渲染 + 双向定位**（`metadata.token`：点节点跳 DSL 行、诊断钉到节点）；~~编辑写回 DSL~~ **延后（D26）**
9. **方言产出**：postgres / mysql / oracle（DBML 原生）+ **duckdb / trino（均 emit-from-model，共用降级 emitter 骨架，D25）**；trino 一期不出 `WITH`（D32）
10. **设计说明书**（12 节，见 §8）+ **治理证据包骨架**（Scorecard 打分表、评审纪要位、变更记录、DCMM「制度+执行+结果」目录结构）
11. **PR 即评审载体**：findings 导出 `path:line:code:message` 行内评论格式；ChangeSet 由 DSL diff 生成（数据结构 + diff 展示，不做多人流程）
12. **会话持久化 / bundle 导入导出 / 只读分享**（fork 复用）

### 2.2 可延后（第二版起）

- **Star 档整组（D29，v1.1 新增）**：`ST-` 25 条校验、`CV-003/005/006`、覆盖矩阵的一致性维度列与重复建设提示、**聚合契约**（说明书第 7 节实质内容）、Star lowering、**V3 与 I1**
- **Data Vault 档整组（D27，v1.1 新增）**：`DV-` 17 条校验、`XS-002`、Vault 脚手架模板与设计规范
- **画布 → DSL 写回（D26，v1.1 新增）**：一期只读渲染 + 双向定位
- **试点（D31，v1.1 新增）**：真实模型全链路试点划归二期入口（P2-0），一期出口不含试点
- **ODCS v3.2 契约导出** 与 **Apache Ossie（OSI）语义模型导出**（I5）
- ~~**DQ 规则执行与基线**~~ → **不做（D18）**：规则的编制、任务执行、问题工单闭环均在 **TDS**；govio-model 只做**规则草案导出**与**结果/工单回流**（I4，见 §13）
- **分级分类全量落地**（第一版只承载 `sensitivity`/`retention` 声明与缺失校验）
- **CDE 血缘联动**、`model publish` 写回图谱、模型 vs 实库自动漂移检测（先借 `observe compare` 人工比）
- 迁移/回滚脚本、DDL 落库执行、多角色评审流程与意见闭环
- Snowflake / BigQuery / mssql 方言导出
- 3NF 自动综合（Bernstein）；函数依赖靠声明，未声明则降级 unknown

---

## 3. 架构：素材 → DSL → lowering → 产出

```
素材导入（4 模板）+ 逆向（observe/query）+ 对话/画布编辑
      ▼
① DSL 文本（DBML v2 + 语义/治理 metadata）      ← 真源，Git 可 diff，prettier 规范化
      │ **实测契约：必须走 `setDbmlSource(path, text)` + `parseDbmlProject(path)`；`parse(string)` 的 `token.filepath` 一律为 `/main.dbml`，拿不到真实路径 → findings 的 `path:line:code:message`（A7）与画布双向定位（A5）会全部指向假路径**
      │ @dbml/core Parser('dbmlv2')；诊断在 e.diags（**实测 13.1.1：`{message, code, filepath, location:{start:{line,column}, end:{line,column}}}`，行列嵌在 location 下而非平铺；`e.message` 为 undefined，不得依赖**）
      ▼
② model JSON（派生）+ **位置索引旁路**          ← 画布、校验、文档都从它来，可重建
      │ **实测契约 F7：JSON 导出里 `table.token` / `field.token` 全是 null**，只有 metadata 条目自带 token；
      │ 而 database 对象上 `schema/table/field/ref` 的 token 齐全（含 line/column/filepath）。
      │ → **缺失型检查**（GL-002 缺定义、GV-001 缺 owner、DQ-001 无质量规则）没有 metadata 条目可借 token，
      │   必须从 database 对象建 **PositionIndex** 旁路，否则 A5/A7 的定位全部失效（已实现：`src/dsl/positions.ts`）
      │ 另：`export(db,'json')` **必须带 `{isNormalized:false}`**，否则循环引用报错
      │ 规则引擎（纯函数，**按 `checks.yaml` 加载 enabled 规则集（D30）**，一期只 3NF 档，三态 findings）
      │ 覆盖率引擎（model × 素材：业务过程/需求/KPI/术语/归属）
      │ Scorecard（自动 7 类 + Agent 草案 3 类）→ 门槛判定（D17：一期只出分不阻塞）
      │ 范式 lowering：**一期只 3NF** 语义构件 → 物理构件（Star/Vault 延后）
      ▼
③ 物理 model → DDL（postgres/mysql/oracle 走 DBML 原生 · **duckdb / trino 均 emit-from-model（D25）**）
      ▼
设计说明书（12 节）· **覆盖矩阵（业务过程 × 实体/表）** · 追溯矩阵 · 数据元素注册表 · DQ 规则清单 · 治理证据包
      └─（延后）Star 聚合契约 · Vault · ODCS / Ossie 导出 · publish 图谱 · 漂移检测 · 画布写回
```

---

## 4. DSL 契约（metadata 键清单）

DBML 自定义属性实测可用（开源 parser，落到 `table.metadata` / `field.metadata`，带类型与 **token 行列位置**）。三组键：

### 4.1 结构与范式语义（C1/C3）

| 键 | 位置 | 取值 | 用途 |
|---|---|---|---|
| `paradigm` | **`model.yaml`（工程级）**；表级可覆盖 | `3nf` / `star` / `datavault` | 规则集与阈值选择。**v1.1 修正（F5）**：原写「文件/Project」——实测 DBML 的 `Project` 块**拒绝自定义属性**（code 3006 “A Project shouldn't have a setting list”），也**没有文件级属性语法** → 项目级键一律落 `model.yaml` |
| `layer` | 表 | `source` / `vault` / `mart` | 分层与布局 |
| `domain` | 表 | 主题域名 | 主题域模型、分组、CODEOWNERS 路径 |
| `kind` | 表 | `entity`/`fact`/`dimension`/`hub`/`link`/`satellite`/`pit`/`bridge`/`code` | 范式构件 |
| `business_process` | fact/entity 表 | 业务流程清单 ID | **覆盖矩阵与覆盖率（C1）** |
| `grain` | fact 表 | 文本（一行 = 什么） | Star 必检（缺失 = error） |
| `fact_type` | fact 表 | `transaction`/`periodic_snapshot`/`accumulating_snapshot` | Star 规则 |
| `hierarchy` | 维表 | 层级列表（细 → 粗） | **一等键**：可上钻路径；缺失则上钻合法性 unknown |
| `measure`/`additivity`/`not_additive_over` | 列 | bool / `additive`\|`semi_additive`\|`non_additive` / 维度列表 | **一等键**（I1 交给 caliber） |
| `degenerate`/`junk`/`role` | 列 | bool / bool / 角色名 | 退化维、junk 维、角色扮演维 |
| `scd` | 维表/列 | `0`/`1`/`2`/`3` | SCD2 必带 valid_from/valid_to/is_current |
| `bk` / `sys` / `hub` | 列/表 | bool / bool / Hub 名 | Vault 业务键、系统列、Sat 归属与 Link 连接校验 |
| `dependencies` | 表 | FD 列表（determinant → dependent） | 3NF 判定；未声明 → unknown |
| `cardinality` / `optional` | ref | `1:1`\|`1:N`\|`M:N`\|`unknown` / bool | **逆向默认 unknown**，人工确认后升级 |
| `evidence` / `confidence` | ref、提议构件 | `graph:RELATES_TO`/`explore:overlap=0.83`/`name:similarity=0.91`/`human` + 0–1 | 证据纪律，无证据 → unknown |
| `source` | 表 | `datasource.schema.table` | 逆向溯源、跨层映射、权威源核对 |
| `partition_by` / `timezone` / `charset` / `collation` | 表·列 | 分区或分布键说明 / 时区语义（或 UTC 约定）/ 字符集 / 排序规则 | **PH-004 / PH-008 / PH-007 的判据来源（M4 起）**；`charset`·`collation` 是 M4 新增登记 |

### 4.2 语义与标准（C2）

| 键 | 位置 | 用途 |
|---|---|---|
| `definition` | 表/列 | **唯一定义**（ISO 11179-4 风格：对象类 + 特性 + 表示）；缺失 = GV/GL 级 finding |
| `term_id` | 表/列 | 业务术语表 ID（**必须命中术语表**，否则 GL- 级 finding） |
| `synonyms` | 表/列 | 同义词/别名列表（治「订单量 vs 订单数」类命中失败） |
| `standard` | 列 | govio 数据标准 ID（贯标；必须图谱命中） |
| `metric_code` | 列 | govio 指标 code（口径落模；必须图谱命中） |
| `code_set` | 列 | 码值域 ID（枚举来源唯一性） |

### 4.3 责任、合规与生命周期（C4/C5）

| 键 | 位置 | 用途 |
|---|---|---|
| `owner` / `steward` / `custodian` | 表（可继承自 domain） | **三个独立字段**；归属完整率 = Phase 1 北极星之一 |
| `system_of_record` | 表 | 权威数据源（DCMM 数据分布；BCBS 239 授权数据源策略） |
| `cde` | 列 | 关键数据元素 → 更严阈值与优先校验 |
| `sensitivity` | 列 | 分级分类（GB/T 43697-2024 风格：级别 + 是否个人信息） |
| `retention` | 表 | 保留期与销毁策略 |
| `dq_rules` | 列/表 | **质量规则意图声明**（uniqueness/nullness/domain/FK 完整率/时效）+ `tds_rule_id` 映射；第一版只声明与校验映射，**不执行**（执行在 TDS，D18） |
| `update_frequency` / `freshness_sla` | 表 | 更新频率与时效 SLA（ODCS `slaProperties` 对齐） |
| `requirement_refs` | 表/列 | 需求 ID（追溯矩阵；无孤儿） |
| `lifecycle_state` | **`model.yaml`（工程级）** / 表 | `draft` / `in_review` / `approved` / `published` / `retired`；**定稿需 Scorecard 门槛通过 + PR 批准**（工程级位置同 F5：Project 块不收自定义属性） |

约定：**语义只依赖 `metadata` 键值**，不依赖 DBML 可视化特性；键清单进 JSON Schema，未知键 = warning（不静默丢弃）。

**值类型硬约束（M0 实测 13.1.1，契约测试 A6-7 已钉）**：自定义属性只接受 **string / number / bool** 三种值；**数组字面量（`["a","b"]`）与裸标识符（`owner: zhang`）均报 `code 3076`**。因此上表所有「列表」类键（`synonyms` / `hierarchy` / `dependencies` / `not_additive_over` / `dq_rules` / `requirement_refs`）**必须字符串编码**，由 `dsl/` 解析层负责 decode：

| 键 | 编码约定 | 例 |
|---|---|---|
| `synonyms` / `not_additive_over` / `allowed_values` | 逗号分隔 | `"客户号,客户编号"` |
| `hierarchy` | `>` 分隔（细 → 粗） | `"city>region>country"` |
| `dependencies` | **逗号分「多条 FD」，条内 `>` 分「左决定右」，左/右多个项用 `+`** | 单条：`"product_id>product_name+unit_price"`<br>多条：`"a>b,c+d>e"` |
| `dq_rules` / `requirement_refs` | **JSON 字符串**（结构复杂，逗号不够用） | `"[{\"type\":\"unique\"}]"` |

> ⚠ `dependencies` 的三个分隔符**不得混用**：逗号一旦用于「多个右部」，就无法再表达「多条 FD」。
> 旧稿（v1.1 前）的例子 `"product_id>product_name,unit_price"` 是错的，会被解成两条 FD、第二条缺左部。

> 分隔符进 JSON Schema 与规范包，decode 失败 = warning（不静默丢弃）；**禁止在 DSL 里用数组字面量**（会直接 parse 失败）。另实测：键名允许非 ASCII（中文键可用），但 CM- 规范包应禁止。

---

## 5. 校验规则集、Scorecard 与门槛

判定纪律沿用 govio caliber：**consistent / conflict / unknown 三态，宁可 unknown 不误报，禁止同义词典式启发式**；findings 按 severity → code → path 排序；**确定性**：同一 DSL 输入 → 同一字节输出（无时钟、无随机、无 map 迭代序）。

### 5.1 lint 码表

> **v1.1 全表重写（D24）**：编号与标题**以 `2026-12-13-govio-model-check-catalog.md` 为唯一权威**（旧版有 15 处错位，且漏了 PH 组）；本表只列**代表码**，全量 141 条见清单。一期集合 = `checks.yaml` 中 `enabled: true`（默认 **93 条 · 10 组**）。
>
> **四个码号命名空间（互不重叠，`verify:catalog` 守）**：
> | 前缀 | 含义 | 权威源 |
> |---|---|---|
> | `CM-/N3-/ST-/DV-/XS-/GV-/GL-/CV-/DQ-/RV-/PH-/SC-` | **规则 finding**（下表与清单的 141 条） | 检查清单 |
> | `DSL-<num>` | **语法诊断**——@dbml/core 的数字 code 加前缀（实测：1005 缺逗号、3022 非法列类型、3076 属性值类型非法、3006 Project 不得带属性、4001 依赖文件不存在、5001 ref 重复） | @dbml/core |
> | `META-<num>` | **metadata schema 校验**（§4「键清单进 JSON Schema，未知键 = warning」），与 141 条规则是两层事 | `src/dsl/metadata.ts` 的 `META_CODES` |
> | `CFG-<num>` | **配置加载错误**（码表/工程覆盖的形状、未知码号、放宽未留痕） | `src/semantics/checks.ts` |
>
> 后三个命名空间**不属于检查清单**，不得占用码组名（否则 A4 的「每组 ≥2 违例」与夹具目录约定会被污染）。

| 码组 | 档 | 一期 | 代表码（编号以清单为准） | 严重度 |
|---|---|---|---|---|
| **CM-** | 通用 | ✅ 9 条 | 001 名称非普通标识符；002 名称超长；003 命名不符规范包；004 拼音缩写或无意义名；005 同名不同义；007 类型不在企业允许清单；008 精度/标度不合理 | warn/error |
| **N3-** | 3NF | ✅ **14 条（一期核心）** | 001 实体无声明键；002 部分依赖；003 传递依赖；**014 函数依赖未声明（→ 002/003 降 unknown）**；004 重复组/多值列；**005 FK 悬空**；006 FK 类型不一致；**007 循环依赖**；011 M:N 未落关联表；013 声明的键与 FD 冲突 | error/warn |
| **ST-** | Star | ⏸ **整组延后（D29）** | 001 fact 无 grain；004 fact 直连 fact；005 非退化维度无 dim；006 一致性维度重复定义；**007 度量未声明可加性**；**008 半可加未说明范围**；**016 SCD2 缺三列**；**019 维表无层级或层级断裂** | error/warn |
| **DV-** | Vault | ⏸ **整组延后（D27）** | 001 Hub 无业务键；003 Link 未连 ≥2 Hub；005 Hub/Link 无 Satellite；007 Sat 之间互引；009 命名不符前缀；010 Hub 存描述性属性；**014 违反追加式演进** | error |
| **XS-** | 跨档 | ✅ 8 条（XS-002 延后） | 001 共享实体/一致性维度追不到源（**一期口径：实体 → 源表**）；003 权威源未命中；004 层间缺映射；005 层间类型不一致；007 下游出现无来源列；008 domain 归属冲突（**一期口径：共享实体**）；009 码值集冲突 | error/warn |
| **GV-** | 治理（C4） | ✅ 15 条 | 001 缺 owner；002 缺 steward；003 缺 custodian；**004 三角色混填**；**005 缺权威源**；**007 CDE 未标识**；**008 敏感列未分级**；009 个人信息缺脱敏或保留期；**010 缺保留期**；012 未过门槛却标定稿；013 已发布模型无变更单；015 domain 无归属 | error/warn |
| **GL-** | 术语（C2） | ✅ 11 条 | 001 未挂术语；002 缺定义；003 定义是占位；**004 同名异义**；**005 异名同义**（定义高度重合但术语不同，**只提示不自动合并**）；006 定义与 TDS 不一致；008 码值列无允许值；009 码值与标准不一致；011 定义含歧义词 | warn/error/info |
| **CV-** | 覆盖（C1） | ✅ 6 条（003/005/006 延后） | 001 业务过程未建模（**矩阵空行；一期口径：无对应实体/表**）；002 需求未落地；004 孤儿元素；007 素材缺失（→ **unknown**）；**008 指标维度/实体不存在**；009 空主题域 | error/warn/info |
| **DQ-** | 质量（C4） | ✅ 11 条 | 001 列无质量规则；002 规则无法映射 TDS；003 CDE 无规则或 **TDS 未建**（覆盖缺口）；004 无时效声明；005 与 TDS 已建规则不一致（**drift，以 TDS 为执行权威**）；006 PK 无唯一性规则；009 FK 无完整性规则；011 规则阈值不可测 | warn/error |
| **RV-** | 逆向 | ✅ 6 条（007 延后） | 001 基数未确认（待人工确认）；002 证据只有名称相似；003 低置信被采纳；004 类型被归一改写；005 源表未登记；006 提议区未处理 | info/warn |
| **PH-** | 物理方言 | ✅ 8 条（**旧版漏列，v1.1 补**） | 001 目标方言不支持的构造（→ 降为「逻辑约束」）；002 DuckDB 无 identity；003 缺索引；004 大表无分区/分布声明；005 超宽表；006 大字段进键或索引；008 时间列无时区语义 | info/warn |
| **SC-** | Scorecard | ✅ 5 条 | 001 总分低于阈值（**一期停用**）；002 单类低于阈值（**一期停用**）；003 人判三类（Abstraction/Readability/Definitions）未裁决（**一期 info**）；004 门槛被放宽（留痕）；005 分数比上版下降 | error（**二期启用**） |
| **合计** | | **93 条 · 10 组** | 全量 **141 条**（延后 48：ST 25 + DV 17 + CV 3 + XS 2 + RV 1）；一期集合由 `checks.yaml` 的 `enabled` 决定（D30） | |

### 5.2 Scorecard 与门槛（D17 修订）

| Hoberman 类别 | 判定方式 | 说明 |
|---|---|---|
| Correctness / Completeness / Scheme / Structure / Standards / Consistency / Data | **自动**（7 类） | 由 lint 码组与覆盖率引擎直接算分 |
| Abstraction / Readability / Definitions | **Agent 草案评分 + 证据，人裁决**（3 类） | 未裁决 → SC-003；**一期为 info（进人工确认清单），二期升 error** |

- **一期门槛语义（唯一）**：error 级 findings > 0 → `lifecycle_state` 不得进入 `approved`；工具在 PR 评论与说明书里给出阻塞清单。**Scorecard 分数不阻塞**（没有基线数据时定阈值是拍脑袋）
- 阈值配置：`scorecard.yaml`（总分阈值 + 单类阈值，**按 paradigm 档位区分**）——**一期默认不启用**，仅持久化分数供试点分析
- **二期启用阈值**：试点跑过一批真实模型后，按分数分布定阈值，SC-001/002/003 升为 error
- 门槛可配：允许「仅参考」模式（探索期），但**模式与阈值变更必须写进证据包**（谁、何时、为何），避免事后改判无痕迹（SC-004）
- **规则级覆盖（v1.1，D30）**：工程级 `checks.yaml` 可覆盖单条规则的 `severity` / `enabled` / 参数阈值；**把 error 降为 warn 或关闭规则必须写 `reason` + `approved_by`**，引擎出 SC-004 类 info 留痕；说明书第 11 节**同时呈报「默认 severity」与「覆盖后 severity」两个口径**，门槛按覆盖后算（R13）

---

## 6. 逆向与素材导入

### 6.1 逆向流水线（第一版）

```
observe info（选数据源与表）
  → 由 govio-cli 元数据 JSON 拼 CREATE TABLE 文本
  → importer.import(sql, 'postgres'|'mysql'|'oracle'|'snowflake') 得 DBML
      实测保留：PK/identity、UNIQUE/NOT NULL、DEFAULT、索引、schema 限定、COMMENT→Note（表级+列级）
      实测缺陷：类型再导出被加引号 "VARCHAR(200)" → 必须过类型归一 pass
      实测事实：FK 逆向得到 `<?`（SQL 不表达基数）→ cardinality 一律 unknown
  → observe explore 证据回填（confidence=值重叠率、列名相似度）
  → query 注入定义参考（Standard/Metric/Dimension 命中 → metadata.standard / metric_code）
  → 素材比对（术语表命中 → term_id/synonyms；归属表命中 → owner/steward/custodian）
  → Agent 提议语义层（实体、主题域、layer/kind、候选关系）；无 evidence 的构件进「提议区」，采纳需人确认
  → 规则引擎校验（三态）→ 人在画布/DSL 上定稿（受 Scorecard 门槛约束）
```

**DuckDB 逆向注意（本机 v1.5.6 实测）**：不要用 `duckdb_tables().sql` 取 DDL——它**丢失 VARCHAR 长度**（`VARCHAR(32)` → `VARCHAR`）。走 `information_schema`/`DESCRIBE`（govio-cli `duckdb_loader` 已是这条路）。

### 6.2 四份素材模板（D16，第一版输入前提）

| 模板 | 必填字段 | 可选字段 | 供给的判据 |
|---|---|---|---|
| **T1 业务流程清单** `processes.csv` | `process_id`, `name`, `domain` | `description`, `owner`, `source_system`, `kpi_refs` | 覆盖矩阵行、CV-001 业务过程覆盖率 |
| **T2 术语表** `terms.csv` | `term_id`, `name`, `definition` | `synonyms`(多值), `steward`, `status`, `source_standard` | GL-001/002/003/004、术语挂接率、`synonyms` 注入（治命中失败） |
| **T3 指标/KPI 清单** `metrics.csv` | `metric_code`, `name`, `process_id` | `formula`, `dimensions`(多值), `grain`, `additivity`, `owner` | CV-003 指标可算率、ST-020/021 交叉校验、与 govio 图谱 Metric 对齐 |
| **T4 归属表** `stewards.csv` | `domain`, `owner`, `steward` | `custodian`, `approver`, `system_of_record`, `escalation` | GV-001/002/003/004、owner 归属完整率、CODEOWNERS 生成 |

约束：模板缺失 → 覆盖率与挂接率类判据降级为 **unknown**（不猜、不报错阻塞），并在说明书「人工确认清单」里列出缺哪份素材、影响哪些判据；模板格式进 JSON Schema，导入即校验（列名、必填、多值分隔符、ID 唯一性）。

---

## 7. 方言矩阵与生成策略（实测）

| 方言 | 路径 | 约束支持 | 依据 | 工作量 |
|---|---|---|---|---|
| postgres | DBML `ModelExporter` 原生 | PK/FK/UNIQUE/CHECK/ENUM(`CREATE TYPE`)/identity/COMMENT | 实测导出成功；**列及列级 COMMENT 均导出**（`COMMENT ON COLUMN`，G4 实测更正） | 0 |
| mysql | DBML 原生 | 同上（ENUM 内联、`AUTO_INCREMENT`、保留 `COMMENT`） | 实测导出成功；**列及列级 COMMENT 均导出**（内联 `COMMENT '…'`） | 0 |
| oracle | DBML 原生 | ENUM 降级 `CHECK IN`、`GENERATED AS IDENTITY`、`COMMENT ON COLUMN` | 实测导出成功；**列及列级 COMMENT 均导出** | 0 |
| **duckdb** | **物理 model → 自研 emitter（emit-from-model，D25）**，与 trino 共用降级骨架 | ✅ PK（单列/复合）、FK、UNIQUE、CHECK、NOT NULL、DEFAULT、`CREATE TYPE … AS ENUM`、`CREATE SEQUENCE`+`DEFAULT nextval()`、`CREATE INDEX`、`COMMENT ON`、VARCHAR(n)/DECIMAL/TIMESTAMP/BOOLEAN/UUID<br>❌ `SERIAL`、`AUTO_INCREMENT`、`GENERATED … AS IDENTITY` | 本机 DuckDB **v1.5.6** 逐条执行验证 | 中 |
| **trino** | **物理 model → 自研降级 emitter（emit-from-model，D25）** | ✅ 列 `NOT NULL`/`DEFAULT`（484 起，依连接器）/`COMMENT`、表 `COMMENT`/`WITH (…)`<br>❌ **无 PK/FK/UNIQUE/CHECK/INDEX/ENUM/SEQUENCE** | Trino 484 语法；`node-sql-parser` 的 trino 生成器**不可用**（实测原样输出 PK/REFERENCES/ENUM/INDEX/nextval，且解析不了带 `WITH` 的真实 DDL） | 中 |

**v1.1 生成策略修订（D25）**：duckdb 与 trino **都从物理 model 直接 emit**，不再对 postgres 文本做改写——文本改写无法可靠保证 A2 的非法构造黑名单（漏一个 `SERIAL`/`nextval` 就是非法 DDL），且两方言可共用一个降级 emitter 骨架（约束保留 / 降级 / 丢弃三分类）。DBML 原生导出只用于 postgres / mysql / oracle。

**Trino 原则**：模型里的 PK/FK/唯一性/枚举**不丢**，改为**「逻辑约束」**——DDL 不落地，但在说明书「Trino 逻辑约束（不强制）」章节完整列出。**一期不出 `WITH (...)` 连接器属性（D32 已确认；目标连接器 iceberg/hive/memory 在 M4 前定）**。
**DuckDB 自检**：生成的 DuckDB DDL 在**内存 DuckDB** 执行一遍做自检（不连业务库、不碰凭据，不破坏安全边界）→ 验收判据 A2；**自检进 CI（D34 已结案：CI 用 `@duckdb/node-api` 或 wasm）**。

**COMMENT 映射事实与缺口（M0 实测 + M4 实测更正，契约测试 A6-2 与 tests/ddl 已钉）**：DBML 导出时**只有原生 `note` 会进 DDL 的 `COMMENT`**；**postgres / mysql / oracle 三个原生方言都会导出列级 COMMENT**（mysql 内联 `COMMENT '…'`、oracle `COMMENT ON COLUMN`、**postgres 同样有 `COMMENT ON COLUMN`**——v1.1 前原文曾写「postgres 无列级 COMMENT」，G4 实测证明有误，已更正）；**自定义 metadata（如 `definition`）不会自动出现在 DDL 里**。→ `ddl/` 必须在 emit 前显式把 `definition`（以及企业选定的其他键）映射为 `note`，使 **mysql / postgres / oracle 三方言的列级 COMMENT 都带上治理定义**，否则说明书里有定义、落库后全无注释，治理信息在物理层丢失；导出后必须复位 `note` 避免污染后续导出（G5）。

---

## 8. 交付物与验收

### 8.1 设计说明书（12 节，Markdown 为主 + 自包含 HTML 同款）

1. 模型概览：名称、版本、范式档位、主题域清单、`lifecycle_state`、生成输入指纹（DSL 哈希 + 素材版本）
2. **主题域模型与覆盖矩阵**（**业务过程 × 实体/表**；标出未建模行）——~~一致性维度列与重复维度提示~~ **随 Star 延后二期（D29）**
3. 实体/表清单：`definition`、`term_id`、贯标情况（`standard` 命中）、来源（`source`）、权威源（`system_of_record`）
4. **责任与合规**：owner/steward/custodian 归属表、CDE 清单、分级分类与保留期
5. 关系与基数：含 `evidence`/`confidence`，**unknown 显式标注**
6. 范式合规报告：findings 按 severity/code/path 排序，每条带 DSL 行列链接
7. **聚合契约**（V3）· **一期为占位节（D29）**：节标题 + 已声明的 `measure`/`additivity`/`hierarchy` 键清单 + 「Star 档延后，本节二期填充」说明 + 指向人工确认清单（**占位节算满足 A1 的 12 节**）。二期内容：每个度量的可加性与不可累加维度、每个维表的可上钻层级路径、退化/junk/bridge（含 weighting_factor）/角色扮演维处理
8. **数据元素注册表**（ISO 11179 风格）：元素名、定义、值域/码值、表示类、命名规则、挂接标准
9. **需求追溯矩阵与覆盖率**：业务过程覆盖率、需求覆盖率、KPI 可算率、孤儿元素清单
10. **质量规则与 TDS 映射**：每列规则意图（类型/阈值）、对应的 TDS 规则 ID、**覆盖缺口清单**（尤其 CDE 与主外键）、模型与 TDS 的 drift 项、**TDS 当前检核合格率与未关闭工单数**（一期即可出，因已可只读直连 TDS 库）
11. **Scorecard 与门槛结论**：十类得分（自动 7 类 + 人判 3 类草案）与证据、**阻塞清单（error 级 findings）**、是否放行；一期分数为参考值（标注「未启用阈值」），人判三类未裁决项列入第 12 节人工确认清单
12. 附录：DSL 全文（字节稳定）+ 五方言 DDL + Trino 逻辑约束清单 + 人工确认清单（全部 unknown 汇总）

### 8.2 治理证据包骨架（C5 + DCMM「制度+执行+结果」）

`evidence/` 目录：`00-制度`（建模计划、规范包、命名与分层约定）· `10-执行`（PR 记录与 CODEOWNERS、评审纪要、Scorecard 打分表、ChangeSet 列表）· `20-结果`（说明书快照、覆盖率与归属完整率、findings 闭环记录）——可直接作为 DCMM/内部评估的证据材料。

### 8.3 验收判据（可测）

- **A1** 说明书含 12 节（**第 7 节一期为占位节，算满足**，D29）；同一 DSL + 同一素材两次导出**字节一致**
- **A2** postgres/mysql/oracle 由 DBML 直接产出；**duckdb / trino 由 emit-from-model 产出（D25）**；**duckdb DDL 在内存 DuckDB 执行零报错（自检进 CI，D34）**；trino DDL 不含 PK/FK/ENUM/INDEX/nextval 等非法构造（golden file + 黑名单断言）且**不含 `WITH (...)`（D32）**
- **A3** 逆向链路：`observe info` → 元数据 → import → 归一 → 画布出节点；FK 基数显示 unknown；`evidence` 可见
- **A4** 规则集（对照检查清单 **v1.1**，**判据随 `checks.yaml` 的 enabled 集合浮动，D30**）：**enabled 的 10 组每组 ≥2 个违例样本（共 ≥20 个）全部命中预期 code**；**≥12 个正确样本全部 consistent（零误报）**；**enabled 规则（一期默认 93 条）逐条有至少一个测试用例**（可合并到样本中）；**夹具目录名 = 码号，`verify:catalog` 守「enabled 但无夹具」与码号漂移**
- **A5** 画布 → DSL **单向定位 + 诊断钉节点（D26：一期只读渲染，不做写回）**：点节点跳 DSL 行；诊断钉在对应节点
- **A6** 契约测试（锁 `@dbml/core` 版本）：metadata 读写、五方言 DDL、逆向 note、`e.diags` 形状、多文件 `use * from`，各一条快照
- **A7** ~~聚合契约可导出：半可加度量 + 三层维度 → 第 7 节完整列出不可累加维度与上钻路径~~（**随 Star 延后二期，D29**）；一期只保留：**findings 可导出 `path:line:code:message` PR 评论格式（golden file）**
- **A8（新）** 素材导入：四份模板各给一份含 1 处脏数据（缺必填/ID 重复/多值分隔错）的样本，导入即报出且定位到行列；干净样本导入后**业务过程覆盖率、术语挂接率、owner 归属完整率、KPI 可算率**四项指标可算且数值正确
- **A9（新）** 门槛生效：构造 error 级 finding（如缺 owner、**实体无声明键**、缺权威源）→ `lifecycle_state` 无法进入 approved，且阻塞清单出现在说明书第 11 节与 PR 评论；**修完后可定稿**；切「仅参考」模式后可定稿且模式变更写进证据包（**工程级 `checks.yaml` 覆盖 severity 时双口径呈报，D30**）
- **A10（新）** Scorecard：自动 7 类打分**可复现**（同输入同分）且写入说明书；**一期不作为门槛**（分数低于任何值也不阻塞定稿）；人判 3 类未裁决时 SC-003 记 info 并进人工确认清单

---

## 9. 风险与对策

| # | 风险 | 对策 |
|---|---|---|
| R1 | DBML 逆向后类型被当标识符加引号（`"VARCHAR(200)"`） | 逆向后强制类型归一 pass + 回归测试 |
| R2 | `TableGroup` 只接受列表形式；`tables: [...]` 在 v2 报错 | 生成器统一列表形式；主题域优先用 `metadata.domain` |
| R3 | `importer.generateDbml(schemaJson)` 形状未文档化 | 走「元数据 → 拼 CREATE TABLE → import」已验证路径 |
| R4 | DBML 版本 churn 快（12.1.0→13.1.1 三周；上游 PR #932 在飞），自定义属性文档归类为「可视化向」 | **锁版本 + A6 契约测试**；语义只依赖 `metadata` 键值 |
| R5 | Trino emitter 新代码易输出非法 DDL | golden file + 非法构造黑名单断言；第一版不出 `WITH` |
| R6 | node-sql-parser 的 trino 生成器输出非法构造 | **不用它做 trino 生成**（仅文本排版参考） |
| R7 | 函数依赖无处自动获得 → 3NF 检查落空 | 声明式录入；未声明降级 unknown；第二版由 explore 增强供给（Shape `--from-data` 的精确 FD 推断） |
| R8 | Vault 在 Node 无现成实现 | **v1.1：随 D27 降为二期风险**（一期不做 Vault 校验与脚手架）；二期参考 `sql-aide` 的 `pattern/data-vault.ts` 与 dbtvault 概念（**不引依赖**：Deno-first、v0.0.9） |
| R9 | Agent 过度设计（凭空 Hub/Sat/维度层级） | 无 evidence 的构件只进「提议区」，采纳需人确认 |
| R10 | 数百表模型的布局与性能 | 分层 + 分组折叠 + 视口内渲染；parse/导出实测 36ms/1–2ms，瓶颈在渲染 |
| **R11（新）** | 素材缺失/质量差 → 覆盖率与挂接率算不出，治理价值落空 | 缺素材时相关判据降级 unknown（不阻塞），说明书列「缺哪份素材、影响哪些判据」；模板导入即校验 |
| **R12（新）** | 异名同义检测（**GL-005**，v1.1 按清单编号修正，旧写 GL-004）易误报 | **只提示不自动合并**；沿用 caliber「宁可 unknown 不误报」纪律；合并动作必须人确认并留痕 |
| **R13（新）** | Scorecard 阈值误配 → 要么全阻塞要么形同虚设 | 默认保守阈值 + 按档位区分；阈值与模式变更写进证据包（可追溯谁在何时放宽） |
| **R14（新）** | 治理属性键太多 → DSL 冗长、人不愿填 | 支持 **domain 级继承**（owner/steward/system_of_record 等在主题域声明一次，表级可覆盖）；Agent 从素材自动预填，人只确认 |
| **R15（新）** | **与 TDS 职责重叠被质疑重复建设**（若 TDS 已含数据模型管理模块） | 立项前先核实 TDS 的模型能力边界（§13.5 Q1）；govio-model 只占 TDS 不做的部分（三档范式校验、聚合契约、Agent 建模、五方言 DDL、Bus Matrix 与覆盖率）；集成而非替代 |
| **R16（新）** | 双写漂移：标准/规则在 TDS 与模型两边各自修改 | 单向权威：标准与规则执行以 **TDS 为准**，模型只引用与声明意图；差异由 DQ-005/GL- 类 finding 标 drift，人工裁决后回写一侧并留痕 |
| **R17（新）** | 直读 TDS 库的风险：表结构变更无通知、SQL 写死会静默错、数据量大拖慢会话 | ① **表/字段映射写成配置文件**（不硬编码 SQL），带版本与自检；② 启动时先跑**结构自检**（表与关键字段存在则继续，否则降级为 unknown 并提示）；③ 查询强制**只读**（仅 SELECT，沿用 govio-cli 的 sql_guard 类机制）与行数/超时上限；④ 大表分页或按主题域增量拉取；⑤ 结果缓存并标注拉取时间（证据可复现） |
| **R18（新）** | TDS 库只读账号、网络可达性未落实 → 一期集成落空 | 降级路径已定：拿不到直连则退回**文件级**（人工导出标准/规则/检核结果 CSV），功能不减少、只多一步人工；不影响其他 11 项交付 |

---

## 10. 工程分解（立项用）

**定点移植（govio-map）——v1.1 修订（D23）：不做 git fork、不整仓复制**，参考其技术栈与工程约定**自建骨架**，下列能力在其首次被需要的里程碑里按需移植：双端口 + Vite 插件后端 + `npx` 分发；首启向导（改为「模型来源 + 范式档位 + 素材导入」）；pi AgentSession + 技能过滤 + 扩展机制；节点队列与自动连线；会话持久化/bundle/导入导出/分享；`secret-guard`/`permission-manager`/`prompt-injection`（覆盖素材与文档导入这一新注入面）；Green Deck 规范；**`verify:*` 脚本纪律 → A1–A10 做成 `verify:a1 … verify:a10`，一期出口 = `npm run verify` 全绿**。

**新增模块**

| 模块 | 内容 | 档 |
|---|---|---|
| `dsl/` | DBML parse/format/diags 封装（`e.diags` → findings）、多文件工程、类型归一、**ChangeSet（DSL diff）** | 必做 |
| `templates/` | 四份素材模板的 JSON Schema、导入校验、ID 唯一性与多值解析 | 必做（D16） |
| `semantics/` | metadata 键 Schema（**含 Star/Vault 键占位，D27/D29**）、model JSON → 语义构件、**码表配置加载器（`checks.default.yaml` + 工程级 `checks.yaml`）与 `RuleDefinition` 接口（D30）**、规则引擎（一期：**CM/N3/XS/GV/GL/CV/DQ/RV/PH/SC**；ST/DV 延后）、lint 码表 | 必做 |
| `coverage/` | **业务过程 × 实体/表 覆盖矩阵**构建（一致性维度列延后）、覆盖率与挂接率、需求追溯矩阵、孤儿检测 | 必做 |
| `scorecard/` | Hoberman 十类打分（自动 7 类 + Agent 草案 3 类）、分数持久化、**`pilot-log.jsonl` 追加（为二期定阈值攒分布，D31）**；**一期只出分不阻塞**，阈值门槛二期启用 | 必做（D17 修订） |
| `lowering/` | **只做 3NF** 语义 → 物理构件；~~Star~~、~~Vault 脚手架模板~~ **延后（D27/D29）** | 必做 |
| `ddl/` | postgres/mysql/oracle（DBML 原生）+ **duckdb / trino 均 emit-from-model（共用降级 emitter 骨架，D25）** + duckdb 内存自检（**进 CI，D34**）；trino 一期不出 `WITH`（D32） | 必做 |
| `governance/` | 治理属性继承与校验、CDE/分级/保留期、**证据包生成**（制度/执行/结果三件套目录） | 必做 |
| `docs/` | 说明书 12 节渲染（Markdown + 自包含 HTML + Mermaid）、findings → PR 行内评论导出 | 必做 |
| `canvas/` | 节点类型集、分层+分组布局、**只读渲染 + 双向定位（D26，不做写回）**、三视图（主题域视图已去除） | 必做 |
| `contracts/` | ODCS v3.2 导出、Apache Ossie 语义模型导出 | **延后** |
| `tds/` | **TDS 集成（只读）**：**标准结构（5 类实体：standard/term/rule/check_result/ticket）+ `tds-source.yaml` SQL 取数配置中转（D33）** + 结构自检 + 经 govio-cli 只读拉取 + **CSV adapter（R18 降级，喂同一标准结构）** + 规则草案导出器（文件）+ 覆盖缺口与 drift 比对器 | **一期做**（D20）；写侧自动化待 TDS 提供接口后再评 |
| ~~`dq/`~~ | ~~DQ 规则执行与基线（跑数）~~ | **不做**（D18：TDS 已有规则编制与任务执行） |
| `skills/govio-model/` | Agent 技能：DSL 书写规范、metadata 键约定与继承、校验-修正循环（把 diags 喂回 Agent）、Scorecard 人判三类的证据化提问、禁止无证据构件 | 必做 |

---

## 11. 阶段与北极星

| 阶段 | 目标 | 北极星 |
|---|---|---|
| **Phase 1（第一版）** | 素材 + 逆向 → **3NF 一档·`checks.yaml` enabled 集合（默认 93 条 · 10 组）+ 治理属性** → 说明书与证据包可信（**V1 主 + V4，V2（3NF）支撑；V3 移二期**） | **定稿模型一致性**（error 级 findings = 0）+ **业务过程覆盖率（口径：业务过程 × 实体/表）** + **术语挂接率** + **owner 归属完整率**；副判据：说明书字节可复现 100%、违例命中 100%、正确样本零误报；Scorecard 分数只收集不考核（作为二期定阈值的基线）；**一期出口 = `verify:a1…a10` 全绿，不含试点（D31）** |
| Phase 2 | **P2-0 试点（D31，真实 3NF 贴源模型全链路）** → **P2-1 Star 整档（D29：ST 25 + CV-003/005/006 + 一致性维度与覆盖矩阵完整形态 + 聚合契约 + Star lowering）** → **启用 Scorecard 阈值门槛（按试点分布定值）** + **caliber 消费可加性/层级（I1，govio 仓独立 PR；依赖 Star 先落地，顺序不可颠倒）** + publish 图谱（I2）+ **P2-2 Data Vault 整档（D27：DV 17 + XS-002 + 脚手架）** + **TDS 写侧与事件联动（I4 后半）** + **ODCS/Ossie 导出（I5）** + 模型 vs 实库漂移检测（借 `observe compare` 与 `@powerduck/datamodel` 的 drift 分类）+ 画布写回（D26）+ 剩余延后检查（XS-010/RV-007/DV-014）；读侧 TDS 集成已在一期完成（D20） | **口径命中率**、**TDS 规则覆盖率与映射一致率**、**质量工单闭环可追溯率**、**漂移检出率**、**契约/语义导出可用率**、**聚合契约可复算率（V3）** |
| Phase 3 | Vault lowering 完整化 + CDE 血缘联动 + 影响分析 + 多人协作（复用 govio-map Phase 3 团队存储与分享；评审仍以 PR 为主） | **模型复用率**（跨模型引用同一 Hub/一致性维度/术语的比例） |

---

## 12. 立项后在设计阶段确认的次要项（不阻塞）

1. Trino 目标连接器（iceberg / hive / memory）→ 决定 `WITH (...)` 与分区/分桶表达（**D32 已确认：一期不出 `WITH`**；连接器在 M4 前定）
2. ~~DuckDB 自检是否进 CI~~ → **已结案（D34）：进 CI**（CI 用 `@duckdb/node-api` 或 wasm；本机 v1.5.6 为参考实现）
3. 模型工程目录结构（建议：`models/<domain>/<layer>.dbml` + `model.yaml`（版本/档位/指纹）+ **`checks.yaml`（规则覆盖与自定义，D30）** + **`tds-source.yaml`（TDS 标准结构与取数配置，D33）** + `materials/`（四份素材）+ `evidence/`（证据包）+ `scorecard.yaml`（阈值）+ `.github/CODEOWNERS`）
4. `model publish` 写回图谱的本体扩展（新增 `Model`/`ModelVersion`/`Entity`/`Relationship`/`CodeSet`/`Term` 节点与 `IMPLEMENTS`/`MAPS_TO`/`CONFORMS_TO`/`OWNS` 关系）——属 govio 仓，第二版
5. `observe explore` 增强的 PR 范围（照 Shape `--from-data`：唯一性、精确 FD、NULL 率、distinct 集合、`max_group_ratio`）——属 govio 仓，独立排期
6. ⚠ 需核对标准原文：DCMM 最新版能力域数量（GB/T 36073-2018 八域 vs 2025 修订来源称九域，说法不一致）；Apache Ossie 规范版本与字段稳定性（已发布 0.1.1，在途 0.3.0.dev0）
7. 素材模板与企业既有资产的对齐：**优先从 TDS 导出**数据标准与术语（T2 模板），其次从 govio 图谱的 `Metric`/`Dimension` 导出指标清单（T3）——若可行，业务侧填写量大幅下降，且天然保证不与 TDS 出现两套定义（建议第一版就做这个导出器）
8. ~~**TDS 集成细节待核实**~~ → **已核实（D19/D20/D21）**：TDS 不做模型管理；集成面为可直读其治理信息库；一期只出文件不写 TDS；冲突以 TDS 为执行权威。**仍待拿到**：只读账号与网络可达性；库中标准/规则/任务/检核结果/工单各自的表名与 ID 体系（**表结构可用现有 `observe info` 与逆向能力自行探查**，不依赖人给字典）；规则类型与粒度枚举（决定映射覆盖率，映不上的报 DQ-002）；工单是否带责任人与关闭时间（决定追溯链能否闭合）

---

## 13. 与既有数据治理平台 TDS 的边界与集成（D18）

### 13.1 事实前提（owner 2026-12-12 告知）

- 公司已有数据治理平台 **TDS**；govio 的部分元数据源自 TDS
- TDS 支持：**数据标准管理**；**数据质量管理**（质量规则与质量任务的编制与执行）；检核出的质量问题通过**数据质量工单**推动业务处理

### 13.2 由此确立的边界（三条「不做」）

| 不做 | 因为 |
|---|---|
| 不做质量规则的**执行与调度** | TDS 已有规则与任务的编制与执行 |
| 不做质量**工单流程** | TDS 已有工单推动业务处理 |
| 不自建**数据标准库** | TDS 是标准的权威源，govio 图谱只是索引（已有裁决：不自建第二套定义入口） |

**一句分工**：TDS 管「标准与质量的运行」，govio-model 管「模型的设计与共识」，两者靠标准 ID 与规则映射对接。

### 13.3 govio-model 在数据质量上的三段价值（取代原来的「真跑」）

1. **规则的出生地（设计即规则）**：模型里每个属性天然携带可推导的质量约束——非空、唯一、值域/码值、外键完整率、类型与长度、时效；把它们**自动导出成 TDS 可用的规则草案**，避免在 TDS 里对着新表手工重编一遍。CDE 字段强制要有规则（DQ-003）。
2. **覆盖缺口的发现端**：模型 × TDS 已建规则做比对 → 哪些字段（尤其 CDE、主键、外键、敏感列）**在 TDS 里还没有规则**，出缺口清单推动补齐。这是治理平台自己看不到的视角：它只知道已建的规则，不知道「该建而没建」的。
3. **结果与责任的承载端（回流）**：TDS 检核结果与工单回到模型元素上 → 画布节点显示当前合格率与未关闭工单数；说明书第 10 节体现质量现状；形成 **模型元素 ↔ 质量问题 ↔ 工单号 ↔ 责任人 ↔ 关闭时间** 的可追溯链——这条链正是 DCMM「执行 + 结果」证据里最难凑的部分。

### 13.4 集成形态（根据 D20/D21 定稿：读侧一期完成，写侧只出文件）

| 方向 | 一期 | 二期 |
|---|---|---|
| **读（TDS → 模型）** | **只读直连 TDS 治理库**：把 TDS 库注册为 govio-cli 的一个**只读数据源**（凭据经数据源表单录入、存 `~/.govio/config.yaml`），用 `observe load --sql` / `query` 拉标准、已建规则、检核结果、工单；表/字段映射写成配置文件 + 启动时结构自检，查不到就降级 unknown | 标准变更事件驱动（定时比对或 TDS 侧推送）→ 自动触发贯标复核：「标准改了，哪些字段受影响」 |
| **写（模型 → TDS）** | **只出文件**（规则草案 CSV/Excel + 字段映射说明），由人在 TDS 里导入；**工具层面禁止对 TDS 库的 DML/DDL**（仅 SELECT） | 若 TDS 提供写入 API，则规则草案自动推送 + 检核结果/工单自动回流 |

为何走 govio-cli 而不是 Node 直连：① 凭据边界不破（与逆向同一条通道，不新开凭据面）；② 不扩展 govio-cli 代码——只是**多注册一个数据源**，属现有能力的使用（与 D4 不冲突）；③ 表结构可用 `observe info` 自行探查，不依赖 TDS 侧提供字典。

**标准引用规则**：模型里的 `standard` 只能是**引用 TDS 标准 ID**（不得在模型里新建或修改标准定义）；`term_id` 同理优先引用 TDS，缺失时才在素材模板 T2 里补录并标注「待入 TDS」。
**冲突裁决（D21）**：模型声明与 TDS 已建规则不一致时（如模型声明非空、TDS 无此规则或阈值不同）→ **TDS 为执行权威**，模型侧标 `drift` 并在说明书列出，人工裁决后回写其中一侧并留痕（DQ-005 / R16）。
**附带红利**：直读 TDS 可顺手校验 **govio 图谱的标准新鲜度**（图谱里的 `Standard` 源自 TDS，可能滞后），为 `govio-meta` 的增量导入提供差异清单。

### 13.5 立项前必须问清 TDS 的 6 件事

| # | 问题 | 为何关键 |
|---|---|---|
| Q1 | **TDS 是否也做数据模型管理**（概念/逻辑/物理模型、逆向、DDL 生成、模型评审与版本）？做到什么程度？ | ✅ **已答（D19）：不做，只管标准与质量** → 重复建设风险排除，范围按 v0.8 不变 |
| Q2 | 集成面：有 API 吗？还是只有导入导出（CSV/Excel/XML）？可只读还是可写？ | ✅ **已答（D20）：可直接访问 TDS 提供治理信息的数据库** → 读侧一期完成（经 govio-cli 只读数据源）；表结构可自行探查 |
| Q3 | 质量规则的**类型与粒度**清单（字段/表/跨表/自定义 SQL；唯一、非空、值域、正则、及时性、一致性…）与规则 ID 体系 | 决定我们的声明能否一一映射；映射不了的走 DQ-002 |
| Q4 | 数据标准的 ID 与版本机制；govio 图谱的 `Standard` 是否**全部**来自 TDS（还是两边都有录入） | 决定贯标率的分母与双写漂移风险（R16） |
| Q5 | 质量工单在 TDS 内部还是对接 ITSM？工单号可否外链引用？是否带责任人与关闭时间 | 决定「模型 ↔ 工单 ↔ 责任人」追溯链能否闭合 |
| Q6 | 是否允许 govio-model **写** TDS（推规则草案），还是只能出文件由人导入？ | ✅ **已答（D21）：一期只出文件，由人导入**；工具层面禁止对 TDS 库写入 |

### 13.6 对一期范围与工程量的净影响

- **减少**：不做 `dq/` 执行模块（原计划二期）；不做规则「可执行性」验证，改为「可映射性」校验；**不需要人工导出/导入 TDS 文件**（读侧直连）
- **增加**：`tds/` 模块（库表映射配置 + 结构自检 + 只读拉取 + 规则草案导出器 + 缺口/drift 比对器），工程量小于原 `dq/`
- **提前**：原属二期的**覆盖缺口清单**与**drift 检测**，因读侧可直连而**提前到一期**；说明书第 10 节一期就能带上 TDS 当前合格率与未关闭工单数
- **不变**：一期五件交付物与 A1–A10 验收判据（A8 需加一条：素材模板 T2 可从 TDS 自动预填）
- **前提**：拿到 TDS 库的**只读账号**与网络可达；拿不到则退回文件级（R18），功能不减、只多一步人工

---

## 附录 A. 标准与量具对照（立项说服用）

| 标准/量具 | 版本与出处 | govio-model 的用法 |
|---|---|---|
| DAMA-DMBOK2 · Data Modeling & Design | 四活动 Plan/Develop/Review/Manage；DMD.2.1 要求先定范围、模型清单、记法、工具、标准、评审与批准步骤 | 产品流程骨架；首启向导 = DMD.2.1 |
| DCMM（GB/T 36073） | 数据架构四能力项：数据模型 / 数据分布 / 数据集成与共享 / 元数据管理；模型四层（主题域→概念→逻辑→物理）；3 级要「制度+执行+结果」证据 | 主题域模型层、权威源声明、证据包目录结构 |
| BCBS 239 / ECB RDARR | 12 原则：集成数据架构、数据分类法、业务定义字典、元数据仓库、CDE、授权数据源策略、血缘 | CDE 标识、`system_of_record`、术语与定义 |
| ISO/IEC 11179（-1/-3:2023 Ed4/-4） | Data Element = DEC + Value Domain + Representation Class；命名规则；定义编写规范 | 数据元素注册表（说明书第 8 节） |
| Bitol ODCS | v3.2.0「Peter Flook」，LF AI & Data，Apache-2.0：`schema`(objects/properties)、`quality`(text/library/SQL)、`slaProperties`、`team`、`servers` | 治理属性键对齐 + **契约导出（延后）** |
| Apache Ossie（原 OSI） | 2025-09 发起（Snowflake/Salesforce/dbt Labs/RelationalAI），2026-01 规范发布，Apache 孵化；一文档一模型（`version`/`name`/`datasets`/`metrics.expression.sql`/joins/`synonyms`/`ai_context`） | **语义模型导出（延后）**；`synonyms` 与我们的术语同义词治理同构 |
| Hoberman Data Model Scorecard | 10 类 20 问（Correctness/Completeness/Scheme/Structure/Abstraction/Standards/Readability/Definitions/Consistency/Data） | Scorecard 与门槛（D17）；7 类自动 + 3 类人判 |
| Kimball | 四步设计法、Bus Matrix、一致性维度、事实表三型、SCD、junk/mini/role-playing/bridge、生命周期 | Star 档规则集与 Bus Matrix |
| Inmon CIF / Data Vault 2.0 | EDW 3NF 原子层 + 依赖型集市；Hub/Link/Sat + Business Vault，Link 连 ≥2 Hub，Sat 按 delta 装载 | 分层共存论证；Vault 档规则集 |
| Shape（sqllocks/shape，Python） | design-input 契约、3NF Bernstein 综合、Kimball 规则清单、lint 码（D/M/F/K/N/E/G）、字节确定性、`--from-data`（候选键与精确 FD） | **只借契约不引依赖**：lint 码风格、确定性纪律、explore 增强的能力清单 |
