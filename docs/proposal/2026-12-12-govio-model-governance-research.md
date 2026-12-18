# govio-model 深度研究：企业数据治理范围里，数据建模在表达什么

> 2026-12-12 · 起草：规格起草 · 触发：owner 要求按四步法深入研究（顶级专家做什么 / 原始素材 / 方法与工具 / 正确性证明与需求修正）
> 关联：`2026-12-12-govio-model-spec.md`（v0.6 可立项版）、`2026-12-12-govio-model-value-positioning.md`（定位附录）
> 取证方式：公开标准与权威来源检索（DAMA-DMBOK2、Kimball Group、Linstedt/Olschimke、Hoberman/Technics、ISO/IEC 11179、BCBS 239、ECB RDARR 指引、Bitol ODCS v3.2.0、Apache Ossie/OSI、GB/T 36073 DCMM）。标 ⚠ 的条目为记忆性知识或来源间存在版本差异，落地前需按最新标准文本核对。

---

## 0. 核心命题：数据建模到底在表达什么

在数据治理范围内，数据模型表达的不是「表结构」，而是**五类可审计的承诺**：

| # | 承诺 | 表达的内容 | 对应标准/学派 | 失败时的症状 |
|---|---|---|---|---|
| C1 | **业务承诺**（本体论） | 企业承认存在哪些业务对象、关系与规则；数据按什么主题组织 | DAMA 概念模型、DCMM 主题域模型、David Hay/Alec Sharp 的模式库 | 同一业务在三个系统里是三种样子；说不清「客户」是谁 |
| C2 | **语义承诺**（定义） | 每个数据元素的唯一定义、表示与允许值 | ISO/IEC 11179（Data Element = DEC + Value Domain + Representation Class + 命名规则）、DAMA 业务术语表 | 「活跃用户」各说各话（govio-map PD-3「订单量 vs 订单数」就是这一层没锁住） |
| C3 | **结构承诺**（可计算） | 为满足查询与完整性所选的键、范式/星型/Vault 结构、粒度、可加性、层级 | Kimball 四步法与 bus matrix、Inmon CIF、Data Vault 2.0、3NF 范式理论 | 数能跑出来但不敢交；上卷结果与明细不一致 |
| C4 | **责任承诺**（治理） | 每个资产的 owner/steward、权威来源、CDE 标识、分级分类、保留期、质量规则与 SLA | DAMA 角色体系、DCMM 数据架构（数据分布/权威源）、BCBS 239（CDE、授权数据源策略）、ODCS（team/sla/quality） | 数据出问题找不到人；敏感字段没分级；过期数据不敢删 |
| C5 | **变更承诺**（生命周期） | 模型版本、变更集、影响分析、发布与退役 | DAMA「Manage/Maintain the Data Models」、DCMM 3 级证据要求（评审 + 版本管理 + 变更记录） | 文档里的模型和库里跑的模型是两回事（DCMM 评估的典型失分场景） |

**一句话**：**建模 = 把企业的「数据共识」变成可校验、可追溯、可执行的合约。** 这与已裁决的 D12（治理合约层）完全一致——但 v0.6 规格目前只覆盖了 C3 与部分 C2，**C1/C4/C5 基本是空白**，这正是本研究要补的。

---

## 1. 第一步：顶级专家会做、而你没要求的事

### 1.1 专家谱系（按学派，非排名）

