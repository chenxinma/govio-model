文档清单

| #   | 文件  | 是什么 | 版本/状态 | 对应 Orca item |
| --- | --- | --- | --- | --- |
| 1   | `2026-12-12-govio-model-spec.md` | **主规格**：决策台账 **D1–D34**、五类承诺、范围与分档、架构、DSL metadata 键清单、检查与门槛、逆向流水线、方言矩阵、说明书 12 节、验收判据 A1–A10、风险 R1–R18、工程分解、三阶段北极星、与治理平台边界（§13） | **v1.1（按 D23–D34 修订）** | 8 / 9 / 10 / 12 / 13 |
| 2   | `2026-12-13-govio-model-check-catalog.md` | **检查清单**：12 组 141 条（**一期 93 · 延后 48**，逐条标 ⏸），含判据、级别、自动性、三态通则、执行时机（按 `needs` 分 Tier）、门槛、规则级覆盖、三则 DSL 示例 | **v1.1（验收基线）** | 13  |
| 3   | `2026-12-12-govio-model-value-positioning.md` | 定位附录：建模的五种含义、生态断点、三种定位选项（选定「治理合约层」）、三个协同接口、边界切分 · **已标注 V3 / I1 二期兑现（D29）** | 已裁决并入主规格 | 9   |
| 4   | `2026-12-12-govio-model-governance-research.md` | 四步法研究：专家谱系与 13 件「你没要求但专家会做」的事、20 项原始素材、方法与工具谱系、12 步 RACI 流程、六大正确性证明族、需求修正清单 | 已并入主规格 | 10  |
| 5   | `2026-12-13-govio-model-roundtable-podcast.md` | 播客稿·**专家圆桌对话版**（《元数据夜话》第 13 期，六人、六幕、约 55 分钟，含速查卡与 Show Notes）· 内部版，保留平台真名 | 成稿  | 14  |
| 6   | `2026-12-13-govio-model-podcast-script.md` | 播客稿·**音频素材版**（单声道无角色连续叙述，约 7000 字 / 29–35 分钟，TTS 可直接朗读）· **已脱敏**，平台名改为「公司现有治理平台」 | 成稿  | 15  |
| 7   | `2026-12-18-govio-model-roadmap.md` | **实施路线图**：裁决 D23–D38（D35–D38：N3-004/CV-009 放弃、DQ 质量规则覆盖另行统计不作设计约束、生效设计约束 80 条 · 9 组）、一期范围重定基线、Tier 分层、里程碑 M0–M7、夹具方案、规则配置化与 TDS 中转、工程约定、裁剪线、回改清单、**M2/M5 实测记录（§14/§15）**、**质量规则覆盖统计口径（§16）** | **v1.3（D35–D38 已回写）** | — |
| 8   | `2026-12-24-govio-model-studio-ui-design.md` | **Studio UI 设计**：从零新建模型的现状断点、欢迎页/三步向导、可变 Project 与 `project_*` 协议、空态分型与 CTA、DBML CodeMirror 6 扩展（高亮/补全/行内诊断）、TopBar/Chat/设置面板打磨、变更清单与验收标准、S1–S4 拆分、§9 已裁决（`models/<slug>`、不支持 DDL、设置面板、无参进欢迎页） | **v0.2（§9 已确认）** | — |

> ⚠ **一期执行基线已由 #7 重定**（2026-12-18 两轮裁决 D23–D34）：**一期只做 3NF 一档** —— Data Vault 与**星型模型整组延后二期**，连带 CV-003/005/006、XS-002 延后 → 一期检查 **138 → 93 条 · 12 → 10 组**（延后 **48** 条：ST 25 + DV 17 + CV-003/005/006 + XS-002/010 + RV-007）；**V3 聚合契约与 I1（caliber 可加性判据）随 Star 移二期**；duckdb / trino 改 **emit-from-model**；画布一期**只读渲染 + 双向定位**；**不做 git fork / 不整仓复制**（参考 govio-map 技术栈自建 + 定点移植）；**规则集配置化**（验收基线随 `checks.yaml` 的 enabled 集合浮动，规则可逐步补充）；**试点划归二期**。#1 / #2 / #3 已按 #7 §8 回改到位（**spec v1.1、清单 v1.1、定位附录已标注时点**）；本表第 1–6 行为 v1.0 立项时的原记录，与增补段冲突处以增补段与 #7 为准。

