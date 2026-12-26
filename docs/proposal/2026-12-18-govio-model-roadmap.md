# govio-model 实施路线图 v1.3（一期执行基线，2026-12-24 修订）

> 2026-12-18 · 起草：规格起草 · 状态：**owner 三轮裁决完毕（D23–D34 + 2026-12-24 D35–D38），一期范围按本文件重定基线**
> 配套：`2026-12-12-govio-model-spec.md`（**v1.1**，立项基线）、`2026-12-13-govio-model-check-catalog.md`（**检查清单 v1.1**，验收基线）
> **冲突处理**：spec 与 catalog **已于 2026-12-18 按本文件 §8 回改完毕（均升 v1.1）**，三份文档口径一致；本文件仍是一期排期与工程约定的执行入口。守护脚本：`scripts/check-docs.cjs`。
> **2026-12-24 修订（D35–D38）**（详见 §0.3）：**N3-004 放弃不做**、**CV-009 允许空主题域不做**、**DQ 质量规则不作检查约束（覆盖另行统计，§16）** → **有效设计约束检查 = 80 条 · 9 组**（原登记一期 93 条 = 80 设计约束 + 11 DQ 另行统计 + 2 放弃）；清单登记口径仍 141 / 93 / 48（catalog 与 `checks.default.yaml` 保留登记，引擎不注册 DQ/N3-004/CV-009）。
> 本版变更（v1.1）：二轮裁决 **D29–D34** —— **Star 档整组延后**（一期只做 3NF）、**规则集配置化**（`checks.yaml` 为码表单一真源，验收基线不再锁死条数）、试点划归二期、Trino 一期不出 `WITH`、**TDS 走「标准结构 + SQL 取数配置」中转**、DuckDB 自检进 CI。一期检查数 **121 → 93**、组数 **11 → 10**。
> 上版变更（v1.0）：首轮裁决 **D23–D28** —— 不做 git fork、码号以清单为权威、duckdb/trino 走 emit-from-model、画布一期只读、Data Vault 整档延后、外部输入统一降级契约。
> 取证沿用：`probes/dbml/`、`probes/dialects/`

---

## 0. 裁决台账（D23–D38，续 spec §0）

### 0.1 首轮（2026-12-18 上午，D23–D28）

| # | 裁决 | 影响面 |
|---|---|---|
| **D23** | **不做 git fork、不整仓复制代码**。参考 govio-map 的技术栈与工程约定**自建骨架**（Vite + React + @xyflow/react + zustand + ws 双端口 + esbuild server + tsx `verify:*` + node:test（2026-12-26 实际；原定 vitest）+ pi AgentSession），需要的模块（`secret-guard`/`permission-manager`/`prompt-injection`/会话持久化/bundle/share）**按需定点移植**，在其首次被需要的里程碑里做 | spec §10「fork 复用」段语义改为「定点移植」；`package.json` `type: module` |
| **D24** | **检查码编号以 check-catalog 为唯一权威**，spec §5.1 的代表码回改（已扫出 **15 处编号/标题冲突**，另 RV-001 仅措辞差异；明细见 §8.1）。后续需求变化允许重调，但必须走「码表单一真源」机制（§6.4） | spec §5.1、§9 R12；catalog 分节标题；夹具命名；`path:line:code:message` 导出格式 |
| **D25** | **duckdb 与 trino 均走 emit-from-model**（从物理 model 直接生成），**不改写 postgres 文本**。DBML 原生导出只用于 postgres / mysql / oracle | spec §7 duckdb 行「薄改写层」作废；`ddl/` 内部结构；A2 判据不变（更稳） |
| **D26** | **画布一期只做只读渲染 + 双向定位**（点节点跳 DSL 行、诊断钉到节点 = A5）。**不做画布 → DSL 写回**（含 metadata 级 patch，二期再评估） | spec §2.1 第 8 项、§10 `canvas/`；A1 字节稳定性风险显著下降 |
| **D27** | **Data Vault 整档延后二期**：设计规范、脚手架模板、`DV-` 组 16 条、`XS-002`（Hub BK 追源）全部延后 | spec D10/D22、§2.1 第 7 项、§5.1 DV 行、§8.3 A4、§11；catalog D 组与取舍表 |
| **D28** | **外部输入类检查统一降级契约**：凡需素材 / 图谱 / TDS 的检查一律 async + 结果缓存（标注拉取时间）+ **失败降 `unknown`，不抛、不重试、不阻断**（沿用 govio-map `server/caliber-check.ts` 纪律）。编辑时防抖（~300ms）**只跑 Tier-0**，全量检查只在保存 / 出说明书 / 定稿三个时机跑 | `semantics/` 引擎接口形状；catalog §0「执行时机」表；R17 |

### 0.2 二轮（2026-12-18 下午，D29–D34）

| # | 裁决 | 影响面 |
|---|---|---|
| **D29** | **Star 档整组延后二期 → 一期只做 3NF 一档**。连带延后：`ST-` 25 条、`CV-003`（指标可算，判据依赖 fact + 维度 + grain）、`CV-005/006`（一致性维度复用与列一致性）、Bus Matrix 的**一致性维度列**、说明书第 7 节**聚合契约**的实质内容、Star lowering。**metadata 键（`grain`/`fact_type`/`measure`/`additivity`/`hierarchy`/`scd`/`degenerate`/`junk`/`role`）一期仍进 JSON Schema 占位**，规则引擎不加载 → 二期不用改 schema 与既有模型文件 | spec D1/D1b（三档分层共存 → **一期一档**）、D10、D12（**V3 与 I1 整条价值线移二期**）、§2.1 第 4/7 项、§5.1 ST 行、§8.1 第 2/7 节、§8.3 A4/A7、§11；catalog C 组、CV-003/005/006、取舍表 |
| **D30** | **规则集配置化，验收基线不锁死条数**。产品级默认码表 `src/semantics/checks.default.yaml` 随工具发布（登记全部 141 条 + 阶段 + enabled）；工程级 `checks.yaml` 可覆盖 severity/enabled/参数阈值并追加企业自定义规则；引擎**按配置加载**，规则可增量补充而不改引擎代码。A4 判据改为**对配置中 enabled 的规则集合成立**（逐条 ≥1 用例、每个 enabled 组 ≥2 违例、正确样本零误报） | spec §8.3 A4；catalog 头部裁决记录；§6.4 码表单一真源与 D24 合并落地 |
| **D31** | **试点划归二期**（原 M8）。一期出口 = `verify:a1 … verify:a10` 全绿（按修订后判据），不含真实模型试点 | §3 里程碑表；spec §11 Phase 1/2 分界 |
| **D32** | **Trino 一期不出 `WITH (...)`**（连接器属性、分区/分桶表达留二期）；目标连接器（iceberg / hive / memory）在 M4 前定 | spec §7 trino 行、§12.1 |
| **D33** | **TDS 集成走「标准结构 + SQL 取数配置」中转**：`tds-source.yaml` 用配置定义 5 类实体（standard / term / rule / check_result / ticket）的**标准字段**，每类给一段只读 SELECT（或视图名）+ 字段映射 + 结构自检断言；TDS 侧表结构差异**由配置吸收，不进代码**。**文件级降级（R18）映射到同一标准结构**（CSV adapter），两条路共用全部下游逻辑 | spec §13.4、§9 R17/R18；`tds/` 模块结构 |
| **D34** | **DuckDB 内存自检进 CI**（A2 是硬判据）；CI 侧用 `@duckdb/node-api` 或 wasm，本机 v1.5.6 为参考实现 | spec §12.2 结案；CI 配置 |

### 0.3 三轮（2026-12-24，D35–D38）

| # | 裁决 | 影响面 |
|---|---|---|
| **D35** | **N3-004（重复组/多值列）放弃，本项目不做**（纯 DBML 看不到列内容，不做名单启发式） | 规则注册表/夹具/params 移除；`checks.default.yaml` 登记保留、计入未实现；§14 |
| **D36** | **CV-009（空主题域）允许空主题域存在，不做检查** | 规则与夹具移除；登记保留、计入未实现；§14 |
| **D37** | **质量规则覆盖另行统计，不作为模型设计时的约束条件**：DQ 组 11 条不进入检查引擎/findings/gate/Scorecard 设计分；保留 `dq_rules` / `freshness_sla` / `cde` 等 metadata 作为与数据库设计的关联；覆盖情况作为独立统计产物（§16） | `rules/dq.ts` 与 DQ 夹具移除；M2/M7 范围收窄；§16 |
| **D38** | **有效设计约束检查基线 = 80 条 · 9 组**：原登记一期 93 条 = 80 设计约束 + 11 DQ（另行统计）+ 2 放弃（N3-004/CV-009）；清单登记口径（catalog 141/93/48 与 `checks.default.yaml`）不变，验收判据按生效规则集浮动（D30） | §1.1 / §1.3 / §2 / §3 / §4；§14 / §15 |

---

## 1. 一期范围重定基线（D27 + D29 + D30 + D37 + D38）

### 1.1 检查条数

| 组 | 清单总数 | **一期** | 延后 | 说明 |
|---|---|---|---|---|
| CM 通用命名 | 9 | **9** | 0 | 3NF 主线，M2 |
| N3 3NF | 14 | **13** | 0 | **一期核心**，M2；N3-004 放弃（D35） |
| ST 星型 | 25 | **0** | 25 | **D29 整组延后** |
| DV Data Vault | 17 | **0** | 17 | **D27 整组延后** |
| XS 跨层映射 | 10 | **8** | 2 | XS-002 随 DV、XS-010 多工程；判据去星型化（O7/O8） |
| GV 治理责任 | 15 | **15** | 0 | M3 / M7 |
| GL 术语定义 | 11 | **11** | 0 | M3 / M7 |
| CV 覆盖追溯 | 9 | **5** | 3 | CV-003/005/006 随 Star 延后；CV-009 允许空主题域不做（D36） |
| DQ 质量与 TDS | 11 | **0** | 0 | **D37：不作设计检查约束，覆盖另行统计（11 条全部转统计，§16）** |
| RV 逆向证据 | 7 | **6** | 1 | RV-007 实库漂移二期；M6 |
| PH 物理方言 | 8 | **8** | 0 | 与 M4 同期 |
| SC 门槛评分 | 5 | **5** | 0 | M5；一期只出分不阻塞 |
| **合计** | **141** | **80** | **48** | 原登记一期 93 = **80 设计约束 + 11 DQ 另行统计 + 2 放弃**；延后明细：ST 25 + DV 17 + CV 3 + XS 2 + RV 1 |

> **D30 语义**：93 是「catalog/默认码表登记的一期条目数」，**不是实际生效的检查数**；D37/D38 后**生效设计约束 = 80 条 · 9 组**。规则可逐步补充（企业自定义规则同接口追加），A4 判据对**当时生效的设计约束集合**成立。

### 1.2 一期价值口径收窄（必须对外讲清）

| 价值 | 一期 | 说明 |
|---|---|---|
| **V1 可校验的共识**（主价值） | ✅ 完整 | 3NF 范式 + 治理属性 + 术语 + 覆盖率 + 说明书 + 证据包 |
| **V4 可追责的治理属性** | ✅ 完整 | owner/steward/custodian、权威源、CDE、分级、保留期、生命周期 |
| **V2 可生成的结构** | ✅ 3NF 部分 | 逆向 + 五方言 DDL（3NF 表结构） |
| **V3 可复算的聚合契约** | ⏸ **移二期** | `grain`/`additivity`/`hierarchy` 的**校验与说明书第 7 节**随 Star 延后；键位一期占位 |
| **I1 → caliber 新判据** | ⏸ **移二期** | 半可加度量跨维求和的判据依赖 Star 档 |

**一期北极星四项不变**：定稿模型一致性（error=0）· 业务过程覆盖率（口径改为「业务过程 × **实体/表**」）· 术语挂接率 · owner 归属完整率。

### 1.3 验收判据修订

- **A4**：**生效设计约束 9 组（CM/N3/XS/GV/GL/CV/RV/PH/SC）每组 ≥2 个违例样本全部命中预期 code**；正确样本零误报；**生效规则逐条 ≥1 用例**（D37/D38 后默认集合 = **80 条**，DQ 不纳入；判据随 `checks.yaml` 的生效集合浮动，D30）。
- **A7**：~~半可加度量 + 三层维度 → 第 7 节完整列出不可累加维度与上钻路径~~ → **随 Star 延后**；一期 A7 只保留**findings 导出 `path:line:code:message` PR 评论格式（golden file）**。
- **A1**：12 节齐 + 双跑字节一致，**不变**；第 7 节一期为**占位节**（标题 + 已声明键列表 + 「Star 档延后，二期填充」说明），算满足 12 节（O10）。
- **A2**：不变（duckdb 内存自检**进 CI**，D34；trino golden + 非法构造黑名单）。
- **A3 / A5 / A6 / A8 / A9 / A10**：不变。A9 的阻塞示例改为 3NF 侧（缺 owner、实体无声明键、缺权威源）。

---

## 2. 检查项分层：按「判这条需要什么输入」排期

**不按模块排、不按码组字母排，按输入依赖排。**