| 学派 | 代表人物/机构 | 核心贡献 | 对 govio-model 的意义 |
|---|---|---|---|
| 管理体系 | **DAMA International**（DMBOK2，Gwen Thomas 等）、**EDM Council DCAM** ⚠ | 11 个知识域；Data Modeling & Design 的四活动（Plan / Develop CDM-LDM-PDM / Review / Manage）；DMD.2.1 要求先定「范围、需要哪些模型、记法、工具、标准、评审与批准步骤」 | 给出活动与交付物的**流程骨架**和评审/批准要求 |
| 建模方法学 | **Graeme Simsion & Graham Witt**（Data Modeling Essentials）⚠、**David Hay**、**Alec Sharp**（Data Model Patterns）⚠ | 三层/四层建模划分、可复用的业务模式库（party/role/agreement/event…） | 概念层不该每次从零画；模式库可做成脚手架模板 |
| 模型质量 | **Steve Hoberman**（Technics Publications） | **Data Model Scorecard**：10 类 20 问 200 分（Correctness / Completeness / Scheme / Structure / Abstraction / Standards / Readability / Definitions / Consistency / Data） | 这是**行业公认的「模型对不对」量具**，直接对应第四步的正确性证明 |
| 维度建模 | **Ralph Kimball & Margy Ross** | 四步设计法（选业务过程 → 声明粒度 → 确认维度 → 确认事实）、**Bus Matrix**、一致性维度、事实表三型、SCD、junk/mini/role-playing 维、M2M bridge、Kimball 生命周期 | Star 档规则集的权威依据；**bus matrix 是治理级交付物，不是画图工具的输出** |
| 企业数仓 | **Bill Inmon**（CIF）⚠ | EDW（3NF 原子层）+ 依赖型集市 | 解释为什么要「分层共存」而不是三选一 |
| Data Vault | **Dan Linstedt & Michael Olschimke**、Kent Graziano、Hans Hultgren | Hub/Link/Satellite + Business Vault（PIT/Bridge）；Link 必须连 ≥2 Hub；Satellite 按 delta 装载（系统字段：load date、load end date、record source、hash diff）；追加式演进 | Vault 档规则集的权威依据 |
| 数据质量 | **David Loshin**（TDWI）⚠、ISO/IEC 25012 ⚠、ISO 8000 ⚠ | 质量维度（准确/完整/一致/及时/唯一/有效）与可测规则 | 质量规则应**内建到模型**，不是事后补 |
| 治理与合规 | **Basel BCBS 239**、ECB RDARR 指引、**GB/T 36073 DCMM**、《数据安全法》/PIPL、GB/T 43697-2024 数据分类分级 ⚠ | 集成数据架构与数据分类法、业务定义字典、元数据仓库、**CDE（关键数据元素）**、授权数据源策略、数据血缘；DCMM 数据架构四能力项（**数据模型 / 数据分布 / 数据集成与共享 / 元数据管理**），模型分**主题域→概念→逻辑→物理**四层 | 决定「必须有哪些字段与证据」，尤其在中国企业采购/评估语境 |
| 现代标准 | **Bitol ODCS v3.2.0**（LF AI & Data，Apache-2.0）、**Apache Ossie / OSI**（Snowflake+Salesforce+dbt Labs+RelationalAI 发起，2025-09 启动，**2026-01 规范发布**，现 Apache 孵化，当前 0.3.0.dev0 / 已发布 0.1.1）、**ISO/IEC 11179**、**OMG CWM** ⚠、W3C PROV / OpenLineage ⚠ | 数据契约（schema/quality/sla/team/servers）、语义模型互换（datasets/metrics/dimensions/joins + `synonyms`/`ai_context`）、数据元素注册、仓库元模型、血缘 | **不要自造标准**：govio-model 应导出这些格式 |

### 1.2 他们做、你没要求的 13 件事

