# Agent 技能设计（分工与内容）

> 面向 govio-model 的技能架构与口径基线 · 2026-12-29 · 落地见 `skills/`，加载接线见 `server/agent.ts`

**一句话**：本仓有 8 个技能、两个作者域 —— `skills/govio-model/` 管**流程与治理纪律**，
`skills/dbml-authoring/` 管**文本怎么写**；同一条事实只允许有一处展开，另一处只留一行指路。
本文是这两者分工与内容的**唯一裁决文档**，两边写法打架时以本文为准。

## 1. 谁加载、什么时候加载

| 项 | 值 |
|---|---|
| 技能根 | `skills/`（8 个目录，每个含 `SKILL.md`） |
| 接线 | `server/agent.ts` → `DefaultResourceLoader({ noSkills: true, additionalSkillPaths: [SKILLS_DIR] })` |
| 时机 | 会话**懒创建**：首次 prompt 才 import pi 并 `reload()` |
| 下发内容 | pi 只把 frontmatter 的 `name` / `description` 注入 system prompt；正文由模型按 description 的 `Use when` 自行 `read` |
| 关掉什么 | `noExtensions` / `noSkills`（不引用户全局技能）/ `noContextFiles` |
| 工具白名单 | `read` + `govio_check`（只读检查/评审）/ `govio_upsert_table` / `govio_set_metadata` / `govio_remove_table` / `govio_reverse_source` —— 没有 edit/write/bash，「只能经 `govio_*` 出提案」是**代码强制**，不是提示词约束 |
| 打包 | `package.json` `files` 含 `skills`，随 npm 包分发（`REPO_ROOT` = 安装包根） |

**两个作者域**（git 口径不同，别搞混）：

| 域 | 目录 | git | 说明 |
|---|---|---|---|
| 本仓自写 | `skills/govio-model/`、`skills/dbml-authoring/` | ✅ 跟踪 | 本仓维护，改口径要过本文 |
| 外部同步 | `skills/govio/`、`govio-eda`、`govio-meta`、`govio-observe`、`govio-query`、`govio-reconcile` | ❌ 不跟踪（`.gitignore` `skills/*` + 两条 `!` 白名单） | 由 govio-cli 同步更新，**不要在本仓改**（改了也会被覆盖） |

> `.agents/skills/` 已于 2026-12-29 清空删除：那批技能是给 Studio 用的，不是给会话 agent 用的。

## 2. 分工（两技能的边界）

| 维度 | `govio-model` | `dbml-authoring` |
|---|---|---|
| 一句话 | **能不能建、按什么证据建、诊断怎么消化** | **这段文本该怎么写** |
| 典型问题 | 「这条关系没证据，能写吗」「error findings 怎么清」「逆向产物怎么进提议区」「Scorecard 人判怎么出证据」 | 「复合外键怎么写」「审计列要不要 partial」「多文件怎么摆」「这行缩进对不对」 |
| 不管 | 语法细节、排版、示例写法 | 提案流程、三态、证据纪律、门槛、Scorecard |
| 互相引用 | 开头声明分工，DSL 细节一律指 `skills/dbml-authoring` | 开头声明分工，流程纪律一律指 `skills/govio-model/SKILL.md` |

**冲突裁决顺序**：`docs/skills.md`（本文）→ `src/dsl/metadata.ts` 的 `META_KEYS`（键的机器权威）→
两份 SKILL.md。SKILL.md 之间不互相「以我为准」。

## 3. 单一事实源（防再漂移的关键表）

同一条事实**只在一处展开**，另一处只准写一行指路。这条表就是判据。