| 层 | 需要什么 | 检查（一期） | 条数 | 外部阻塞 |
|---|---|---|---|---|
| **Tier-0** | 只要 DSL + metadata schema（`needs: [dsl]`） | CM 9 · N3 13 · GV 12（除 007/008/014）· XS 7（001/004–009）· GL 6（001/002/003/004/008/010）· PH 6（001/002/005–008）· CV 1（004） | **54** | ❌ 无 |
| **Tier-1** | 四份素材模板 / 统计素材 | CV 4（001/002/007/008）· GV 2（008/014）· PH 2（003/004） | **8** | ❌ 无（模板自己发） |
| **Tier-2** | TDS 治理库 / govio 图谱 | GL 3（006/007/009）· XS 1（003）· GV 1（007） | **5** | ✅ 唯一外部依赖（DQ 覆盖统计另计，不占检查条数） |
| **Tier-3** | 逆向证据 / 全量汇总 / 需人或 LLM 参与 | RV 6 · SC 5 · GL 2（005/011，Agent 草案 + 人裁决） | **13** | 部分（govio-cli 已可用） |
| | | **合计（有效设计约束）** | **80** | |

> **DQ 组（D37）**：11 条质量规则不作设计检查约束，不进上述 80 条的 Tier 口径；其覆盖情况另行统计（§16）。

> **v1.1.1 修正（以 `checks.default.yaml` 的逐条 `needs` 为准）**：旧版按**码组**粗分得出 Tier-0 = 43，逐条分析后实为 **59**。差异来源：GL-001（未挂术语）、GV-001/002/003/005（缺 owner/steward/custodian/权威源）等**只看 DSL 键存不存在就能判**，并不需要素材；只有真正要与外部权威源**比对**的（GL-006/009、GV-007）才升 Tier-2。
> **Tier 判定规则**：一条检查的 Tier = **它需要的最高权限输入**（同时需 dsl 与 tds 就归 Tier-2）——因为执行时机与降级行为由最贵的那个输入决定。
> **Tier ≠ 里程碑**：Tier 按**输入依赖**分（决定何时能跑、缺输入时降什么），里程碑按**模块内聚**分（决定谁实现它）。两者正交，见 §3。

**结论**：**54/80 ≈ 68% 的生效设计约束在拿到任何素材、任何 TDS 账号之前就能做完并验收**（其中 PH 6 条虽属 Tier-0 输入，但要等 M4 的目标方言才落）。唯一的外部依赖只影响 **5 条** + 说明书第 10 节；质量规则覆盖另行统计（§16），不进检查依赖链。→ **TDS 相关集成做成旁路并行道（M7），永不进关键路径。**

---

## 3. 里程碑路线图

```
主脊（关键路径）
  M0 骨架护栏 → M1 DSL 内核 → M2 3NF 规则集 → M3 素材·覆盖·治理 → M5 说明书·门槛·Scorecard ⇒ 一期出口 verify:a1…a10
                                  │                                    ▲        ▲        ▲
并行道（不阻塞主脊）               ├─ M4 lowering + 五方言 DDL（emit）──┘        │        │
                                  │     （3NF；PH 8 条；DuckDB 自检进 CI）        │        │
  M1 ─────────────────────────────┼─ M7 TDS 只读集成（标准结构中转，旁路）───────┘        │
  M2 ─────────────────────────────┴─ M6 逆向 + 画布（只读/定位）+ Agent 技能 ─────────────┘

二期入口（D31）
  P2-0 试点（真实 3NF 贴源）→ P2-1 Star 整档 → P2-2 Data Vault 整档 → Scorecard 阈值门槛 / publish 图谱 / ODCS·Ossie / 漂移检测
```

| 里程碑 | 目标 | 主要内容 | 承接检查 | 出口判据 | 量级 | 依赖 |
|---|---|---|---|---|---|---|
| **M0 骨架护栏** | 空仓变成「能跑、能测、能证明确定性」的工程 | ✅ **已完成（2026-12-18，实测记录见 §11）**：锁 `@dbml/core@13.1.1`、A6 契约测试 27 条全绿 + 14 份 golden、双跑确定性 harness、`verify:*` 脚本链、样例工程目录与 `model.yaml` 约定、§8 文档冲突全部回改。**前端骨架（Vite/React/xyflow）与 TS 构建刻意未做**，见 §11.3 | — | `npm run verify` 全绿（catalog + a6 + determinism） | **S** | — |
| **M1 DSL 内核** | DSL 文本 ↔ model JSON 双向可信 | ✅ **主体完成（2026-12-18，实测记录见 §12）**。已落地：`dsl/` 单/多文件 parse（**`use * from` 闭包递归收集**）、`e.diags` → findings（F1）、**§4 全量 metadata 键注册表**（含 Star/Vault 键占位，未知键 warn）、**类型归一 pass**（R1）、**PositionIndex 位置旁路（F7，缺失型检查靠它定位）**、`checks.default.yaml` 141 条 + 加载器（D30，放宽必须留痕）、三主题域样例工程。**未做**：~~prettier 规范化~~（F8 证明不可行 → O13）、ChangeSet DSL diff（G2，M3 前补）、`secret-guard`/`prompt-injection` 定点移植（G4，M3 入口） | — | 三主题域样例可 parse；metadata round-trip 无损；诊断带 `path:line:col`；~~格式化字节稳定~~ → **导出物字节稳定（`verify:determinism`，源文本规范化转 O13）**；`checks.default.yaml` 可被引擎读取并列出 141 条 —— **已全部达成（除 O13）** | **M** | M0 |
| **M2 3NF 规则集**（主线） | **端到端竖切**：DSL → 引擎 → findings → PR 评论格式 | ✅ **已完成（2026-12-24，实测记录见 §14）**；规则引擎内核（三态、确定排序 severity→code→path→line、纯函数、**按 `checks.yaml` 加载**）；**Tier-0 非 PH 全量**；夹具语料库骨架 + 表驱动 runner（§5）；**默认企业规范包**（CM-003/004/007 的前缀/类型白名单/黑名单，否则无法测）；findings 导出 `path:line:code:message`。D35–D37 后交付 **30 条**（N3-004/CV-009/DQ 3 条不做） | **30**：CM 9 · N3 13 · XS 7 · CV 1 | 30 条各 ≥1 用例；CM/N3/XS 每组 ≥2 违例命中、正确样本零误报；A7 的 PR 评论格式 golden 绿（已达成） | **M** | M1 |
| **M3 素材·覆盖·治理** | 治理价值落地（V1/V4） | ⏸ **2026-12-25 owner 裁决：搁置待 M7 后处理**（分支 `chenxin.ma/m3-governance` / `095bad2` 已实现但**未合并**）。内容：`templates/`（T1–T4 JSON Schema、导入即校验、脏数据定位行列、ID 唯一性、多值分隔）；`coverage/`（**业务过程 × 实体/表矩阵**、四率、需求追溯、孤儿检测）；`governance/`（**domain 级继承** R14、CDE/分级/保留期、证据包三件套目录）；CODEOWNERS 由 T4 生成。**GL-006/009、GV-006/007 在本里程碑就实现**，按 D28 先用 stub adapter + 降 `unknown`，M7 接上真数据后自然生效 | **30**：GL 11 · GV 15 · CV 4 | **A8 绿**（四份脏样本各报出且定位行列；干净样本四率可算且数值正确）；GL/GV/CV 三组各 ≥2 违例 | **M** | M2 |
| **M4 lowering + 五方言 DDL** | 物理产出（V2） | ✅ **已完成（2026-12-25，实测记录见 §18）**；`lowering/`：**3NF 语义构件 → 物理表/列/约束**；`ddl/`：pg/mysql/oracle 走 DBML 原生，**duckdb 与 trino 走 emit-from-model（D25）**，共用降级 emitter 骨架；trino 逻辑约束清单（PK/FK/UNIQUE/ENUM 不丢，转说明书章节）；**不出 `WITH`（D32）**；**内存 DuckDB 自检进 CI（D34）** | **8**：PH 全组 | **A2 绿**（duckdb DDL 在内存 DuckDB 零报错；trino golden + 黑名单断言：无 PK/FK/ENUM/INDEX/nextval） | **M** | M2 |
| **M5 说明书·门槛·Scorecard** | **一期主产物**（D12） | ✅ **已完成（2026-12-24，实测记录见 §15）**；`docs/`：12 节渲染（Markdown 先行 → 自包含 HTML + Mermaid；第 2 节矩阵降维、**第 7 节占位**）；`scorecard/`：自动 7 类打分（3NF 侧码组）+ 人判 3 类（一期只记「未裁决」= SC-003 info）、分数持久化、**`pilot-log.jsonl` 追加**（为二期定阈值攒分布）；门槛：error>0 挡 `approved`、「仅参考」模式 + 留痕（SC-004）；unknown 汇总 → 人工确认清单 | **5**：SC 全组 | **A1 绿**（12 节齐 + 双跑字节一致）、**A9 绿**、**A10 绿**（已达成，自包含 HTML 留待后续） | **M** | M3 |
| **M6 逆向 + 画布 + Agent** | 把既成事实变成可讨论的文本（I3） | 逆向流水线（`observe info/load/explore` + `query` → 拼 CREATE TABLE → `importer.import()` → 类型归一 → 证据回填 → **提议区**；一期目标为**贴源 3NF**）；画布：**只读渲染 + 双向定位（D26）**、概念/逻辑/物理三视图（主题域视图 2026-12-25 裁决移除）、分层 + 分组折叠布局、矩阵视图；首启向导（模型来源 + 范式档位 + 素材导入）；`skills/govio-model`（DSL 书写规范、metadata 继承约定、**diags 回喂的校验-修正循环**、无证据不建构件 R9）；会话持久化 / bundle / 只读分享（定点移植） | **6**：RV 全组（除 RV-007） | **A3 绿**（`observe info` → 画布出节点、FK 基数 unknown、evidence 可见）、**A5 绿** | **L** | M2（只读渲染可在 M1 后先起） |
| **M7 TDS 只读集成**（旁路） | I4 前半：质量规则覆盖统计（另计）+ 影响分析数据源 | `tds/`：**`tds-source.yaml` 标准结构 + SQL 取数配置（D33）** → 结构自检 → 经 govio-cli 只读拉取 → **统一中间结构** → **质量规则覆盖统计（D37：独立统计产物，不作检查规则/不进 findings/gate/Scorecard）**；**CSV adapter** 映射到同一标准结构（R18 降级）；说明书第 10 节带覆盖统计与未关闭工单数；T2 从 TDS 自动预填；**只读，工具层禁 DML/DDL** | **1**：XS-003；另加质量规则覆盖统计（非检查） | XS-003 命中；覆盖统计清单可出；**直连不可用 → CSV 路走通，其余交付不受影响** | **M** | M1 + 外部（账号/网络） |
| **一期出口** | — | `verify:a1 … verify:a10` 全绿（按 §1.3 修订判据） | **80**（+11 DQ 另行统计 +2 放弃；登记口径 93） | **不含试点（D31）** | — | M2–M7 |

**量级判断**（1–2 人全职，仅供参考）：一期只剩 3NF 一档后，主脊 M0→M5 约 **6–9 周量级**（比 v1.0 的 8–12 周缩短约 25%）；M4/M6/M7 并行可压进同期。**M0/M1 跑通后按实测速度重估**，不要现在承诺日期。

---

## 4. 关键路径与并行纪律

- **关键路径**：M0 → M1 → M2 → M3 → M5。这五个决定一期何时能出说明书。
- **并行道**：M4（DDL）、M6（逆向/画布/Agent）、M7（TDS）。**只有 M7 有外部依赖**，且 D33 + R18 给了双路降级 → 任何情况下 M7 不得阻塞主脊。
- **竖切优先**：M2 必须是一条**端到端竖切**（DSL 文本 → 引擎 → findings → PR 评论格式），而不是「先把引擎写完整」。竖切跑通后，其余 58 条是**同形状重复**，可看板化按码号领取。
- **里程碑承接检查数（生效设计约束合计 = 80，+11 DQ 另行统计 +2 放弃；登记口径 93）**：M2 = **30**（CM 9 · N3 13 · XS 7 · CV 1）· M3 = **30**（GL 11 · GV 15 · CV 4）· M4 = **8**（PH）· M5 = **5**（SC）· M6 = **6**（RV）· M7 = **1**（XS-003）+ 质量规则覆盖统计。
- **里程碑按模块内聚分，Tier 按输入依赖分，两者正交**（§2）：一条需 TDS 的规则（如 GL-006）可以在 M3 就用 stub adapter 实现并测完，M7 只负责接上真数据 → **M7 不是任何规则的前置，只是让它们真正咬合**。
- **画布不早于 model JSON**：M6 的只读渲染可在 M1 后立即起，但双向定位依赖 token 行列，必须等 M1 的 model JSON 定型。
- **Star 延后不等于键位延后**：`grain`/`additivity`/`hierarchy` 等键一期就进 schema（D29），二期开规则即可，避免既有模型文件返工。

---

## 5. 夹具语料库：A4 的真实瓶颈，当一等交付物做

一期实际体量 ≈ **80 份违例夹具 + ≥12 份正确样本 ≈ 92 份夹具 / 130–180 个断言点**（D30 后随生效集合浮动；DQ 覆盖统计不计入本项）。