| # | 事项 | 来源 | 对 govio-model 的含义 |
|---|---|---|---|
| E1 | **主题域模型**作为正式一层交付物（主题域→概念→逻辑→物理四层） | DCMM 数据架构·数据模型 | v0.6 只有「概念/逻辑/物理」三视图，缺主题域模型的正式产出与规则 |
| E2 | **业务过程清单 + Bus Matrix**（行=业务过程，列=一致性维度，打勾表示关联） | Kimball | 模型不是从表出发，而是从业务过程出发；bus matrix 同时是**一致性维度检测**与**重复建设检测**的治理工具 |
| E3 | **数据元素注册**（DEC + value domain + representation class + 命名规则；定义编写有专门规范 ISO 11179-4） | ISO/IEC 11179-1/-3/-4 | govio 的 `Standard` 是雏形；模型侧应强制「每个属性对应一个注册数据元素」，否则贯标率无从谈起 |
| E4 | **权威数据源 / 数据分布**（system of record、golden source、数据在哪些系统分布与流转） | DCMM 数据分布；BCBS 239「authorized data source strategy」 | 每个实体要声明权威源；这是「理清当前真实业务情况」的落点 |
| E5 | **CDE（关键数据元素）识别**并施加更严的质量与血缘要求 | BCBS 239 | 不是所有字段同等重要；CDE 标记决定校验严格度与优先级 |
| E6 | **质量规则内建到模型**（text / library / SQL 三级；如 rowCount、nullValues、invalidValues；required、unique） | ODCS v3 `quality`；ISO 25012 ⚠ | 模型交付时就带**可执行** DQ 规则，而不是文档里写「应保证唯一」 |
| E7 | **契约化表达**（`team`/`roles`、`slaProperties`（latency/freshness/retention/frequency）、`servers`、版本与 id） | ODCS v3.2.0 | 「治理合约」已有开放标准载体；govio-model 应**导出 ODCS**而非自造 |
| E8 | **语义层标准导出**（datasets / metrics（`expression.sql`）/ dimensions（`is_time`）/ joins（`from_columns`→`to_columns`）/ `synonyms` / `ai_context`） | Apache Ossie（OSI） | 集市层可直接导出为 AI/BI 可消费的语义模型——这是 Agent 时代的护城河 |
| E9 | **分类分级与保留期作为模型一等属性**（敏感级别、脱敏要求、保留期） | GB/T 43697-2024 ⚠、DSL/PIPL、DCMM 数据安全 | 不是附属文档；影响 DDL（脱敏视图）、权限、生命周期 |
| E10 | **血缘与影响分析作为模型属性**（模型是血缘的组成部分；变更需可算影响面） | DAMA DMBOK2（"data models are important components of data lineage"）；W3C PROV / OpenLineage ⚠ | 第二版的 publish 图谱必须承载变更影响，第一版至少要**声明**依赖 |
| E11 | **量化评审（Scorecard）而非主观会议** | Hoberman 10 类 20 问 | 评审可打分、可回归、可比较；LLM 可辅助打分但需人复核 |
| E12 | **成熟度评估证据包**（制度 + 执行 + 结果「三件套」；模型评审记录、版本管理、变更记录、一致性核查） | DCMM 3 级要求；DCAM ⚠ | 交付物要能直接当评估证据；「模型在系统里跑起来了」而非只在文档里 |
| E13 | **术语与同义词治理**（每个元素挂术语 + 同义词，供人和 Agent 命中） | DAMA 业务术语表；Ossie 的 `synonyms`/`ai_context` | 直接解释 govio-map PD-3（「订单量」问不出 `m_order_count`）的根因：**术语与同义词没有进模型** |

---

## 2. 第二步：专家从哪些原始素材入手（不是需求点）

### A. 业务侧（决定「该有什么」）
1. 业务战略与价值链、组织架构与岗位职责
2. **业务流程清单与流程图**（BPMN/价值链）——Kimball 的起点是业务过程，不是表
3. **业务术语表 / 数据字典**（含同义词、缩写、中英对照）
4. KPI 与指标清单、报表与看板需求、用户故事/典型问题清单
5. 业务规则（决策表、SBVR 式规则 ⚠）、合规与监管报送要求（金融：BCBS 239、EAST/1104 ⚠；通用：审计发现）
6. **数据需求文档**（DCMM「数据需求管理」要求：分类、含义、分布、流转、质量、安全、保留）

### B. 系统侧（决定「能有什么」= data realities）
7. 源系统 schema 与 DDL、既有 ER 图与遗留模型文档
8. **实际数据画像**：唯一性、NULL 率、值分布、distinct 集合、精确函数依赖、量级与增长
9. 接口/消息 schema（Kafka、JSON Schema、Avro、Protobuf）、埋点事件字典
10. 既有 ETL / dbt / SQL 仓库（真实使用的连接与聚合方式——口径的事实来源）
11. **查询日志与 BI 使用统计**（哪些维度真被上卷、哪些查询最慢）
12. 数据量、并发、时延预算等非功能需求

### C. 规范侧（决定「必须长什么样」）
13. 企业数据标准与码值（含国标/行标码表，如行政区划、学历、行业分类 ⚠）
14. 命名规范、分层规范（ODS/DW/ADS）、模型设计规范与记法约定
15. 主数据域与黄金记录规则、匹配与生存（survivorship）规则 ⚠
16. 分类分级标准、脱敏规则、保留期与销毁策略