| 内容 | 唯一出处 | 另一处怎么写 |
|---|---|---|
| 语法硬约束（`dbmlv2`、一列一行、引号、注释字符） | `dbml-authoring/references/syntax-contract.md` §1–2 | govio-model 一行指路 |
| 值类型 string/number/bool、列表/依赖/JSON 编码 | `syntax-contract.md` §2–3 | govio-model 铁律#4 只留「值只接受 …」一句 |
| 键位置与允许值（`META_KEYS.targets` 的镜像） | `syntax-contract.md` §4 | 别处只指路 |
| 类型与命名判据（CM-001/002/003/004/007/008） | `syntax-contract.md` §5 | — |
| 诊断码 → 修法（`DSL-*` / `META-*`） | `syntax-contract.md` §6–7 | `validation-loop.md` 只留**流程层**行（规则 unknown 怎么处理） |
| 可复制骨架（工程 / 表 / 关系 / partial / 示例 / 注释） | `dbml-authoring/references/patterns.md` | — |
| 工程清单 `model.yaml` 形状、项目级键 | `govio-model/references/model-yaml.md` | `syntax-contract.md` §4 只列键位置，不复制 YAML |
| 校验-修正循环（读诊断 → 修的顺序 → 工具回喂） | `govio-model/references/validation-loop.md` + SKILL.md 摘要 | — |
| 无证据不建构件（R9）、三态、逆向提议区、Scorecard 人判三类 | `govio-model/SKILL.md` | — |
| 键的**机器**权威（新增/改键） | `src/dsl/metadata.ts` 的 `META_KEYS` | 两份 skill 都只引用，不复制键表 |

**新增内容的落点**：写一段新规则前先查本表 —— 已有唯一出处就**加一行指路**，没有才新建；
新建后立刻把本表补上，否则下次又会两处各写一遍。

## 4. 统一口径（2026-12-29 修订，两份 SKILL.md 已按此对齐）

以下是原先两份技能**互相矛盾或重复**的地方，已裁决如下。

### 4.1 工程目录布局

| 用途 | 约定 | 依据 |
|---|---|---|
| 手写工程 | `models/<slug>/`，一主题域一文件 `models/<slug>/<domain>.dbml`，入口 `main.dbml` | `models/sample/`（M1 出口判据、`verify:determinism` 输入）、Studio 新建向导 `models/<slug>` |
| 工程清单 | `models/<slug>/model.yaml` | 同上 |
| 逆向产物 | `models/<slug>/reverse-<source>.dbml`，由 `govio_reverse_source` 写入 | `server/tools.ts:484` `proposalPath: reverse-${datasource}.dbml`、`models/demo01/` |
| 层 | 用表头 `layer` 键区分，**不按 layer 拆目录** | 一期只有 `source` 一档（D29），按层拆没有信息量 |

> 已知偏差：`models/crm/source.dbml` 是早期样例，走 `models/<domain>/<layer>.dbml`，与上表不符；
> 它是 A6 契约测试输入，**不动**，仅在此登记。

### 4.2 其余裁决

| 项 | 裁决 | 原先的分歧 |
|---|---|---|
| `dependencies` 多条分隔符 | **`,`**，条内复合决定子用 `+`（`id+city>region`） | 原 `dsl-and-metadata.md`（已并入 `model-yaml.md`）写成 `;` —— **错**，`src/dsl/metadata.ts:158` 是 `split(",")` |
| 逆向关系的基数 | 恒 `cardinality: "unknown"`，不自行升级；ref 级回填见 `src/reverse/pipeline.ts:418` | 两份 skill 一致，**核对无分歧**（`?<?` 不是逆向产物的写法） |
| 键位置表 | 以 `syntax-contract.md` §4 为准（对齐 `META_KEYS.targets`） | 原 `dsl-and-metadata.md` 的表缺 `definition`/`evidence`/`confidence`/`charset` 等 8 个键 |
| 键注册表指针 | `src/dsl/metadata.ts` 的 `META_KEYS` | `govio-model` 铁律#4 写的「§4 注册表」是**坏指针**（该文件没有 §4） |
| 诊断码表 | `syntax-contract.md` §6–7 一份 | 原先三处各一份（govio-model 正文、`validation-loop.md` §4、`syntax-contract.md`） |

## 5. 内容清单（现状逐节）

### 5.1 `skills/govio-model/`