- **结构**：`tests/fixtures/<组>/<码>/{bad,good}.dbml` + `expected.json`（findings 列表），一个**表驱动 runner** 吃掉全部；runner 从 `checks.default.yaml` 反查「enabled 但未建夹具」的码号并**失败**（防止规则悄悄无用例）。
- **节奏**：每条检查 = **一个规则函数 + 一条配置登记 + 一对夹具**，同 PR 提交；不允许「先写规则后补测试」。
- **一份夹具三用**：① A4 验收；② **A6 的 DBML 版本回归**（R4：上游 churn 快，锁版本 + 夹具即回归网）；③ 说明书/画布的 demo 语料 + Agent few-shot。
- ⚠️ **禁止 Agent 既生成夹具又生成 expected**（A4 会变自证）。Agent 可起草夹具 DSL，**expected 必须人过一遍**。
- **正确样本比违例样本更贵**：零误报是硬判据。一期没有试点（D31），正确样本先用**手工构造的合规 3NF 模型**（贴源层典型形态：业务库表 + 主外键 + 码值列），二期试点后再用真实脱敏片段替换。
- **前置**：CM-003/004/007 依赖「企业规范包」（命名前缀、类型白名单、黑名单、单复数与大小写风格），**M2 之前必须先有一份默认规范包**。

---

## 6. 工程约定（把裁决变成可执行规则）

### 6.1 工程目录

```
models/<domain>/<layer>.dbml     # DSL 真源，Git 可 diff（一期 layer 以 source 为主，见 O7）
model.yaml                       # 版本 / 范式档位（一期恒为 3nf）/ 输入指纹
checks.yaml                      # 工程级规则覆盖与自定义（D30，可选，缺省用产品默认码表）
tds-source.yaml                  # TDS 标准结构 + SQL 取数配置（D33，可选，缺省走 CSV adapter）
scorecard.yaml                   # 阈值（一期不启用，仅持久化）
materials/{processes,terms,metrics,stewards}.csv   # 四份素材（T1–T4）
evidence/{00-制度,10-执行,20-结果}/                # 治理证据包
.github/CODEOWNERS               # 由 T4 生成
tests/fixtures/<组>/<码>/         # 夹具语料库
```

### 6.2 确定性纪律（A1 的地基，事后补不了）

- 管线内**禁** `Date.now()` / `Math.random()` / 未排序的 Map·Set 迭代；时间戳只允许出现在**显式标注的指纹与拉取时间**字段。
- 全局排序键固定：**severity → code → path → line → column**。
- prettier 规范化 + 版本锁定；导出器纯函数化。
- CI 每次跑「同输入导出两次 → 字节 diff 必须为空」。

### 6.3 验收即脚本：`verify:a1 … verify:a10`

沿用 govio-map 的 `verify:*` 纪律（该仓已有 12 个 verify 脚本 + vitest 的成熟范式），把 A1–A10 逐条做成可独立执行、可 CI 的脚本，`npm run verify` 串起来。**一期出口 = `npm run verify` 全绿**，不接受「手工点过」。另加两个守护脚本：`verify:catalog`（§6.4 码表不漂移）、`verify:determinism`（§6.2 双跑）。

### 6.4 规则配置化与码表单一真源（D24 + D30）

**两层配置**：

| 层 | 文件 | 内容 | 谁能改 |
|---|---|---|---|
| 产品默认 | `src/semantics/checks.default.yaml` | 全部 141 条：code / 组 / 标题 / 判据摘要 / 默认 severity / 自动性 / **阶段（phase1/phase2）** / enabled / 参数默认值 / Hoberman 映射 | 随版本发布，改动走 PR |
| 工程覆盖 | `checks.yaml`（模型工程内） | 覆盖 severity / enabled / 参数阈值；追加企业自定义规则（同接口） | 企业 steward；**覆盖必须留痕** |

**规则条目形状（示意）**：

```yaml
- code: N3-005
  group: N3
  title: FK 悬空
  criterion: 引用的表/列不存在
  severity: error          # error | warn | info
  auto: true               # false = Agent 草案 + 人裁决
  phase: 1                 # 1 = 一期 enabled，2 = 延后
  enabled: true
  params: {}
  hoberman: [Correctness, Structure]
  needs: [dsl]             # dsl | materials | tds | graph | reverse → 决定 Tier 与执行时机
  fixture: tests/fixtures/N3/N3-005
```

**预留接口**：引擎只认 `RuleDefinition` 接口 + `code → 纯函数` 注册表；`needs` 字段决定它属于哪一 Tier、在哪个时机跑（§6.5）。**新增规则 = 加一条 yaml + 一个纯函数 + 一对夹具，不改引擎。**

**覆盖纪律**：把 error 降为 warn / 关闭某条规则，必须写 `reason` 与 `approved_by`，引擎出一条 SC-004 类 info 留痕；说明书第 11 节**同时报「默认 severity」与「覆盖后 severity」两个口径**，避免门槛被悄悄放宽（R13）。

**守漂移**：`verify:catalog` 比对「`checks.default.yaml` ↔ check-catalog.md ↔ spec §5.1 ↔ 夹具目录名 ↔ enabled 集合的用例覆盖」，任一处出现未知码号、标题不一致或 enabled 无夹具即失败。这样「需求变化 → 重调对齐」的成本从「全文档人工搜替」降到「改一行 + 跑 verify」。

### 6.5 外部输入降级契约（D28）

| 时机 | 跑什么 | 外部失败时 |
|---|---|---|
| 编辑（防抖 ~300ms） | **只跑 `needs: [dsl]`**（Tier-0，同步、无 IO） | 不涉及 |
| 保存 / 出说明书前 | 全量（Tier-0/1/2/3） | 素材缺 → 相关判据 `unknown`；TDS 不可达 → 结构自检失败即降 `unknown` 并提示 |
| 定稿（`lifecycle_state → approved`） | 全量 + SC 门槛 | 同上；**`unknown` 不阻塞**，进人工确认清单 |

规则：**外部查询一律 async + 缓存（带拉取时间，证据可复现）+ 失败返回 `unknown`，不抛、不重试、不阻断编辑循环。**

### 6.6 TDS 标准结构中转（D33）

```yaml
# tds-source.yaml —— 定义标准结构 + 取数配置；TDS 表结构差异全部吸收在这里
version: 1
source: { datasource: tds-governance, mode: readonly, row_limit: 50000, timeout_ms: 30000 }
entities:
  standard:                       # 标准清单 → 预填素材 T2、供 GL-006/009、XS-003
    sql: SELECT std_id, std_name, definition, code_values, version, status FROM t_std_main
    map: { standard_id: std_id, name: std_name, definition: definition,
           allowed_values: code_values, rev: version, state: status }
    selfcheck: [std_id, definition]        # 启动时断言这些字段存在，否则整体降 unknown
  rule:                           # 已建质量规则 → 质量规则覆盖统计（D37：另行统计，不作检查规则/findings）
    sql: SELECT rule_id, table_name, column_name, rule_type, threshold, enabled FROM t_dq_rule
    map: { rule_id: rule_id, table: table_name, column: column_name,
           type: rule_type, threshold: threshold, active: enabled }
    selfcheck: [rule_id, rule_type]
  check_result: { sql: ..., map: ..., selfcheck: [...] }   # 合格率 → 说明书第 10 节覆盖统计（非检查）
  ticket:       { sql: ..., map: ..., selfcheck: [...] }   # 工单号/责任人/关闭时间 → 追溯链
```

- **标准结构（canonical shape）只有 5 类实体**：`standard / term / rule / check_result / ticket`；下游（覆盖统计、drift 比对、说明书第 10 节）**只认标准结构，不认 TDS 表名**。
- **D37（2026-12-24）**：`rule` / `check_result` 的产物是**质量规则覆盖统计（另行统计）**，不生成检查 findings、不进 gate/Scorecard 设计分；模型设计仍不强依赖 TDS 可达。
- **两个 adapter 喂同一结构**：① SQL adapter（经 govio-cli 只读数据源，凭据不进 Node 进程）；② **CSV adapter**（R18 降级：人工从 TDS 导出文件）→ 降级时**功能不减，只多一步人工**。
- **自检**：启动跑 `selfcheck` 断言（表与关键字段存在）；失败 → 该实体整体降 `unknown` + 提示，不抛错（D28）。
- **只读硬约束**：仅 SELECT；行数上限、超时、分页/按 domain 增量（R17）；结果缓存并标注拉取时间。

### 6.7 技术栈基线（D23）

- Node + TypeScript + **ESM**（`package.json` `type: module`）。
- 前端：Vite + React + @xyflow/react + zustand + CodeMirror（DSL 编辑）+ dagre（分层布局）。
- 后端：ws 双端口 + esbuild 打包 server + `npx` 分发；pi AgentSession + 技能过滤 + 扩展机制。
- 建模内核：`@dbml/core`（**锁 13.1.1**，A6 守）；`node-sql-parser` **只用于解析参考，不用于 trino 生成**（R6）；配置读取用 `yaml`。
- 测试：vitest + tsx verify 脚本；**DuckDB 自检进 CI**（`@duckdb/node-api` 或 wasm，D34）。
- 安全件：定点移植 `secret-guard` / `permission-manager` / `prompt-injection`；**凭据只在 govio-cli 侧**。

---

## 7. 裁剪线（被压期时按此顺序砍）

**已砍**（本轮裁决）：Data Vault 整档（D27）、Star 整档（D29）、画布写回（D26）、试点移二期（D31）。

**不可砍**（砍了一期就不成立）：
1. 确定性 + 三态纪律（架构性，事后补不了）
2. `checks.yaml` 配置化与 metadata JSON Schema（含 Star/Vault 键占位）——**这是「规则可逐步补充」的地基**
3. **3NF 主线检查（CM + N3）与素材导入**
4. **说明书 12 节**（D12 主产物 = 说明书 + 校验报告）
5. 门槛：error 级 findings = 0 挡定稿
6. pg/mysql/oracle DDL（DBML 白送）+ DuckDB 内存自检

**可砍 / 可降级**（按砍的先后）：
| 顺序 | 项 | 降级形态 | 需改验收吗 |
|---|---|---|---|
| 1 | 自包含 HTML + Mermaid | 只出 Markdown | 否（A1 只要求 12 节 + 字节一致） |
| 2 | Scorecard 人判 3 类的 Agent 草案 | 直接记「未裁决」进人工清单（一期本就是 info） | 否 |
| 3 | ChangeSet（DSL diff） | 退到 git diff + findings 列表（GV-013 判据随之降级） | 轻改 |
| 4 | 矩阵视图（画布） | 说明书第 2 节表格照出，画布视图延后 | 否 |
| 5 | XS 组 8 条 | 若一期模型只有单层（O7），XS 无咬合面 → 整组延后 | **要**（组数 10→9、条数 93→85） |
| 6 | trino DDL | 只出「逻辑约束清单」 | **要**（A2 的 trino 黑名单断言作废） |
| 7 | M7 TDS 集成 | 走 CSV adapter（R18） | 否（判据不变，只多一步人工） |

**零成本的高价值加法**：M5 起把每次运行的 Scorecard 分数 + 四率追加到 `pilot-log.jsonl`。二期启用阈值与试点（D31）所需的数据就这么攒下来。

---

## 8. 需同步修订的文档（回改清单）

> **执行状态（2026-12-18）：✅ 已全部回改完毕**。spec 升 **v1.1**、check-catalog 升 **v1.1**、value-positioning 已标注时点、index.md 已同步；下表「现状」列保留作为**修订前记录**（便于回溯）。
> 守护：`node scripts/check-docs.cjs`（`verify:catalog` 的前身）——校验清单 141/93/48 的行数与延后分布、spec §5.1 代表码与清单一致、陈旧表述不回流、四份文档基线数字同步、引用文件可解析。
> **尚未处理**：两篇播客稿（#5/#6）仍含「三档范式 / duckdb 薄改写 / 星型举例」等 v1.0 口径——按 O11 默认，**对外使用前再校订**。

### 8.1 spec（`2026-12-12-govio-model-spec.md`）——✅ 已执行（升 v1.1）