### D. 运营侧（决定「谁负责、怎么变」）
17. 数据 owner / steward 归属表与认责矩阵
18. 数据质量历史工单、既有 DQ 规则与基线通过率
19. SLA / 时效要求、事故与根因记录
20. 模型变更历史、评审纪要、发布记录（= DCMM 的「执行 + 结果」证据）

> **对 govio-model 的直接含义**：第一版的「逆向」只覆盖了 B7/B8 两项。专家会从 **A2/A3/A4/A8/B10/D17/D18** 同时入手——尤其「业务流程清单 + 术语表 + 指标清单 + owner 归属」这四样，是治理定位下**最缺也最值钱**的输入。建议把它们做成**可导入的素材契约**（CSV/YAML 模板），而不是让用户在对话里口述。

---

## 3. 第三步：专家的方法、工具与执行过程

### 3.1 方法

| 方法 | 内容 | 用在 govio-model 哪里 |
|---|---|---|
| **DAMA DMD 四活动** | Plan（DMD.2.1：范围/模型清单/记法/工具/标准/评审与批准步骤）→ Develop（CDM/LDM/PDM）→ Review → Manage（维护、版本、影响） | 产品流程骨架；「Plan」= 首启向导 + 模型工程配置 |
| **Kimball 四步法** | 选业务过程 → 声明粒度 → 确认维度 → 确认事实（在**协作建模会**中结合业务需求与源数据现实） | Star 档 lowering 与校验；grain 一等键（已在 v0.6） |
| **Bus Matrix** | 业务过程 × 一致性维度矩阵；逐行检查维度是否为该过程良好定义，逐列检查维度是否跨过程一致 | 新增交付物 + 一致性维度检测（ST-012 的输入） |
| **Inmon CIF** | 企业级 3NF 原子层 + 依赖型集市 | 论证「分层共存」（D1b） |
| **Data Vault 2.0** | 从源系统业务键识别 Hub、关系识别 Link、描述性属性入 Satellite；Business Vault 出 PIT/Bridge；delta 装载 | Vault 档校验 + 脚手架模板（D10） |
| **范式分析** | 识别函数依赖 → 判 1NF/2NF/3NF/BCNF；候选键推导 | 3NF 档规则（依赖需声明，未声明 → unknown） |
| **模型确认三性** | **Complete（无需求遗漏）/ Correct（与事实一致）/ Stable（抵御未来变更）**；人工走查 + 自动检查并用 | 第四步的证明框架 |
| **走查与原型** | 用户走查（walkthrough）、最终 ERD 评审（对照业务对象/规则/真实查询）、原型验证 | 评审流（D13 走 PR）+ 样例数据装载验证 |
| **Hoberman Scorecard** | 10 类 × 2 问 = 20 问 / 200 分 | 评审量化 + 回归比较 |
| **画像驱动逆向** | 从数据推断类型/可空/长度、候选键、精确 FD（Shape `--from-data` 的做法） | `observe explore` 增强的能力清单（D8 后续 PR） |

### 3.2 工具谱系（专家真实用的）

- **建模工具**：erwin、SAP PowerDesigner、Oracle SQL Developer Data Modeler、dbdiagram/DBML、Hackolade（NoSQL）⚠、WhereScape/TimeXtender/Coalesce（自动化数仓）⚠、国产 DDM 类（Datablau 等）⚠
- **治理与目录**：Collibra、Informatica EDC、Alation、Atlan、DataHub、OpenMetadata、Amundsen ⚠
- **契约与语义层**：datacontract.com CLI（ODCS）、Bitol ODCS、Apache Ossie（OSI）、dbt/MetricFlow、Cube、LookML ⚠
- **质量与探查**：Great Expectations、Soda、Deequ、dbt tests、DuckDB/pandas profiling ⚠
- **血缘**：OpenLineage/Marquez、W3C PROV-O ⚠
- **元数据注册**：ISO 11179 型 registry（如 Aristotle MDR）⚠
- **版本与评审**：Git + PR + CODEOWNERS（模型即代码的天然评审载体，契合 D13）

### 3.3 执行过程（12 步，含产出与责任）