| 文件 | 节 | 内容 |
|---|---|---|
| `SKILL.md` | 分工 | 与 dbml-authoring 的边界 + 冲突裁决顺序 |
| | 铁律 5 条 | R9 无证据不建构件 · 修改只能经 `govio_*` · 三态 · 键权威与值类型 · 项目级键进 `model.yaml` |
| | DSL 书写口径（指路） | 只留 F6 / 关系独立 `Ref:` 行 / 类型小写 / 逆向 `Metadata Table` 块等**必须在此可见**的事实，细节指 dbml-authoring |
| | metadata 继承约定（R14） | 表级 > 主题域级 > 工程级；不要逐表复制 |
| | 校验-修正循环 | DSL- → META- → 规则 findings 的顺序与 error/warn/info 分层 |
| | 逆向 / 提议区（M6） | `pending`、基数 unknown、evidence 白名单、confidence < 0.6 留提议区、RV-006 |
| | Scorecard 人判三类 | Abstraction / Readability / Definitions 的问法、依据、产出格式 |
| `references/validation-loop.md` | 1–5 | `e.diags` 形状 · 修的顺序 · 工具回喂 · 流程层根因 · 不要做的事 |
| `references/model-yaml.md` | — | `model.yaml` 最小形状 + 项目级键表；编码/位置/诊断**已移交** `syntax-contract.md` |

### 5.2 `skills/dbml-authoring/`

| 文件 | 节 | 内容 |
|---|---|---|
| `SKILL.md` | 0 | 九条硬约束（违反必报错，含诊断码） |
| | 1 | 格式模板 + 排版约定（键序 / 字段序 / 缩进 / 空行） |
| | 2 | 审计字段 `TablePartial`（适用条件、实测限制、复用优先级） |
| | 3 | 表间关系（独立 `Ref:` 行、四种算子、可选性、复合 FK、跨文件、命名块） |
| | 4 | 多文件组织（目录树、入口、`use` 不传递、循环 import、逆向产物） |
| | 5 | 示例数据（值域 metadata > Enum > `records [example]`） |
| | 6 | 注释书写（文件头 / 表级「为什么」 / 行尾 / TODO 责任人） |
| | 7 | 交稿前自检 12 条 |
| | 8 | 参考表（指回 syntax-contract / patterns / metadata.ts / docs） |
| `references/syntax-contract.md` | 1–7 | 语法层选择 · 值与引号 · 编码 · 键位置与允许值 · 类型命名判据 · 诊断码 · 常见报错 |
| `references/patterns.md` | 1–7 | 完整工程骨架 · 表块 · 关系 · partial · 示例 · 注释 · ❌/✅ 对照 |

### 5.3 外部同步技能（不在本仓维护）

`govio`（主控路由）、`govio-query`、`govio-meta`、`govio-observe`、`govio-eda`、`govio-reconcile` ——
元数据/指标/标准查询、知识图谱维护、探查比对、EDA、对账。**内容与 git 均由 govio-cli 侧负责**，
本仓只保证：目录名 = frontmatter `name`、description 有「何时用」、正文引用的 `references/` 存在
（`tests/skills/skill.test.ts` 按目录参数化守这些）。

## 6. 与 spec §10 的对应

spec §10 要求 `skills/govio-model/` 覆盖「DSL 书写规范、metadata 键约定与继承、校验-修正循环、
Scorecard 人判三类的证据化提问、禁止无证据构件」。分工后对应关系：

| spec §10 要求 | 落在哪 |
|---|---|
| 禁止无证据构件（R9） | `govio-model/SKILL.md` 铁律#1 |
| metadata 继承 | `govio-model/SKILL.md` R14 |
| 校验-修正循环 | `govio-model/SKILL.md` + `references/validation-loop.md` |
| Scorecard 人判三类 | `govio-model/SKILL.md` |
| DSL 书写规范 / 键约定 | `govio-model/SKILL.md` 保留**指路段**（满足 §10 的可发现性），细节在 `dbml-authoring` |

即：§10 要求的是「Agent 找得到、用得上」，不要求全部细节都堆在同一个文件里。

## 7. 维护规则

1. 改口径先改**本文**，再改两份 SKILL.md —— 不许只改一边（`tests/skills/skill.test.ts` 只守
   frontmatter 与「文件存在」，**守不住口径一致**，别指望它）。
2. 外部同步的 `govio*` 技能：**不要改**，改了会被覆盖；要改去 govio-cli 侧。
3. 新增技能目录：目录名 = frontmatter `name`，description ≥ 60 字且写明「何时用」，
   正文引用的 `references/*.md` 必须真实存在 —— 这三条有测试守。
4. 新增内容前查 §3 单一事实源表；表里没有才新建，建完立刻回填该表。