| 位置 | 现状 | 应改为 |
|---|---|---|
| §0 台账 | 到 D22 | **新增 D23–D34**（本文件 §0） |
| §0 D1/D1b | 三档规范约束、分层共存 | **一期只做 3NF 一档**；三档共存为二/三期目标（D27/D29） |
| §0 D10 | 三档都校验；lowering 先 3NF + Star | **一期只校验 3NF**；lowering 只做 3NF；Star 与 Vault 整档延后 |
| §0 D12 | 主价值 = 治理合约层 | 补注：**一期 V3（聚合契约）与 I1（caliber 判据）随 Star 移二期** |
| §0 D22 | 一期 138 条一次做完 | **一期 = `checks.yaml` 中 enabled 集合（默认 93 条 · 10 组）**，规则可增量补充（D30） |
| §2.1 第 4 项 | 主题域模型 + Bus Matrix（业务过程 × 一致性维度） | **业务过程 × 实体/表**矩阵；一致性维度检测（含重复建设提示）随 Star 延后 |
| §2.1 第 7 项 | lowering：3NF 与 Star；Vault 脚手架 | **只做 3NF**；Star lowering 与 Vault 脚手架均延后 |
| §2.1 第 8 项 | 画布四视图 + **编辑写回 DSL** | 四视图**只读渲染 + 双向定位**（写回延后，D26） |
| §2.2 可延后 | — | 增列：**Star 整档（ST 25 + CV-003/005/006 + Bus Matrix 一致性维度 + 聚合契约 + Star lowering）**、Data Vault 整档、画布写回 |
| §5.1 码表 | **与 catalog 冲突 15 处** | 按 catalog 回改：`ST-010/011/012/020/021/022` 错位、`ST-030/031` 不存在（应为 `ST-016/019`）、`DV-002/010/011` 错位、`DV-020` 应为 `DV-014`、`N3-010/011` 错位（FK 悬空=N3-005、循环依赖=N3-007）、`XS-003` 标题；**ST/DV 两组整体标注延后** |
| §7 方言矩阵 | duckdb = postgres 输出 + **薄改写层** | duckdb = **emit-from-model**（D25）；trino 一期不出 `WITH`（D32）；DuckDB 自检**进 CI**（D34） |
| §8.1 第 2 节 | Bus Matrix（业务过程 × 一致性维度） | 业务过程 × 实体/表；一致性维度列标「二期」 |
| §8.1 第 7 节 | 聚合契约（V3） | **一期占位节**（标题 + 已声明键 + 延后说明） |
| §8.3 A4 | 12 组 ≥24 违例、138 条逐条 | **10 组 ≥20 违例、enabled 规则逐条（默认 93）**（D30） |
| §8.3 A7 | 聚合契约可导出 + findings PR 格式 | **只留 findings PR 格式**；聚合契约半条随 Star 延后 |
| §9 R12 | 异名同义 = `GL-004` | 应为 **`GL-005`** |
| §9 R8 | Vault 在 Node 无现成实现 | 降为**二期风险**（D27） |
| §10 模块表 | `lowering/` 含 Star 与 Vault 脚手架；`canvas/` 含写回；`semantics/` 规则集写死 | lowering 只 3NF；canvas 只读 + 定位；**`semantics/` 增「码表配置加载器 + `RuleDefinition` 接口」**；**新增 `tds/` 的标准结构与双 adapter 说明（D33）** |
| §10 fork 复用段 | 「fork 复用（govio-map）」 | 改「**定点移植**（D23）：不整仓复制」 |
| §11 Phase 1 | 138 条；含 Star/Vault 校验 | **93 条 · 10 组 · 3NF 一档**；北极星「业务过程覆盖率」口径改「× 实体/表」 |
| §11 Phase 2 | 阈值门槛 + publish + caliber + TDS 写侧 + ODCS/Ossie + 漂移 | **前置增列：试点（D31）→ Star 整档 → Data Vault 整档**，再接原二期项（caliber I1 依赖 Star，顺序不可颠倒） |
| §12.1 / §12.2 | Trino 连接器、DuckDB 自检是否进 CI 待定 | **§12.2 结案（进 CI，D34）**；§12.1 仍待 M4 前定 |
| 头部引用 | `2026-12-12-govio-model-kickoff-brief.html`、`memory/govio-model.md` | **仓内不存在** → 补文件或删引用 |

### 8.2 catalog（`2026-12-13-govio-model-check-catalog.md`）——✅ 已执行（升 v1.1，ST/DV 逐条标 ⏸）

| 位置 | 现状 | 应改为 |
|---|---|---|
| 头部裁决记录 | ③ 一期 138 条一次做完 | 追加 **2026-12-18 两轮裁决（D27/D29/D30）**：DV 与 Star 整组延后、CV-003/005/006 延后、一期 **93 条 · 10 组**、基线随 `checks.yaml` enabled 集合浮动 |
| B 节标题 | N3「14 条，**一期 13 条**」 | 一期 **14** 条（取舍表本就是 14/14/0，标题陈旧） |
| K 节标题 | PH「8 条，**一期 7 条**」 | 一期 **8** 条（同上） |
| C 节（ST） | 全一期 | **整组延后二期**（D29），逐条标 ⏸ |
| D 节（DV） | 一期 16 条 | **整组延后二期**（D27），逐条标 ⏸ |
| E 节 XS-002 | 一期 | **延后**（依赖 Hub BK）；XS-001/008 判据**去星型化**（一致性维度 → 共享实体） |
| H 节 CV-003/005/006 | 全一期 | **延后**（判据依赖 fact / 维度 / grain）；CV-001/008 判据改「实体/表」口径 |
| 取舍表 | 合计 141 / 一期 138 / 延后 3 | **合计 141 / 一期 93 / 延后 48** |
| §0 执行时机表 | 编辑时跑「语法 + CM + 结构类」 | 明确为 **`needs: [dsl]`（Tier-0，43 条）**，并写入 D28 降级契约 |
| §0 门槛 | — | 补 **D30**：severity/enabled 可被工程级 `checks.yaml` 覆盖，覆盖须留痕并双口径呈报 |

### 8.3 其他

- `index.md`：✅ 已同步（文档清单第 7 行、⚠ 基线提示、`关键决策增补` D23–D34、#1/#2/#3 版本标注）。
- `2026-12-12-govio-model-value-positioning.md`：✅ 已标注 V3 / I1 **二期兑现**（D29）。
- 播客稿两篇（#5/#6）：⏸ **未改**，若对外使用需按「一期只做 3NF、duckdb/trino 走 emit-from-model」口径校订（O11）。

---

## 9. 待确认（不阻塞 M0 / M1）

| # | 问题 | 我的默认排法 |
|---|---|---|
| **O7** | 一期只有 3NF 一档，`layer` 是否仍保留 `source` / `mart` 两层？ | **保留**：3NF 贴源 → 3NF 汇总/集市层是合法分层，XS 组（8 条）因此有咬合面；若试点前发现真实模型只有单层，XS 平凡通过 → 触发 §7 第 5 行的裁剪 |
| **O8** | XS-001/008、CV-001/008 的判据**去星型化**（一致性维度 → 共享实体、维度 → 实体/表）是否接受？ | 按接受排；否则这 4 条也要延后（一期 → 89 条） |
| **O9** | 工程级 `checks.yaml` 是否允许把 error 降为 warn / 关闭规则？ | **允许但必须留痕**（`reason` + `approved_by` + SC-004 类 info），且说明书第 11 节**双口径呈报**（默认 severity / 覆盖后 severity），门槛按覆盖后算（R13） |
| **O10** | 说明书第 7 节（聚合契约）一期为**占位节**，是否算满足 A1 的「12 节」？ | 按**算**排（标题 + 已声明键列表 + 延后说明 + 指向 unknown 清单） |
| **O11** | 一期价值口径收窄（V3 / I1 移二期）是否需要同步更新定位文档与两篇播客稿？ | 建议**定位文档必改**（§8.3），播客稿按对外使用时点再校订 |
| **O12** | 配置文件格式最终选 **YAML**（与 `model.yaml`/`scorecard.yaml`/`tds-source.yaml` 一致，人可读写、支持注释）；是否接受？ | ✅ **已落地**：`checks.default.yaml` / `model.yaml` 均为 YAML（解析用 `yaml` 包）；改 TOML/JSON 只影响解析器一行 |
| **O13** | **源 DSL 文本的 canonical 化怎么做（F8）**？prettier 无 DBML 解析器；`export(db,'dbml')` 实测会**丢掉全部 `//` 注释**、给标识符加引号、并把治理 metadata 挑到尾部 `Metadata Table` 块 → **不能用作规范化器**（会毁掉真源可读性与 git diff，违 D3） | 建议：**一期不做源文本 formatter**。A1 的「字节一致」指**导出物**（说明书/DDL），已由 `verify:determinism` 保证；源文本靠书写规范 + Agent 技能约束（M6）。若确需 formatter，得自写一个**保留注释的行向格式化器**（约 1–2 天，M6 可选项） |
| **O14** | **项目级键放哪（F5）**：DBML 的 `Project` 块拒绝自定义属性（code 3006），也无文件级属性语法 → `paradigm` / `lifecycle_state` / 工程级 `owner`·`steward`·`custodian`·`system_of_record` 已定在 **`model.yaml`**（样例已这么写）。是否认可？ | 按 `model.yaml` 排。代价：项目级属性不在 .dbml 里；但 `model.yaml` 同样是文本，仍可 diff/PR/评审，不影响 D3（模型文本为真源） |
| **O15** | **CM-005（同名不同义）判据收窄**：清单原文是「不同 domain 下同名表/列但 `definition`/`term_id` 不同」→ error。实测发现按字面实现会把**已经正确消歧的模型**也判错：`customer.code`（term_id=T_CUST_CODE）与 `product_category.code`（term_id=T_CAT_CODE）含义确实不同，但**两侧各自挂了 term_id，术语挂接率不会失真** —— 这种情形报 error，会让任何真实模型的 `name`/`code`/`id` 列全部报错，规则会被客户第一时间关掉。已改为：① 必须**跨 domain**；② 两侧都有且各不相同的 term_id → **降 info**；③ 定义不同且**至少一侧无 term_id 可消歧** → 仍为 error | ✅ **owner 2026-12-25 追认收窄版**；**表级也按同三条对齐**（跨 domain + 双 term_id 降 info + 否则 error，测试钉住） |

---

## 10. 看板与推进建议

- **一条竖切打通再横向铺**：M2 的 35 条打完，剩下 58 条是同形状工作，可多人/多 Agent 并行按码号领取（每条 = 规则函数 + 配置登记 + 一对夹具，三件同 PR）。
- **每个里程碑的出口判据都是可执行脚本**（§6.3），不做「口头完成」。
- **里程碑完成即回写文档**：§8 的回改清单在 M0 一次做完；之后每有裁决变更，**先改 `checks.default.yaml`（§6.4）再改文档**，`verify:catalog` 守漂移。
- **风险看板**（沿用 spec §9，按新基线重排）：R4（DBML churn，M0 就锁）· R1（类型归一，M1）· R11（素材质量，M3）· R17/R18（TDS，M7 旁路，D33 已给双路）· R10（数百表渲染性能，M6）· R13（门槛被放宽，D30 双口径呈报）；**R7（FD 无处获得）仍是 N3-002/003 的主要 unknown 来源**，一期靠声明式录入，二期由 `observe explore` 增强供给；**R8（Vault）随 D27 降为二期风险**。
- **二期入口顺序不可颠倒**：试点（D31）→ Star 整档 → caliber 消费可加性（I1）→ Scorecard 阈值门槛 → Data Vault 整档。I1 依赖 Star 的 `additivity`/`hierarchy` 校验先落地。

---

## 11. M0 实测记录（2026-12-18 完成）

### 11.1 出口判据达成情况

| 判据 | 状态 | 证据 |
|---|---|---|
| `npm run verify` 可跑 | ✅ | 链 = `verify:catalog` + `verify:a6` + `verify:determinism`，全绿 |
| A6 契约测试全绿 | ✅ | **27 条断言**（超出原计划 6 条），10 个 describe 块，14 份 golden 快照 |
| 双跑 diff 为空 | ✅ | 1 个模型文件 × 4 种导出（json/pg/mysql/oracle）× 5 轮 = 20 次比对，117ms，字节全一致 |
| 工程目录与 `model.yaml` 约定落定 | ✅ | `models/crm/{source.dbml,model.yaml}`（3NF 贴源样例，3 表，含一处传递依赖供 N3-003 判定） |
| §8 文档冲突全部回改 | ✅ | spec / catalog 升 v1.1，`verify:catalog` 守漂移 |

### 11.2 实测抓到的 4 条契约事实（**已回写 spec**，并各有一条契约测试钉住）