| # | 步骤 | 产出 | 主责（R） | 批准（A） | 咨询（C） |
|---|---|---|---|---|---|
| 1 | 章程与范围（要哪些模型、记法、工具、标准、评审与批准步骤） | 建模计划 | Data Architect | CDO/治理委员会 | Data Modeler、业务 Owner |
| 2 | 双向收集：业务需求 + 数据现实 | 需求清单、画像报告 | Business Analyst | 业务 Owner | Data Steward、DBA |
| 3 | 主题域划分 | 主题域模型 | Data Architect | CDO | 业务 Steward |
| 4 | 业务过程清单 + Bus Matrix | bus matrix | Data Modeler | Data Architect | 业务 Owner、BI |
| 5 | 概念模型 + 用户走查 | CDM + 走查纪要 | Data Modeler | 业务 Owner | BA、Steward |
| 6 | 逻辑模型（属性、键、FD、规范化、一致性维度） | LDM | Data Modeler | Data Architect | Steward、DBA |
| 7 | 标准与码值挂接（数据元素注册、贯标） | 数据元素注册表、贯标报告 | Data Steward | 治理办公室 | Modeler |
| 8 | 责任与合规属性（owner/steward、权威源、CDE、分级、保留期） | 治理属性表 | Data Owner | CDO/安全合规 | Steward |
| 9 | 质量规则与 SLA 内建 | 可执行 DQ 规则 + 基线 | Data Quality Analyst | Data Owner | Modeler、工程 |
| 10 | 物理模型 + DDL + 原型装载验证 | PDM、DDL、验证报告 | Data Engineer/DBA | Data Architect | Modeler |
| 11 | 评审与打分（Scorecard + 整改闭环） | 评审纪要、打分表 | Data Architect | 治理委员会/PR 审批人 | 全体 |
| 12 | 发布、登记元数据与血缘、变更管理 | 版本、ChangeSet、影响分析 | Metadata Manager | Data Owner | Architect |

---

## 4. 第四步：怎么证明「做对了」——六大证明族

| 族 | 证明什么 | 可测判据 | 自动化程度 |
|---|---|---|---|
| **P1 覆盖性**（Complete） | 没有遗漏业务 | 业务过程覆盖率（bus matrix 每行都有对应 fact/entity）；**需求追溯矩阵**无孤儿（每条需求→至少一个模型元素，每个元素→至少一条需求或明确的通用性理由）；KPI 可算率（每个指标能落到 fact + dim + 粒度）；现有报表可支撑率 | **可自动**（需导入需求/KPI 清单） |
| **P2 语义一致性**（Consistent） | 同一个词只有一个意思 | 术语挂接率；同名同义/异名同义冲突数；**贯标率**（属性挂 Standard 比例）；码值来源唯一；跨层映射一致（Entity↔Table、Attribute↔Col、Metric↔Fact 列） | **可自动**（冲突检测需图谱） |
| **P3 结构正确性**（Correct） | 结构能被正确计算 | 范式证明（FD → 3NF/BCNF）；Kimball 四步合规（grain 声明且决定所用属性、维度一致、可加性声明、fact 类型正确）；Vault 规则（Hub 有 BK、Link ≥2 Hub、每 Hub/Link ≥1 Sat、无 Sat↔Sat、命名前缀、追加式演进）；键完整（无重复键/无环依赖） | **可自动**（v0.6 已覆盖大半） |
| **P4 可实现性**（Implementable） | 能在目标引擎跑出来 | DDL 在目标引擎**执行零报错**（DuckDB 内存自检已具备；Trino 用 golden file + 非法构造黑名单）；**典型查询集**（上卷/下钻/连接/时间过滤）可跑且返回预期形状；样例数据装载通过；性能预算（扫描行数/时延阈值） | **可自动** |
| **P5 质量可测性**（Testable） | 质量不是口号 | 每列 ≥1 条**可执行** DQ 规则（uniqueness/nullness/domain/FK 完整率）；规则基线可跑并给出通过率；CDE 有更严阈值；SLA/时效声明可验证 | **半自动**（规则自动，跑数需数据源） |
| **P6 治理合规性**（Governed） | 有人负责、可追溯、能过评估 | owner/steward 归属完整率 = 100%；权威源声明率；CDE 标识率；分级分类覆盖率；保留期声明率；**评审证据齐备**（Scorecard 分数、评审纪要、整改闭环）；版本与变更记录可追溯；可导出 DCMM「制度+执行+结果」证据三件套 | **半自动**（属性可自动，证据需人签核） |