## 取证材料

| 目录  | 内容  |
| --- | --- |
| `probes/dbml/` | DBML `@dbml/core` 13.1.1 实测：语义 metadata 与 token 行列位置、四方言 DDL、SQL 逆向、多文件 `use * from`、`e.diags` 诊断形状、round-trip 类型引号缺陷（含 README 与复现命令） |
| `probes/dialects/` | 方言实测：node-sql-parser 5.4.0 方言矩阵（trino 可生成但不降级约束、duckdb 不支持）、DuckDB v1.5.6 逐条 DDL 执行验证、`duckdb_tables().sql` 丢 VARCHAR 长度 |

> 参考文档（**不在提案清单内**，故不占上表编号）：`docs/dbml.md`（DBML 是什么 + 语法速查，2026-12-26）、`docs/skills.md`（**Agent 技能设计**：两技能分工、单一事实源表、统一口径裁决，2026-12-29）与 `skills/dbml-authoring/`（编写指导：九条硬约束、排版模板、关系与多文件组织；附 `references/syntax-contract.md` 约束全表、`references/patterns.md` 可复制骨架）。

## 关键决策速查（详见主规格 §0 决策台账）

* 新仓 govio-model，骨架 fork 自 govio-map(D:\\work\\nodejs\\govio-map)；引擎在 Node 技术栈
* DSL = **DBML v2 + metadata 语义扩展**；模型文本为唯一真源，画布是视图
* 三档范式 **分层共存**（贴源 3NF / 集成 Data Vault / 集市星型），三档都校验，lowering 先做 3NF + Star
* 五方言：postgres / mysql / oracle（DBML 原生）+ duckdb（薄改写）+ trino（自研降级 emitter）
* 第一版逆向优先，交付**设计说明书（12 节）**；不做多角色评审流，评审走 **Git PR + 责任人映射**
* 一期门槛：**error 级 findings = 0**；Scorecard 分数一期只出分不阻塞，二期按试点分布定阈值
* 与公司现有治理平台（内部代号见主规格 §13）的边界：**不做**质量规则执行与调度、不做工单流、不自建标准库；**只读**接入其治理库（经 govio-cli 数据源通道），写侧只出文件由人导入；冲突以对方为执行权威

## 关键决策增补（2026-12-18 两轮 · D23–D34，详见路线图 §0）

上面速查中被本次裁决**修改**的四条：

* ~~骨架 fork 自 govio-map~~ → **D23**：不做 git fork、不整仓复制；参考 govio-map 技术栈**自建骨架**，安全件与会话/bundle/share **按需定点移植**；`package.json` `type: module`
* ~~三档范式分层共存、三档都校验、lowering 先做 3NF + Star~~ → **D27 + D29**：**一期只做 3NF 一档**；Data Vault 与星型模型整组延后二期（键位仍进 schema 占位）→ 一期 **93 条 · 10 组**；**V3 聚合契约与 I1 随之移二期**
* ~~duckdb（薄改写）~~ → **D25 + D32**：duckdb 与 trino **均走 emit-from-model**，DBML 原生只用于 postgres / mysql / oracle；trino 一期不出 `WITH`
* ~~一期 138 条一次做完~~ → **D30**：**规则集配置化**（`checks.default.yaml` + 工程级 `checks.yaml`），验收基线对 **enabled 集合**成立，规则可逐步补充而不改引擎

新增六条：

* **D24**：检查码编号以 **check-catalog 为唯一权威**（spec §5.1 有 15 处错位待回改）；需求变化允许重调，但走「码表单一真源 + `verify:catalog` 守漂移」
* **D26**：画布一期**只读渲染 + 双向定位**（A5），不做画布 → DSL 写回
* **D28**：需素材 / 图谱 / TDS 的检查统一 **async + 缓存 + 失败降 `unknown`**（不抛不重试不阻断）；编辑防抖只跑 Tier-0（43 条纯 DSL）
* **D31**：**试点划归二期**；一期出口 = `verify:a1 … verify:a10` 全绿
* **D33**：TDS 集成走**「标准结构 + SQL 取数配置」中转**（`tds-source.yaml` 定义 5 类实体标准字段 + 只读 SELECT + 结构自检）；CSV adapter 映射到同一结构（R18 降级，功能不减）
* **D34**：**DuckDB 内存自检进 CI**（A2 硬判据）