| # | 实测事实（@dbml/core 13.1.1） | 与规格原文的差异 | 影响 | 钉在哪 |
|---|---|---|---|---|
| **F1** | `e.diags[]` 形状 = `{message, code, filepath, location:{start:{line,column}, end:{line,column}}}`；**行列嵌在 `location` 下**，且 **`e.message` 为 `undefined`** | spec §3 原写「`e.diags`（message/code/filepath/**line/column**）」——平铺是错的 | findings 的 `path:line:code:message`（A7）、画布诊断钉节点（A5）、Agent 校验-修正循环全部要按嵌套取；任何 `e.message` 兜底都会拿到 `undefined` | `A6-4` + `golden/diags.json` |
| **F2** | 自定义属性**只接受 string / number / bool**；数组字面量 `["a","b"]` 与裸标识符 `owner: zhang` **均报 `code 3076`** | spec §4 把 `synonyms`/`hierarchy`/`dependencies`/`not_additive_over` 写成「列表」，未说编码方式 | **M1 的 metadata JSON Schema 必须按字符串编码设计**；已定编码约定表（逗号 / `>` / JSON 串）并写入 spec §4 | `A6-7` |
| **F3** | `parse(string)` 的 `token.filepath` **一律为 `/main.dbml`**；只有 `setDbmlSource(path,text)` + `parseDbmlProject(path)` 才给真实路径 | 规格未区分两种解析入口 | **架构级**：`dsl/` 封装必须走 `parseDbmlProject`，否则所有 findings 指向假路径，A5/A7 静默失效（能跑通、但路径全错） | `A6-1`（含一条专测对比两种入口） |
| **F4** | DDL 导出时**只有原生 `note` 会进 `COMMENT`**；自定义 metadata（如 `definition`）**完全不出现** | 规格未提；§8.1 第 3 节要求说明书带 `definition`，但没人保证它落库 | **M4 的 `ddl/` 必须显式把 `definition`（及企业选定键）映射为 `note`**，否则「说明书里有定义、库里无注释」，治理信息在物理层丢失 | `A6-2` + `golden/note-vs-metadata-mysql.sql` |

另复核确认了 3 条既有风险记录仍然成立：**R1**（round-trip 后类型被加引号 `"VARCHAR(32)"`，归一 pass 不可省，`A6-6`）、**R2**（`TableGroup` 只接受列表形式，`tables: [...]` 报 diags，`A6-8`）、**D8**（逆向 FK 得到 `Ref:"a"."id" ?<? "b"."a_id"`，基数标记 `?<?` 即 unknown，`A6-3`）。

### 11.3 两处刻意偏离 M0 原定义（**需 owner 确认**）

| # | M0 原定内容 | 实际做法 | 理由 |
|---|---|---|---|
| **P1** | 自建骨架：**Vite + React + @xyflow/react + zustand + eslint + vitest + tsx**，双端口 server 起壳 | **未做**。只建了 ESM + `node:test`，零运行时依赖（仅 `@dbml/core`） | 前端骨架此刻**没有任何东西可渲染**：model JSON 的形状要等 M1 才定型，画布要等 M6。现在装 ~200MB 依赖搭出的壳，M1 之后大概率重写。**M0 的三条出口判据不依赖它**。→ 建议把前端骨架挪到 **M6 入口**（画布开工时），server 起壳挪到 **M1**（`dsl/` 需要一个宿主进程） |
| **P2** | TypeScript 构建 | **未做**，A6 测试用 `.mjs` | 同上：TS 的价值在 M1 的 `dsl/` 类型定义上，M0 无类型可定义。**建议 M1 入口第一件事就是 `tsconfig` + TS 化**，届时 `.mjs` 契约测试可原样保留（`node --test` 对 `.mjs`/`.ts` 都能跑）或一并 TS 化 |

> 这两处偏离**不影响 M0 出口判据成立**，但改变了 M1/M6 的入口内容。若 owner 要求 M0 就把骨架立起来，代价是约 1 天 + 一次可预期的重写。

### 11.4 产物清单

```
package.json                      # type: module；verify 链；@dbml/core 精确锁 13.1.1
models/crm/source.dbml            # 3NF 样例工程（3 表，A6 与确定性 harness 的输入，兼 demo 语料）
models/crm/model.yaml             # 工程清单：paradigm/inputs/gate/checks 约定（§6.1）
tests/contracts/dbml-core.test.mjs  # A6：27 条断言，9 组契约
tests/contracts/golden.mjs        # golden 工具（UPDATE_GOLDEN=1 重生成；CRLF 归一）
tests/contracts/golden/*          # 14 份快照（3 方言 DDL、逆向、diags、metadata、refs…）
scripts/verify-determinism.mjs    # A1 判据的一半：双跑字节比对
scripts/check-docs.cjs            # verify:catalog：清单 141/93/48、码号一致、表格形状、引用可解析
scripts/golden-update.mjs         # 跨平台重生成 golden（免 cross-env）
scripts/probe-shapes.mjs          # 一次性实测脚本（golden 的推导依据，留档）
```

运行：`npm run verify`（全链）· `npm run verify:a6`（契约）· `npm run verify:determinism` · `npm run golden:update`

### 11.5 M1 入口条件（下一步）

1. **P1/P2 裁决**：确认前端骨架挪 M6、TS 化在 M1 入口做（§11.3）
2. `tsconfig` + TS 化，`src/dsl/` 起壳：**必须基于 `parseDbmlProject`（F3）**
3. `e.diags` → findings 转换器：**按 F1 的嵌套形状**取行列，输出 `{code, severity, path, line, column, message}`
4. **类型归一 pass**（R1 已实测确认缺陷存在）
5. metadata JSON Schema：**按 F2 的字符串编码约定**（spec §4 已补表），含 Star/Vault 键占位（D29）
6. `checks.default.yaml` schema 定型（§6.4）——M2 的规则登记依赖它

---

## 12. M1 实测记录（2026-12-18 完成主体）

### 12.1 出口判据达成情况

| 判据 | 状态 | 证据 |
|---|---|---|
| 三主题域样例可 parse | ✅ | `models/sample/`（4 文件 → 6 表 / 3 主题域 / 5 refs），`verify:determinism` 已把它纳入闭包解析 |
| metadata round-trip 无损 | ✅ | 值 / 类型 / token 三项逐条断言（`tests/dsl/dsl.test.ts`、`metadata.test.ts`） |
| 诊断带 `path:line:col` | ✅ | F1（嵌套 location）+ F3（真实路径）+ **F7（位置索引旁路）**，三者合起来才成立 |
| `checks.default.yaml` 可被引擎读取并列出 141 条 | ✅ | `loadChecks()` + 23 条测试（含覆盖留痕、自定义规则、形状非法降级） |
| ~~格式化字节稳定~~ | ⚠️ **判据重定义** | F8 证明 `export(db,'dbml')` 不能当规范化器（丢注释、加引号、metadata 搬家）。**A1 的「字节一致」指_导出物_**，已由 `verify:determinism`（2 入口 × 4 导出 × 5 轮 = 40 次比对）保证；**源文本 canonical 化转为待确认项 O13** |

### 12.2 实测抓到的 4 条新契约事实（**已回写 spec**）

| # | 实测事实 | 与规格原文的差异 | 影响 | 钉在哪 |
|---|---|---|---|---|
| **F5** | DBML 的 `Project` 块**拒绝自定义属性**（`code 3006` "A Project shouldn't have a setting list"），且**没有文件级属性语法** | spec §4 写「`paradigm` 位置 = 文件/Project」、「`lifecycle_state` 位置 = 文件/表」——**这两个位置在 DBML 里写不出来** | 项目级键一律落 **`model.yaml`**（样例已这么写）；待确认 **O14** | `A6-8` 同类形状测试 + spec §4 已改 |
| **F6** | `use * from` **不传递**：每个文件只能看见自己直接 import 的表；跨文件 ref 时引用方必须自己 import 被引用方文件，否则报 "Table 'x' does not exist in Schema 'public'"。**同一文件被多处 import 不会重复建表** | 规格只说「多文件按主题域 `use * from`」，未说不传递 | DSL 书写规范（M6 的 Agent 技能）必须写明这条，否则 Agent 生成的多文件工程会大面积报错；`collectSources` 已按闭包递归收集 | `tests/dsl/dsl.test.ts` 多文件组 |
| **F7** | **JSON 导出里 `table.token` / `field.token` 全是 `null`**，只有 metadata 条目自带 token；而 **database 对象上 `schema/table/field/ref` 的 token 齐全** | spec §3 写「model JSON（派生，**含 token 行列位置**）」——对 metadata 成立，对表/字段**不成立** | **架构级**：一期最值钱的一批检查是**缺失型**的（GL-002 缺定义、GV-001 缺 owner、DQ-001 无质量规则），缺失就意味着没有 metadata 条目可借 token。若只依赖 JSON 导出，这些 finding **全部定位不到行列** → A5/A7 静默失效。已实现 `PositionIndex` 旁路 | `src/dsl/positions.ts` + `metadata.test.ts` 的 F7 专组 |
| **F8** | `export(db,'dbml')` 会**丢掉全部 `//` 注释**、给所有标识符加引号、并把自定义 metadata 搬到尾部 `Metadata Table` 块 | spec §2.1 第 2 项写「prettier 规范化保证字节稳定」——prettier 无 DBML 解析器，DBML 自带的导出器又不能用 | **源文本 formatter 一期不做**（O13）；A1 的字节一致改由导出物侧保证 | `verify:determinism` + spec §2.1 已改 |
| **F9** | `field.type.type_name` **自带参数** —— 是 `varchar(32)`、`decimal(18,2)`，而 `field.type.args` 另外给 `"32"` / `"18,2"` | 规格未区分两者；很容易拿 `type_name` 直接比类型白名单 | **两头都错**：`allowed: [varchar]` 永远匹不上 `varchar(32)` → 每一列误报 CM-007；而 `decimal(18,20)`（scale > precision）反而匹不上 `decimal` → **漏报真违规 CM-008**。已修：`baseType()` / `argsOf()` 统一剔参数，两条回归测试钉住 | `naming-pack.ts` + `engine.test.ts` 的「F9 回归」两条 |

另实测补充两条：`export(db,'json')` **不带 `{isNormalized:false}` 会因循环引用抛错**（已固化在 `parse.ts`）；独立 `Ref:` 块的 metadata **自带 token 且指向正确文件**，故 ref 级 finding 可精确定位。

### 12.3 产物清单

```
src/dsl/types.ts            # Finding 契约 + 三码号命名空间 + 排序/PR 评论格式（全链路核心契约）
src/dsl/parse.ts            # 唯一合法解析入口（F3）：闭包收集、多文件挂载、diags 兜底、ModelJson 类型
src/dsl/diags.ts            # e.diags → Finding（F1 嵌套 location；e.message 为 undefined）
src/dsl/normalize-types.ts  # 类型归一 pass（R1）：模型层折小写 + Enum 保护 + 前后值日志（RV-004 消费）
src/dsl/positions.ts        # PositionIndex（F7）：从 database 对象抽位置，供缺失型检查定位
src/dsl/metadata.ts         # §4 键注册表（F2 字符串编码）+ 解码 + META- 校验 + 全模型扫描
src/semantics/checks.ts     # 规则集加载器（D30）：两层配置、放宽必须留痕、未知码号报错、自定义规则
src/semantics/checks.default.yaml  # 141 条码表（由 scripts/gen-checks.mjs 从清单生成）
models/crm/                 # 单主题域样例（A6 与确定性 harness 输入）
models/sample/              # **三主题域多文件样例**（M1 出口判据 + M2 夹具基座）
tests/dsl/, tests/semantics/  # 76 条单元测试
tsconfig.json / tsconfig.test.json  # src+scripts 最严（含 noUncheckedIndexedAccess）；tests 关该 flag
scripts/gen-checks.mjs      # 清单 → yaml 生成器（带 141/93/48/12组/10组 自校验）
scripts/verify-determinism.ts  # A1 判据的一半（已改为闭包感知，修掉单文件挂载崩溃）
```

`npm run verify` = `catalog`（文档/码表/META 守护）→ `types`（tsc 双配置）→ `a6`(27) → `dsl`(53) → `semantics`(23) → `determinism`(40 次比对)，**共 103 条测试全绿**。

### 12.4 M1 未完成项（诚实记账）

| # | 项 | 状态 | 归属 |
|---|---|---|---|
| G1 | **`model.yaml` 加载器** | ✅ **已完成**（`src/project/manifest.ts` + 28 条测试）：必填校验、枚举校验、工程级治理属性走 §4 注册表、`gate.mode=reference_only` 留痕提醒、缺文件/形状非法降级的不抛；附带 `withProjectDefaults()` 做工程→表级回退（R14 第一层） | 已交付；domain 级继承（第二层）归 M3 `governance/`。—— 为何是必需件：F5/O14 把项目级键移到 `model.yaml` 后，`paradigm` 决定加载哪套规则集、`gate.mode` 决定门槛、`inputs.materials` 决定素材路径，全从这里读 |
| G2 | ChangeSet（DSL diff） | ❌ 未写 | 可延后（spec D13；§7 裁剪线第 3 行：退到 git diff + findings 列表）；GV-013 判据依赖它，**M3 前要有** |
| G3 | 源文本 formatter | ❌ 不做（F8/O13） | 待 owner 裁决 |
| G4 | 定点移植 `secret-guard` / `prompt-injection` | ❌ 未做 | **M3 入口**（素材导入是注入面，届时才有攻击面） |
| G5 | 双端口 server 起壳 / 前端骨架 | ❌ 未做（P1） | **M6 入口**；待 owner 确认 §11.3 的 P1/P2 裁决 |

### 12.5 M2 入口条件

1. **G1：`model.yaml` 加载器**（含 schema 校验、缺字段降级 unknown）
2. 规则引擎内核：`RuleDefinition` 接口 + `code → 纯函数` 注册表，按 `checks.yaml` 的 `enabled` 与 `needs` 加载（§6.4）
3. **默认企业规范包**（CM-003/004/007 的前缀/类型白名单/黑名单）—— 没有它这三条无法测
4. 夹具骨架 `tests/fixtures/<组>/<码>/{bad,good}.dbml` + 表驱动 runner，**runner 从 `checks.default.yaml` 反查「enabled 但无夹具」并失败**
5. 首批 30 条（CM 9 + N3 13 + XS 7 + CV 1；D35–D37 后 N3-004/CV-009/DQ 3 条不做），每条 = 规则函数 + 配置登记 + 一对夹具，三件同 PR

---

## 13. M2 首批实测记录（2026-12-18，CM 组 9 条 + 引擎竖切）

### 13.1 已交付

| 件 | 内容 | 测试 |
|---|---|---|
| `src/semantics/rule.ts` | 规则引擎内核：`RuleDefinition`（code/scope/纯函数）、三态、按 `needs` 选规则、缺输入降 unknown、规则抛错转 error finding 不毁整轮、全局确定排序、`evaluateGate`（D17 门槛） | `engine.test.ts` |
| `src/semantics/naming-pack.ts` | 规范包加载器 + 7 个匹配器；**加载失败降「不检查」而非全报违规**；非法正则报 CFG-052 不静默失效 | `engine.test.ts` |
| `config/naming.default.yaml` | 默认企业规范包（CM-001/003/004/007/008/009 的判据来源）——**M2 前置件，没有它这三条无法实现也无法测** | 同上 |
| `src/semantics/rules/cm.ts` | **CM 组 9 条全部实现**（table/field/model 三种 scope 都覆盖到） | 好模型 + 坏模型双向断言 |
| `src/semantics/rules/anchors.ts` | 定位助手（F7 的集中点）：字段 → 表 → schema → 兜底，降级顺序全局一致 | 间接 |
| `src/semantics/rules/index.ts` | 注册表装配（`code → 纯函数`），加规则 = 加一行 | `engine.test.ts` |
| `src/semantics/engine.ts` | **端到端竖切**：manifest → DSL 闭包解析 → 类型归一 → 位置索引 → metadata schema 校验 → 规则引擎 → 门槛 → PR 评论格式 | `engine.test.ts` |
| `src/project/manifest.ts` | G1 工程清单加载器 | `manifest.test.ts` 28 条 |

`npm run verify` = catalog → types → a6(27) → dsl(53) → semantics(57) → project(28) → determinism，**共 165 条测试全绿**。

### 13.2 实测抓到的 bug（都已修 + 有回归测试）

| # | bug | 后果（若不修） | 修法 |
|---|---|---|---|
| **F9** | `field.type.type_name` **自带参数**（`varchar(32)`），三个匹配器直接拿它比白名单 | **两头都错**：`allowed:[varchar]` 永远匹不上 `varchar(32)` → 每一列误报 CM-007；`decimal(18,20)`（scale>precision）反而匹不上 `decimal` → **漏报真违规 CM-008** | `baseType()` / `argsOf()` 统一剔参数；两条「F9 回归」测试钉住（误报侧 + 漏报侧各一条） |
| — | `violations()` 把「非 conflict」一律归 unknown | 一条 info 级提示会把整条规则状态拖成 unknown，污染 Scorecard 与人工确认清单 | 改为 conflict > unknown > **consistent** 三级合并 |
| — | CM-005 漏了清单的「**不同 domain**」前提，且把已用 term_id 消歧的也判 error | 任何真实模型的 `name`/`code`/`id` 列全部报 error → 规则会被客户第一时间关掉 | 加 domain 前提；已消歧降 info（**判据收窄，O15 已于 2026-12-25 追认；表级同步对齐**） |
| — | 默认规范包 `table_plural: singular` 与保留字规则**直接冲突** | `order` 是保留字（CM-001 要求改成 `orders`），单数规则又报 `orders` → 无论怎么写都错 | 默认改 `none`，并在 YAML 注释里写明冲突原因 |
| — | 默认规范包内置「纯辅音 = 拼音缩写」正则 | 把 `qty` 判成拼音缩写 —— **spec §5 明令禁止启发式猜测** | 默认 `patterns: []`（机制保留，企业自己配），黑名单只靠 exact 清单 |
| — | `manifest` 的 `version: 1.10` 被 YAML 当数字 → 报「缺 version」 | 用户明明写了 version 却被告知缺失，完全无法自查 | 严格判定保留（`1.10`→`1.1` 是真陷阱），但错误消息改为**说明要加引号并指出 YAML 把它当成了 1.1** |

### 13.3 M2 未完成项（诚实记账）

| # | 项 | 状态 |
|---|---|---|
| H1 | **夹具语料库结构未建**（`tests/fixtures/<组>/<码>/{bad,good}.dbml` + 表驱动 runner） | ❌ CM 9 条目前用 `engine.test.ts` 里的**内联 DSL** 测，不是 §5 规划的夹具目录。`verify:catalog` 已在报「夹具覆盖 0/93」。**A4 要求逐条 ≥1 用例**，内联测试能满足判据但不满足「夹具目录名 = 码号」的约定 → N3 批量开工前必须先建骨架，否则 14 条内联测试会不可维护 |
| H2 | N3 14 / XS 7 / DQ 3 / CV 2（M2 剩余 26 条） | ❌ 未开工。引擎与注册表已就绪，属「同形状重复」 |
| H3 | `checks.yaml` 工程级覆盖的**端到端**验证 | ⚠️ 加载器有 23 条单测，但「manifest.checks 指向覆盖文件 → 引擎按覆盖后的 severity 跑」这条链尚未测 |
| H4 | G2 ChangeSet（DSL diff） | ❌ 未写（GV-013 判据依赖它，M3 前要有） |

---

## 14. M2 完成实测记录（2026-12-24，30 条规则 + 夹具 + PR 格式）

### 14.1 出口判据达成情况

| 判据 | 结果 | 证据 |
|---|---|---|
| 已实现 30 条规则（CM 9 · N3 13 · XS 7 · CV 1） | ✅ | `src/semantics/rules/{cm,n3,xs,cv}.ts` + `rules/model-index.ts`；severity/enabled/params 全部读 `checks.default.yaml`。另按 owner 2026-12-24 裁决不做 5 条（N3-004 / CV-009 / DQ-001 / DQ-004 / DQ-011） |
| 每条已实现规则 ≥1 用例（夹具目录名 = 码号） | ✅ | `tests/fixtures/**` 30 组共 60 份 DBML + `CM-009/pack.yaml` |
| 违例命中、正确样本零误报 | ✅ | `tests/semantics/fixtures.test.ts`（bad 必中、good 零误报、缺夹具失败、双跑一致；CM/N3/XS 每组 ≥2 条，CV 仅 CV-004） |
| A7 PR 评论格式 golden 绿 | ✅ | `src/semantics/report-format.ts` + `tests/semantics/golden/pr-comments.txt`（`path:line:code:message`） |
| verify 链接入 | ✅ | 新增 `verify:fixtures` 接入 `npm run verify`；`verify:catalog` 报告夹具覆盖 30/93（其余 63 条为未实现/不做，仅报告不阻塞） |
| 合并后全量门禁 | ✅ | 裁决后 `npm test` 282 通过，`npm run verify` exit 0 |

### 14.2 实测契约事实（已钉进代码与夹具）

- **复合 PK 不在 `field.pk` 上**：DBML 复合主键落在 `table.indexes: [{pk: true, columns: [...]}]`，只看 `field.pk` 会把复合键表判成无声明键；`model-index.ts` 统一读取两者，N3-002/N3-012 夹具反向钉住。
- **N3-005 防御性口径**：`@dbml/core` 会在解析期直接拒绝不存在的 FK 目标（DSL-4000），该规则实际抓「解析通过但按 schema+裸名无法唯一解析」（同名表跨 schema）。
- **未声明 dependencies 的降级**：N3-002/003/010/013 在表有 ≥ `min_non_key_attributes`（默认 3）个非键属性且未声明 dependencies 时记 `unknown`，缺口由 N3-014 统一报一条（D28：一缺口不刷四条）。

### 14.3 口径约定与未完成项（诚实记账）

**owner 2026-12-24 裁决（M2 后范围收紧）**：
- **N3-004（重复组/多值列）放弃**，本项目内不做（已移除规则、夹具与 params）。
- **CV-009（空主题域）允许空主题域存在**，不做检查（已移除规则与夹具）。
- **DQ 组（质量规则）在本项目仅保留 `dq_rules` 等 metadata 与数据库设计的关联，不作为检查规则**（已移除 `rules/dq.ts` 与 DQ 夹具；M2 已实现的 DQ-001/004/011 与 M7 计划的其余 DQ 均不纳入检查）。

| # | 项 | 说明 |
|---|---|---|
| H1 | XS-005/006/007 | 仅当上下游表同处一个工程时可比对；跨工程映射（XS-010 二期）落地后需扩展解析 |
| H2 | models/sample | 保留故意植入的 N3-003 违例作演示语料，`gate.pass = false` 属预期（owner 2026-12-24 确认保持现状） |
| H3 | 未实现/不做规则 | 30 实现 + 5 SC 后置 + 29 skip + 29 未实现（含 D35–D37 不做 5 条与 M3/M7 的 24 条） = 登记 enabled 93；**生效设计约束 = 93 − 11 DQ（另行统计）− 2 放弃 = 80 条 · 9 组**（D38） |

---

## 15. M5 完成实测记录（2026-12-24，说明书 + Scorecard + 门槛）

### 15.1 出口判据达成情况

| 判据 | 结果 | 证据 |
|---|---|---|
| A1：说明书 12 节齐 + 双跑字节一致 | ✅ | `src/docs/design-doc.ts`（`DOC_SECTIONS` 12 节，第 2 节降维为业务过程 × 实体/表，第 7 节 Star 占位）；`scripts/verify-docs.ts` 对 `models/` 下工程逐节校验并连续渲染两次 byte diff 为空 |
| A9：门槛 | ✅ | `src/scorecard/scorecard.ts` `evaluateScoreGate`：`error > 0` 阻止 approved 并列阻塞清单；`only reference` 模式不阻塞但出 `SC-004` info 留痕；`error = 0` 且 unknown 存在时不阻塞 |
| A10：Scorecard | ✅ | 自动 7 类按 check state 规则级打分（不按 finding 条数加权；`unknown`/未实现不进分母，`judged = 0` → `null` 未计分而非 0）；人判 3 类一期 = 未裁决（`SC-003` info）；固定键序 JSON 双跑一致、无时间戳 |
| SC 组 5 条 | ✅ | `src/scorecard/sc.ts` 作为 Scorecard 后置一遍接入检查链（needs 分层不变；SC-001/002 一期停用 = consistent；SC-005 有基线下降 → warn conflict 不阻塞） |
| pilot-log | ✅ | `pilotLogLine` / `appendPilotLog`：一行一条固定字段序 JSON、无时间戳、不污染仓库（测试用临时路径） |
| unknown 人工确认清单 | ✅ | `manualChecklist`：unknown findings + 缺输入 skip + 人判 3 类 + 二期延后整组；固定排序 kind → code → path → line |
| verify 链接入 | ✅ | `verify:docs`、`verify:scorecard` 接入 `npm run verify`；与 M2 合并后全量 verify exit 0，npm test 282 通过（D37 移除 DQ 后） |

### 15.2 与 M2 合并后的口径对齐（重要）

- M5 开发分支只合入了 CM 9 条；合入 M2（D37 后）N3/XS/CV 已实现，Scorecard 对应类别从 `null` 变为实际计分；DQ 组不作为检查规则 → Data 类签仅剩 `PH-*`（M4 前未计分 `null`），分数不再包含质量规则覆盖。例如 `models/sample` 的 Correctness 89、Structure 87、Standards 100，总分 79，gate 因故意植入的 N3-003 而阻塞。
- 合并时修正了 5 处按“只有 CM”假设写的测试断言（scorecard/engine 测试），未改产品逻辑：未实现规则进 `notScored` 而非算 0 分；SC 5 条按后置规则计入 enabled 对账。

### 15.3 未完成项（诚实记账）

| # | 项 | 状态 |
|---|---|---|
| H1 | 自包含 HTML + Mermaid 说明书 | ❌ 本期只出 Markdown（roadmap 写「Markdown 先行 → 自包含 HTML + Mermaid」；HTML 留待后续） |
| H2 | Studio 报告导出 | ✅ 2026-12-24 补：TopBar 工程菜单「导出说明书（Markdown）/ 导出 Scorecard（JSON）」，经 ws `export_report` 用当前 drafts 走同一 `checkProject` 链生成并下载；smoke 增加断言 |
| H3 | 阈值启用与 SC-001/002 | 留二期（D17）：一期只出分不阻塞，thresholds.enabled = false |
| H4 | pilot-log 阈值分布样本 | 一期只提供追加机制与格式；真实试点数据随二期积累 |

---

## 16. 质量规则覆盖另行统计（D37，2026-12-24）

### 16.1 口径

- **不是模型设计约束**：质量规则（`dq_rules` / `freshness_sla` 等）的覆盖情况**不产生 findings**、**不进 gate**、**不进 Scorecard 设计分**、**不进 A4 夹具验收**；模型设计只保留 `dq_rules` 等 metadata 作为与数据库设计的关联。
- **保留的关联**：`src/dsl/metadata.ts` 的 `dq_rules`（字段/表）/`freshness_sla`/`cde` 等键登记与 `metadata` 类型校验不变；建模时仍可声明规则元数据。
- **另行统计**：质量规则覆盖率作为独立统计产物（不阻塞、不参与定稿门槛），与数据库设计质量分开汇报。建议口径（待 M7 落地时细化）：
  - 声明覆盖率 = 有 `dq_rules` 声明的字段/表 ÷ 应声明的字段/表（可按 CDE 加权）；
  - 实效覆盖率（有 TDS 集成后）= 已映射到 TDS 的规则数 ÷ 声明规则数；
  - 结果输出为独立统计表/报告（可进入说明书第 10 节覆盖统计小节），**不产生 E/W/I 级 findings**。

### 16.2 当前实现状态

| 项 | 状态 |
|---|---|
| 检查规则 DQ-001/004/011 | ❌ 已移除（D37），`rules/dq.ts` 与夹具删除；DQ 其余 8 条也不纳入检查引擎 |
| metadata 关联（`dq_rules` 等） | ✅ 保留登记与 schema 校验（`src/dsl/metadata.ts`） |
| 质量覆盖统计模块 | ⏸ 待 M7 与 `tds-source.yaml` 标准结构一起实现（独立统计产物，不进检查链） |
| 基线对账 | 登记 enabled 93 = 80 生效设计约束 + 11 DQ（另行统计）+ 2 放弃（N3-004、CV-009） |

---

## 18. M4 实测记录（2026-12-25，lowering + 五方言 DDL + PH 8 条 + DuckDB 自检）

### 18.1 出口判据达成情况

| 判据 | 结果 | 证据 |
|---|---|---|
| **A2 · duckdb 内存自检**（D34） | ✅ | `scripts/verify-ddl.ts`：**78 个模型**（`models/` 2 个入口 + `tests/fixtures/` 76 份夹具）× duckdb DDL 在**内存 DuckDB**（`@duckdb/node-api`，v1.5 系同源）执行，**零报错 78/78**；另对每份模型跑两轮 emit，字节一致 |
| **A2 · trino golden + 黑名单**（D32） | ✅ | 黑名单 `PRIMARY KEY / FOREIGN KEY / REFERENCES / UNIQUE / ENUM / CREATE INDEX / nextval / SEQUENCE / WITH (` 对 **78/78** 模型零命中；4 份 DDL golden（`crm`、`golden-full` 各 duckdb/trino）+ 1 份逻辑约束清单 golden 逐字节一致 |
| **A2 · 五方言双跑字节一致**（A1） | ✅ | `verify:determinism` 扩为 **json + postgres/mysql/oracle/duckdb/trino = 6 种导出 × 2 入口 × 5 轮 = 60 次比对**；`verify:ddl` 另守自研 emitter **78 × 2 方言 = 156** 次比对，全一致 |
| **PH 8 条实现 + 每条一对夹具** | ✅ | `src/semantics/rules/ph.ts`（001–008 全实现，注册进 `ALL_RULES` → 38 条）；`tests/fixtures/PH/PH-00x/{bad,good}.dbml` 8 对 16 份；bad 必命中、good 零误报、缺素材降 unknown 三条测试；`verify:catalog` 夹具覆盖 **38/93** |
| **F4 修正（§11.2）** | ✅ | `src/ddl/index.ts` 在原生导出**前**把 `commentOf(note, metadata)` 写回 `note`，导出后**复位**；`tests/ddl/ddl.test.ts` 的 F4 组钉住 pg/mysql/oracle 三方言 + 复位语义 + 幂等 |
| **统一门面** `emitDdl(model, dialect)` | ✅ | `src/ddl/index.ts`：pg/mysql/oracle → `@dbml/core` 原生（不重写，D25）；duckdb/trino → `lower()` + 共用降级骨架（`emit-degraded.ts`），三分类 = 保留 / 改写 / 逻辑约束 / 丢弃 |
| 门禁 | ✅ | `npm run verify` 退出码 0（新增 `verify:ddl` 已接入链）；`npm test` **293 通过**（M2/M5 基线 282 + 11） |

> **Scorecard 口径变化（对 §15.2 的补充，不改旧记录）**：§15.2 写的「Data 类签仅剩 PH-*（M4 前未计分 `null`）」M4 后翻篇 —— `models/sample` 的 PH-005/006/008 判定 `consistent`、PH-001 降 `unknown`、PH-003/004 因缺统计素材被 `skip` → **Data 类首次计分（100）**，`auto_total` 相应变化（仍不阻塞，D17）。

**为什么 `@duckdb/node-api` 而不是 wasm（D34 二选一）**：node-api 直接用原生引擎，与 DuckDB 官方版本同源（本机 v1.5 系参考实现），执行语义不因 wasm 打包漂移；wasm 多一层 emscripten 文件系统与初始化，CI 首跑成本更高。两者都免凭据、纯内存，安全性无差别。锁定版本 `2.0.1-r.2`（与 `@dbml/core@13.1.1` 同样的「锁版本 + 契约测试」纪律）。

### 18.2 实测契约事实（已钉进代码 / golden）

| # | 实测事实 | 影响 | 钉在哪 |
|---|---|---|---|
| **G1** | **DuckDB 建表时即校验外键，且要求被引用表已存在**；不支持 `ALTER TABLE … ADD CONSTRAINT` | 外键必须先做**拓扑排序**再建表；**环（N3-007）无解** → 环上的外键降级为注释 + `degraded` 记录（`action: dropped`），否则整份 DDL 报错 | `emit-degraded.ts` 的 `orderTables()` + N3-007 夹具在 verify:ddl 中真实执行 |
| **G2** | **DuckDB 拒绝类型不兼容的外键**（`int` 列引用 `bigint` 键 → `Binder Error`） | N3-006（类型不一致）这类**已被规则判为 error 的模型**仍要能生成可执行 DDL → 不兼容外键**降为逻辑约束**（`action: logical_only`），不让「模型有缺陷」变成「生成的 DDL 跑不起来」 | `incompatibleReason()`；N3-006 夹具在 verify:ddl 中执行 |
| **G3** | DuckDB 的**默认 schema 是 `main`，而 DBML 默认是 `public`** | emit 侧把 `public` 映射为**不限定名**，其它 schema 先 `CREATE SCHEMA IF NOT EXISTS` 再限定引用（否则 `Catalog Error: Schema does not exist`） | `DUCKDB_PROFILE.qualify/preamble` + 一份跨 schema 夹具（N3-005）真实执行 |
| **G4** | `@dbml/core` 的 **postgres 导出其实有列级 `COMMENT`**（`COMMENT ON COLUMN`），spec §7 原写「postgres 无列级 COMMENT」**与实测不符** | F4 的 note 映射在 pg 上同样生效（不是只对 mysql/oracle）；**2026-12-25 已修订 spec §7 更正** | `tests/ddl/ddl.test.ts` F4 组的三方言断言 |
| **G5** | **note 回写必须复位**：`ModelExporter` 读的就是 `field.note`，写回后不还原会污染同一 `database` 的后续导出（json / 其它方言） | `emitDdl` 用 `try/finally` 复位；同输入第二次导出仍幂等 | 同上「note 回写会复位」一条 |
| **G6** | 枚举列的 `type_name` 就是 **Enum 名**（`order_status`），与基类型混在同一字段里；`field.type.args` 与 `type_name` 双份参数（F9） | 类型映射必须**先查 Enum 表**再查类型表，否则 enum 会被当自定义类型透传；`varchar(32)` → base `varchar` + args `32` | `lower()` + 「枚举列的 enumValues 来自 Enum 声明」「F9」两条测试 |
| **G7** | **PH-001 与 DDL emitter 共用同一份数据**（trino 逻辑约束清单）：`trinoLogicalConstraints(lower(model))` | 说明书/规则/DDL 三处不会出现「一个说降级了、一个说没降级」 | `ph.ts` PH-001 直接 import `ddl/trino.ts` |
| **G8** | `increment` 在 duckdb 只改写为 `CREATE SEQUENCE` + `DEFAULT nextval('表_列_seq')`，**列类型不变**（没有 `BIGINT`→序列类型联动） | 迁移脚本要知道序列名（PH-002 的 message 里点明）；`@dbml/core` 原生路径的 `SERIAL`/`IDENTITY` 不会出现在 emit 方言里 | duckdb golden + 「increment → CREATE SEQUENCE」测试 |

### 18.3 新增模块 / 文件

```
src/lowering/index.ts          # 3NF 语义构件 → 物理表/列/约束/枚举/外键（纯函数、固定键序、F4 的 commentOf）
src/ddl/dialects.ts            # 五方言清单（DIALECTS / NATIVE / EMITTED）+ trino 连接器占位（D32）
src/ddl/emit-degraded.ts       # duckdb/trino 共用的降级骨架：保留 / 改写 / 逻辑约束 / 丢弃 + 拓扑建表
src/ddl/duckdb.ts              # duckdb profile（identity→SEQUENCE、enum→CREATE TYPE、COMMENT ON）
src/ddl/trino.ts               # trino profile（PK/FK/UNIQUE/INDEX/ENUM 不落地）+ 逻辑约束清单渲染
src/ddl/index.ts               # 统一门面 emitDdl / emitAllDdl + F4 的 definition→note（导出后复位）
src/semantics/rules/ph.ts      # PH-001..008
scripts/verify-ddl.ts          # A2：内存 DuckDB 自检 + trino 黑名单/golden + emit 确定性
scripts/lib/entries.ts         # verify:ddl / verify:determinism 共用的「模型入口」收集
tests/ddl/{ddl.test.ts,golden.ts,model/golden-full.dbml,golden/*}  # 25 条测试 + 5 份 golden
tests/fixtures/PH/PH-00x/      # 8 对夹具（部分带 fixture.json：目标方言 / 统计素材）
```

**新增 metadata 键**（`src/dsl/metadata.ts`）：`charset`、`collation`（表/列，PH-007 判据来源）。`partition_by`、`timezone` 早已在册（PH-004/008 用）。**`model.yaml` 新增可选 `targets`**（目标方言名单，`CFG-044/045` 校验）：PH-001/002/007 靠它判目标库，**未声明 → 降 unknown**（D28，不猜目标方言）。

### 18.4 待 owner 裁决 / 未完成项（诚实记账）

| # | 项 | 说明 |
|---|---|---|
| **J1** | **trino 目标连接器未定**（iceberg / hive / memory） | 一期取保守值 `memory`（`DEFAULT_TRINO_CONNECTOR`），且**不进 DDL 文本**（D32：一期不出 `WITH`）。二期要出连接器属性/分区表达时，先裁连接器，再改这一处常量 |
| **J2** | **trino 逻辑约束清单未接进说明书第 12 节** | 本期输出的是**独立确定性产物**（`trinoLogicalConstraints()` + `renderTrinoLogicalConstraints()` + golden）。接进 `docs/design-doc.ts` 会改动 A1 的 12 节渲染与 docs 测试，本里程碑不做（按任务约定「优先独立产物」）→ 留待说明书草案修订 |
| **J3** | PH-003/004 的**统计素材**只有内存形状（`Materials.stats`） | 尚未有 T1–T4 模板与文件加载器（属 M3 素材范围）。当前缺素材一律 `skip → unknown`（D28），不猜查询模式与行数 |
| **J4** | **PH-002 未共用 emitter 的降级记录** | PH-001 共用 trino 逻辑约束清单，但 PH-002 是「读 increment + targets」直接判（等价于 duckdb emitter 的改写条件）。若二期要「规则 = emitter 的唯一真源」，把 duckdb 的 identity 记录也导成规则输入 |
| **J5** | **DBML 的 `checks`（CHECK 约束）未建模** | 实测 json 里只有 `checkIds`，我们的模型不声明 check；五方言 DDL 的 CHECK 生成留待需要时补（spec §7 表里对 pg/mysql/oracle 的 CHECK 走原生导出，已覆盖） |
| **J6** | **trino DDL 未做真实语法校验** | 只做 golden + 黑名单（无 Trino 实例、无连接器，D32 一期不出 `WITH`）。**owner 2026-12-25 裁决：按当前情况暂不做 trino DDL 后续深入验证**；待二期定下连接器后再做真实校验 |
| **J7** | **spec §7 一句与实测不符**（G4：postgres 有列级 COMMENT） | ✅ **2026-12-25 已修订 spec §7**：明确 **mysql / postgres / oracle 三方言都导出列及列级 COMMENT**（postgres 同样有 `COMMENT ON COLUMN`）；`definition` 等治理定义由 `ddl/` emit 前映射为 `note` 使其进 COMMENT，且导出后复位（G5） |
| **J8** | 未做（范围外） | Star/DV lowering（D27/D29）、Oracle/Trino 二期特性、分区/分桶 DDL（D32）、M3 素材与 M6 逆向（不属于 M4） |

## 19. M6 实测记录（2026-12-25，逆向 + 画布 + Agent 技能）

### 19.1 出口判据达成情况

| 判据 | 结果 | 证据（可执行） |
|---|---|---|
| **A3 绿**：`observe info` → 元数据 → import → 归一 → 画布出节点；FK 基数 unknown；evidence 可见 | ✅ | `verify:a3`（21 条断言，stub govio-cli 全程无数据库/无网络）：数据源登记 → 2 表 × 4 列元数据 → `importer.import` 出 DBML → 类型归一 8 条前后值 → 节点数 2 且锚点指向真实 `Table` 行 → ref `cardinality: "unknown"` + `evidence: "info_schema:fk:fk_orders_customer"` → 证据台账 3 条 |
| **A5 绿**：点节点跳 DSL 行 + 诊断钉节点（只读，D26） | ✅ | `verify:a5`：6 张表的锚点行都是 `Table <名>` 行；表块内任意行 → 节点、块外行 → null；21 条真实 finding 全部钉到表（含 N3-003→customer、10 条 unknown 级）；**缺失型** CM-006（无 metadata 可借 token）靠 PositionIndex 仍钉到节点 |
| 四视图：概念 / 逻辑 / 物理 / 主题域 | ✅（视图策略 + 分组折叠；**2026-12-25 owner 裁决去除「主题域」视图 → 三视图：概念/逻辑/物理**） | `web/src/components/CanvasPane.tsx`（视图切换、分组 subflow 容器、折叠）+ `shared/canvas.ts`（`viewLayout`/`groupOf`/`sortGroups`），策略与分组序由 `verify:a5` 断言 |
| 分组折叠布局 | ✅ | 分组头节点 `group:<key>`（点它折叠/展开），折叠后成员节点与其边一起隐藏；分组序固定（domain 字典序 / layer `source→vault→mart`） |
| **RV 6 条规则 + 夹具**（bad 命中、good 零误报、缺输入降 unknown） | ✅ | `src/semantics/rules/rv.ts`（RV-001..006）+ `tests/fixtures/RV/<码>/{bad,good}.dbml`（RV-005/006 另有 `reverse.json` 提供 Tier-2/3 快照）；`tests/semantics/fixtures.test.ts` 表驱动 runner 36 条全绿 + 两条降级契约测试 |
| **`skills/govio-model/` 技能 + Agent 接入** | ✅ | `skills/govio-model/SKILL.md` + `references/{dsl-and-metadata,validation-loop}.md`；`server/agent.ts` 用 `additionalSkillPaths`（`noSkills: true` 仍关用户全局技能）；`tests/skills/skill.test.ts` 用 pi `DefaultResourceLoader` 实测**真的被加载** |
| Studio 最小接线（逆向入口纳入 smoke） | ✅（Agent 工具侧） | `govio_reverse_source` 工具（`server/tools.ts`，只读、不写盘、进 Agent 白名单）+ `tests/reverse/tool.test.ts`；`verify:studio` 新增「逆向 draft → 画布」实测（节点 / 基数 / evidence / 双向定位 / **磁盘未被改动**） |
| 门禁 | ✅ | `verify` 链新增 `verify:a3` / `verify:a5`；`npm run verify` exit 0；`npm test` **314 通过**（M5 基线 282 → +32） |

### 19.2 实测契约事实（本轮新抓，**已钉进代码与夹具**）

| # | 实测事实 | 影响 | 钉在哪 |
|---|---|---|---|
| **F10** | 源库报的**大写类型**（`VARCHAR(32)`）经 `importer.import` **已被折成小写** —— 所以「类型归一」在逆向链上**不会发生在模型层**（`normalizeTypes` 无改写可记），必须在**元数据层**记录前后值 | RV-004 的输入若只依赖模型层 pass 会永远是空的（假绿） | `src/reverse/pipeline.ts`（`rawType` → `type`）、`tests/reverse/reverse.test.ts`、`verify:a3` |
| **F11** | schema 限定的表（`"sales"."orders"`）导入后，**`Ref` 落在 `public` 这个空 schema 条目里**（表在 `sales`） | 只读 `json.schemas[0].refs` 会拿到**空数组**（本轮踩过）；必须 `flatMap` 全部 schema | 引擎本来就是 flatMap；`tests/reverse/reverse.test.ts` 按 flatMap 断言 |
| **F12** | ① 命名 ref 块 `Ref name { … cardinality: "unknown" }` 报 **`code 3063`**（"A Custom element can only appear in a Project or a Dep"）；② FK 带上 `CONSTRAINT "name"` 时导入器输出 `Ref "name":"a"."id" …`，`Ref:` 行正则与 metadata 注入都失配 | ref 级 metadata **只能**写在匿名 `Ref:` 行尾 `[…]`；逆向必须用**无名**表级 `FOREIGN KEY` | `injectRefEvidence` + `createTableSql` 注释、两条单测 |
| **F13** | `export(db,'dbml')` 把**表级 metadata 搬到尾部 `Metadata Table "s"."t" { … }` 块**，但 re-parse 后 metadata 无损（ref 级仍在行内） | 逆向提议区文本可以直接用 `export` 做规范化产物（机器生成的文本，无 `//` 注释可丢，F8 的顾虑不成立） | `reverseSource()` 的 step 6 + `verify:a3` 的「类型已小写」断言 |
| **F14** | govio-cli 实测输出形状：`observe info --datasource` → `["ds1","ds2"]`；`observe load` → `{success,name,rows,columns,column_info[]}`；`observe info --name X --rows N` → `{…, schema[], sample[]}`（`--rows` 控制样本行数，可当元数据载体）；**`query -c` 先打一行 `Result output: … rows: N columns: ["n"]` 再打 JSON**；`observe explore --dataframes a b` → `{foreign_keys[], column_similarities[]}`；**DataFrame 跨进程持久**（`load` 与 `info` 是两次独立进程调用，后者仍能读到） | 解析必须**按行**跳过通知行 —— 按字符找第一个 `[` 会被 `columns: ["n"]` 骗到；stub 也必须跨进程持久，否则 CI 里第二段调用直接失败 | `parseCliJson`、`tests/fixtures/reverse/govio-cli-stub.mjs`（落盘 store）、单测 |
| **F15** | DuckDB 逆向**不能用** `duckdb_tables().sql`（丢 VARCHAR 长度）→ 走 `information_schema`（spec §6.1 已有，本轮实跑确认） | 类型长度丢失会让 CM-007 假命中 / 真违规漏报 | `columnsSql()` 只查 `information_schema.columns` |

### 19.3 逆向流水线的口径（本版落地形态）

- **凭据边界**：只在 govio-cli 侧（`GOVIO_CLI` / `GOVIO_CLI_STUB_SCRIPT` 两个环境变量决定通道），Node 进程不碰连接串。
- **确定性**：表按名排序、行按 `ordinal_position`、证据与提议按 `kind+subject` / `id` 排序；提议 id 由数据派生（`reverse:<ds>:<kind>:<subject>`），**无 uuid、无时钟**；同输入两次结果字节一致（`verify:a3` 断言）。
- **证据模型**：FK 来自 `information_schema` → `confidence: 1`（系统目录声明的事实）+ `cardinality: unknown`（D8：SQL 不表达基数）；表级 `source`/`evidence`/`confidence` 回填成 metadata，**提议区台账**同步给 Agent 与人看。
- **提议区**：每个逆向构件都是 `pending` 提议（R9）；不进正式模型、不写盘（`verify:studio` 断言磁盘未变）。
- **降级（D28）**：数据源未登记 `CFG-071`、CLI 或 DataFrame 失败 `CFG-072`（**不抛**，其余步骤照跑；主键缺失就空着，交给 N3-001）、schema 无列 `CFG-073`、导入失败 `CFG-074`。

### 19.4 RV 组交付口径

| 码 | 级别 | 判据 | 夹具 | 缺输入 |
|---|---|---|---|---|
| RV-001 基数未确认 | info | 逆向 ref（有 `evidence`）的 `cardinality` 缺失或 `unknown` | `RV/RV-001/{bad,good}` | 无 reverse → skip/unknown |
| RV-002 证据只有名称相似 | info | `evidence` 的全部 token 都以 `name:` 开头 | `RV/RV-002` | 同上 |
| RV-003 低置信被采纳 | warn | 表/ref 的 `confidence` < `params.min_confidence`（默认 0.6，可覆盖） | `RV/RV-003` | 同上 |
| RV-004 类型被归一改写 | info | 逆向快照 `typeRewrites` 逐条 info（带最终文本行列） | `RV/RV-004` + 真实归一改写 | 同上 |
| RV-005 源表未登记 | warn | `source` 不在图谱/TDS `tables` 里 | `RV/RV-005` + `reverse.json:{graph:{tables}}` | **缺图谱/TDS → unknown（可见 finding）**，有单测 |
| RV-006 提议区未处理 | info | 提议 `decision` 缺省或 `pending` | `RV/RV-006` + `{bad,good}.reverse.json` | 同上 |

> RV-007（实库漂移）**不做**（D21/D30 二期基线）。A4 夹具覆盖：36/93（M2 30 + M6 6），其余为未实现/不做，`verify:catalog` 只报告不阻塞。

### 19.5 本次改动清单（新/改）

```
src/reverse/cli.ts                       # govio-cli 通道（可注入 runner、JSON 解析、失败不抛）
src/reverse/pipeline.ts                  # observe info → information_schema → CREATE TABLE → import → 归一 → 证据/提议区
src/semantics/rules/rv.ts                # RV 6 条
src/semantics/rule.ts                    # RuleInput 增加 reverse 快照与 graph.tables（共享一次，既有 30 条不动）
src/semantics/rules/index.ts             # 注册 RV（36 条）
src/dsl/positions.ts                     # toAnchorSet：画布/check 桥/verify:a5 共用同一份锚点转换
shared/canvas.ts                         # 三视图策略 + 节点↔DSL 行↔诊断 的双向定位纯函数
server/tools.ts                          # govio_reverse_source（只读、不写盘）
server/agent.ts                          # additionalSkillPaths 接入 skills/govio-model；工具白名单加逆向
server/check-bridge.ts                   # 改用 toAnchorSet
web/src/{store.ts,components/CanvasPane.tsx,components/DslPane.tsx,styles.css}  # 三视图/分组折叠/光标→节点高亮
skills/govio-model/{SKILL.md,references/*.md}
scripts/{verify-a3.ts,verify-a5.ts}      # 新增门禁
scripts/smoke-studio.ts                  # +逆向 draft → 画布实测
tests/reverse/{reverse,tool}.test.ts     # 16 + 4 条
tests/fixtures/reverse/{govio-cli-stub.mjs,data/shop.json}   # stub CLI + 元数据夹具
tests/fixtures/RV/<码>/{bad,good}.dbml（+ reverse.json）      # 12 份夹具
tests/skills/skill.test.ts                # 技能文件 + pi 加载实测
tests/semantics/fixtures.test.ts          # RV 组进表驱动 runner + 两条降级契约
tests/semantics/engine.test.ts            # 36 条注册表口径 + 账目（RV 落 skip）
package.json                              # verify 链加 verify:a3 / verify:a5
```

### 19.6 诚实未完成项 / 待裁决

| # | 项 | 状态与归属 |
|---|---|---|
| H1 | **会话持久化 / bundle 导入导出 / 只读分享**（M6 次级项，D23 定点移植） | ❌ 未做。现状只有 `server/agent.ts` 的**按工程会话文件 + 历史回放**（chat 恢复），没有 bundle（整工程打包）与只读分享令牌。M6 优先级排序把它排在 A3/A5 之后，未牺牲出口判据 |
| H2 | **矩阵视图**（业务过程 × 实体/表） | ⏸ 按 §7 裁剪线第 4 行延后：说明书第 2 节表格已可出；`verify:a5` 显式声明不阻塞 |
| H3 | 画布 → DSL 写回 | ❌ 不做（D26） |
| H4 | 逆向的 `observe explore` 值重叠证据进主链 | ⏸ 只做了 stub 接口与台账形状：名称相似候选需要先按表加载**数据**（成本高、且要碰真实数据），一期主链只回填 `information_schema` 的 FK/表证据；RV-002 判据本身已实现并有夹具 |
| H5 | Studio 逆向的 **UI 按钮** | ✅ 2026-12-25 补：TopBar「从数据源逆向…」→ `ReverseSourceModal`（选数据源/schema/表/方言）→ ws `reverse_source` → 服务端只读 govio-cli 逆向 → `reverse_result` 预览证据/提议/findings →「放入编辑器（提议区）」作为未保存 draft，不写盘；`smoke-studio` 增加 ws 逆向断言 |
| H6 | RV-005 的真数据输入 | ⏸ 走 stub graph 快照（D28）；M7 接 TDS 后自然生效 |
| H7 | 复合外键配对 | ⚠️ `constraint_column_usage` 不保证与 `key_column_usage` 同序，复合 FK 可能配错列（代码里已留 `shortcut:` 注释）；单列 FK（绝大多数）无影响 |
| H8 | `verify:web` 的环境前置 | ⚠️ 新建 worktree 里 `web/node_modules` 不存在 → 需先 `npm --prefix web install`（非代码问题，已在本轮补跑） |
| H9 | 待 owner 裁决 | 无新增。**O15（CM-005 判据收窄）已获 owner 2026-12-25 追认**；表级同步对齐三条口径；M6 未触动 |

---

## 20. 2026-12-25 合并与界面修订记录

### 20.1 owner 裁决与范围状态

| 项 | 裁决 / 状态 |
|---|---|
| **M4** | 已合并 master（`0752eae`）；**trino DDL 后续深入验证按当前情况暂不做**（§18 J6 已记，待二期定连接器）；mysql/postgres/oracle 三方言列级 COMMENT 事实已修订进 spec §7（§18 J7）；合并后补了 DuckDB 外键目标列非 PK/UNIQUE 时降为逻辑约束的降级（`src/ddl/emit-degraded.ts`） |
| **M3** | **搁置待 M7 后处理**：分支 `chenxin.ma/m3-governance`（`095bad2`）保留但未合并；对应 worktree 已清理 |
| **M6** | 已合并 master（`b631628`）；**逆向 UI 入口已补**（`2bebb54`，TopBar「从数据源逆向…」→ `ReverseSourceModal` → ws `reverse_source`/`reverse_result` → 预览 → 放入编辑器为未保存 draft，不写盘；`smoke-studio` 有 ws 断言）；其余次级项（会话持久化/bundle/只读分享、矩阵视图、Studio 逆向 UI 以外的扩展）按 owner 裁决**延后** |
| **O15** | 已获 owner 追认：列级 CM-005 跨 domain + 双 term_id 降 info + 否则 error；表级同步对齐三条口径（`9ed1e69`） |
| 合并后验证 | `npm run verify` exit 0；`npm test` **352 通过 / 0 失败**（含 M4 PH/DuckDB 自检、M6 RV/逆向与逆向 UI 冒烟） |

### 20.2 Studio 画布 / 布局修订（均在 `web/` 与 `shared/canvas.ts`）

| # | 修订 | 提交 |
|---|---|---|
| U1 | 画布工具条改为**.canvas-wrap 流内顶栏**（不再 absolute 叠在图上遮节点），紧凑按钮可换行；`cardHeight` 估算对齐实际卡片高度；视图切换复位原名/描述口径，概念视图隐藏字段开关；视图/折叠变化重 `fitView` | `637cf78` |
| U2 | 分组展示改用 **xyflow subflow**（自定义 `subflow` 父容器 + `parentId`/`extent: "parent"` 子节点），父容器在子节点之前；折叠/空分组排到主体下方一行 | `217406e` |
| U3 | 表关系边改 **smoothstep**；连接点从 top/bottom 改为 **left（target）/ right（source）**；dagre `rankdir` 改 **LR** | `b9d4708` |
| U4 | **去除「主题域」视图** → 三视图：概念 / 逻辑 / 物理（`shared/canvas.ts`、`verify:a5`、spec §2.1/§10 同步） | `abc2c89` |
| U5 | 逻辑/物理视图改用 **compound dagre 全局布局**（分组作为 dagre parent 簇，表位置与概念视图同源、由 refs 驱动），subflow 容器按成员表 bbox 包裹跟随表位置 | `1948a5e` |
| U6 | 默认 **DSL 栏与画布栏等宽**：按 `(viewport − chat 360 − splitter 6) / 2` 计算初始宽度，仍受 min 280 / max 50% 约束 | `053613f` |