### 4.1 Hoberman 十类 → 可自动化程度（指导 Agent 分工）

| Scorecard 类别 | 能否自动判 | govio-model 的做法 |
|---|---|---|
| Correctness | 大部分可（结构规则、键、引用完整性） | 规则引擎 |
| Completeness | 可（覆盖率、追溯矩阵、必填元数据） | 覆盖率模块 |
| Scheme（层次/主题域组织） | 部分可（分层归属、主题域完整性） | 规则 + 人复核 |
| Structure（键、范式、关系表达） | 可 | 规则引擎 |
| **Abstraction**（抽象是否恰当、是否过度/不足） | **不可自动** | Agent 出草案评分 + 证据，**人裁决** |
| Standards（命名、标准与码值遵循） | 可 | 规范包 + 贯标率 |
| **Readability**（图与命名可读性） | **不可自动** | Agent 建议（布局/命名），人裁决 |
| **Definitions**（定义是否清晰无歧义） | **不可自动**（可 LLM 辅助查歧义） | Agent 标疑点 + 业务确认 |
| Consistency（跨模型/跨层一致） | 可（映射与术语一致） | 规则引擎 + 图谱 |
| Data（类型、域、质量规则是否到位） | 可 | DQ 规则 + 类型检查 |

> 结论：**7/10 类可自动化，3 类必须人判**——这正好定义了 govio-model 的产品分工：机器做判定与证据，人做抽象与定义的裁决，Agent 做两者之间的翻译与追问。

### 4.2 修正后的需求（相对 v0.6 的增补清单）

**A. 新增一等 metadata 键（12 个）**
`owner` / `steward`（责任人）· `system_of_record`（权威源）· `business_process`（业务过程 ID）· `term_id` + `synonyms`（术语挂接与同义词，直接治 PD-3 那类问题）· `cde`（关键数据元素）· `sensitivity`（分级）· `retention`（保留期）· `dq_rules`（可执行质量规则引用）· `update_frequency` / `freshness_sla` · `requirement_refs`（需求追溯）· `definition`（唯一定义，ISO 11179-4 风格）· `lifecycle_state`（草稿/评审中/定稿/已发布/退役）

**B. 新增交付物（6 项）**
1. **主题域模型 + Bus Matrix**（业务过程 × 一致性维度）
2. **需求追溯矩阵**与覆盖率报告（P1）
3. **数据元素注册表**（ISO 11179 风格：DEC / value domain / representation / 命名规则）
4. **可执行 DQ 规则清单** + 基线报告（P5）
5. **ODCS v3.2 契约导出** 与 **Apache Ossie 语义模型导出**（集市层；不自造标准）
6. **治理证据包**（Scorecard 打分表、评审纪要、变更记录、DCMM「三件套」目录结构）

**C. 新增校验码组（5 组）**
`GV-`（治理属性缺失：owner/steward/权威源/CDE/分级/保留期）· `GL-`（术语与同义词：未挂术语、同名异义、异名同义）· `CV-`（覆盖：业务过程未建模、需求未落地、指标不可算）· `DQ-`（质量规则缺失或不可执行）· `SC-`（Scorecard 十类得分与阈值）

**D. 角色与评审机制**
模型元素上的 `owner`/`steward`/`approver`；PR 评审用 **CODEOWNERS** 强制对应 steward 审（与 D13 天然契合）；评审产出 Scorecard 分数与整改闭环，写进治理证据包。

**E. 北极星补充**
Phase 1 在「定稿模型一致性」之外加：**业务过程覆盖率、术语挂接率、owner 归属完整率**；Phase 2 加 **DQ 规则可执行率**、**契约/语义模型导出可用率**。

**F. 明确不做（新增边界）**
不做 MDM 运行时（黄金记录、匹配清洗、survivorship 执行）——只声明主数据域与规则；不做 DQ 执行引擎（只产出可执行规则，交给 govio/质量平台跑）；不做 BPM/流程建模（只消费业务流程清单）；不自造契约与语义标准（导出 ODCS / Ossie）；不做监管报送映射的具体实现（只承载 CDE 与报送需求追溯）。

**G. 建议的第一版分档（避免范围爆炸）**
- **必做**：治理属性键（owner/steward/权威源/定义/术语+同义词/lifecycle_state）、Bus Matrix 与覆盖率、Scorecard 可自动 7 类、治理证据包骨架、说明书新增各节
- **可延后（第二版）**：ODCS/Ossie 导出、DQ 规则执行与基线、分级分类与保留期全量、CDE 血缘联动
- 理由：必做项都是**文本与规则**（DSL metadata + 校验 + 文档），与第一版「说明书 + 校验」的形态同构；延后项都要跨系统执行或外部标准适配，属 Phase 2。

**H. 对 v0.6 规格的章节级影响**
§2 范围 +6 交付物与分档 · §4 metadata +12 键 · §5 lint +5 组码 · §8 说明书 8 节 → **12 节**（新增主题域与 bus matrix、追溯矩阵、数据元素注册、DQ 规则、治理属性、证据包） · §10 工程分解 +3 模块（`governance/`、`coverage/`、`contracts/`） · §11 北极星扩充 + 新接口 I4（DQ 规则供 govio 质量校验消费）、I5（Ossie 导出供 AI/BI 消费）

---

## 5. 角色澄清（谁在建模里干什么）

| 层 | 角色 | 在建模中的职责 | DAMA/DCMM 对应 |
|---|---|---|---|
| 决策 | **CDO / 数据治理委员会** | 批准建模计划与标准、裁决跨域冲突、验收证据 | Data Governance Council |
| 认责 | **Data Owner（业务）** | 对本域数据的定义、质量、分级、保留期**负责（Accountable）**；批准概念模型与定稿 | 数据 Owner |
| 定义 | **Business Data Steward** | 编写/维护定义、术语、码值、贯标；日常质量处置 | 数据管家（业务） |
| 设计 | **Data Architect** | 分层与主题域、跨域一致性、技术选型、评审主持 | 数据架构师 |
| 设计 | **Data Modeler** | 产出 CDM/LDM/PDM、bus matrix、Scorecard 自评 | 数据建模师 |
| 需求 | **Business Analyst** | 收集业务需求与数据现实、组织走查、维护追溯矩阵 | 业务分析 |
| 实现 | **Data Engineer / DBA / Data Custodian** | DDL 落地、性能与分布、装载与运维、技术保管 | 数据保管 |
| 质量 | **Data Quality Analyst** | 规则设计、基线与监控、问题闭环 | 数据质量管理员 |
| 元数据 | **Metadata Manager** | 注册、血缘、影响分析、目录发布 | 元数据管理员 |
| 合规 | **数据安全/隐私官、内审/合规、监管报送负责人** | 分级分类、脱敏、保留期、CDE 与报送追溯 | 数据安全管理员 ⚠ |
| 消费 | **BI/分析工程师、数据科学家、指标管理员** | 提出查询与口径需求、验证可算性、消费语义模型 | 指标 Owner ⚠ |

**关键澄清**：`Owner` 是**认责**（Accountable，业务侧，一个），`Steward` 是**执行定义与质量**（Responsible，可多个），`Custodian` 是**技术保管**（IT）。中国企业语境常把三者混为「数据负责人」，这是治理落不了地的常见根因——**govio-model 应把三者作为三个独立字段**，而不是一个 `owner`。

---

## 6. 需要你裁决的三件事（研究结论落到产品）

1. **范围分档**：按 §4.2-G 的「必做/可延后」切法（推荐），还是第一版就把 ODCS/Ossie 导出与 DQ 执行一起做？
2. **素材导入契约**：业务流程清单、术语表（含同义词）、指标/KPI 清单、owner-steward 归属表——这四份素材是否做成**标准导入模板**（CSV/YAML）作为第一版的输入前提？（专家做法是必须有；没有它们，覆盖率与术语挂接率无从计算）
3. **Scorecard 的角色**：作为**评审门槛**（未达阈值不得定稿，阈值可配）还是**参考评分**（只提示不阻塞）？

> 另有两处需在立项前核对标准原文：DCMM 最新版本（GB/T 36073-2018 与 2025 修订版的能力域数量在来源间不一致，一说八域一说九域）；Apache Ossie 规范版本（0.1.1 已发布 / 0.3.0.dev0 在途）与字段稳定性。
