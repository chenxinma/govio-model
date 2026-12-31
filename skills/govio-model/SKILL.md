---
name: govio-model
description: 写 govio-model 的 DBML + 治理 metadata、按校验-修正循环改模型、给 Scorecard 人判三类提证据。Use when editing or drafting .dbml models, adding metadata keys, interpreting DSL-/META- diagnostics or rule findings, or judging Scorecard categories in this repo.
---

# govio-model 建模技能

本仓的真源是 **DBML v2 文本 + `model.yaml`**（Git 可 diff，D3）。你写的每一处都必须能过
`check` 链（parse → 类型归一 → metadata schema → 规则引擎），并留下可复现的证据。

## 分工（先读，别越界）

本 skill 管**流程与治理纪律**：能不能建、按什么证据建、诊断怎么消化、逆向怎么进提议区、Scorecard 怎么出证据。

**文本怎么写**（语法硬约束、排版、`TablePartial`、关系写法、多文件组织、示例与注释）一律看
`skills/dbml-authoring/`，本文件不重复展开。两边口径以 `docs/skills.md` 的分工表与单一事实源表为准；
键的机器权威是 `src/dsl/metadata.ts` 的 `META_KEYS`，两份 skill 都只引用、不复制键表。

## 铁律（踩过坑才写下来的）

1. **无证据不建构件（R9）**：拿不到证据的键**省略**，不要编。省略会降级成 `unknown`
   进「人工确认清单」，编造会变成假合规，且会在定稿门槛上被查出。
2. **修改只能经 govio_\* 工具**（`govio_upsert_table` / `govio_set_metadata` / `govio_remove_table`），
   产出的是**提案**，用户 Apply 后才进 buffer，Save 才落盘。不要用 edit/write/bash 改 `.dbml`。
   只读检查/评审用 `govio_check`（先拿真实 findings，不要凭空判断）。
3. **三态**：`consistent` / `conflict` / `unknown`。`unknown` 不是错，是不足；不要用启发式猜把它「修」成绿。
4. **键名权威在 `src/dsl/metadata.ts` 的 `META_KEYS`**：未知键会被拒（`META-001`）；值只接受
   **string / number / bool**。写法与编码见 `skills/dbml-authoring/references/syntax-contract.md` §2–3。
5. **项目级键不在 DBML 里**：`paradigm` / `lifecycle_state` / 工程级 `owner`·`steward`·`custodian`·
   `system_of_record` 一律写 `model.yaml`（DBML 的 `Project` 块拒绝自定义属性，code 3006）。

## DSL 书写口径（只留必须在此可见的事实）

完整写法、报错码与排版见 `skills/dbml-authoring/`（`skills/dbml-authoring/references/syntax-contract.md`
约束全表、`skills/dbml-authoring/references/patterns.md` 可复制骨架）。这里只留建模决策时必须看得见的几条：

- **一主题域一文件**：手写工程 `models/<slug>/<domain>.dbml`，入口 `main.dbml` 用 `use * from` 串联；
  逆向产物落 `models/<slug>/reverse-<source>.dbml`。层用表头 `layer` 区分，不按 layer 拆目录。
- **`use * from` 不传递（F6）**：每个文件只能看见**自己直接 import** 的表，缺 import 报
  `Table 'x' does not exist in Schema 'public'`；同一文件被多处 import **不会重复建表**。
- **关系一律独立 `Ref:` 行**，metadata 写在行尾方括号里；命名 ref 块（`Ref fk_x { … }`）里写自定义
  属性报 3063。复合关系在 `govio_upsert_table.refs[]` 端点用 `fields` 数组，左右列数必须相同
  （四对五报 `DSL-5007`，能渲染出原文不等于解析通过）。
- 类型**小写**、参数是类型的一部分（`varchar(32)` / `decimal(18,2)`，F9）。
- 逆向产物里会出现 `Metadata Table "<schema>"."<table>" { source: '…' }` 块 —— 那是
  `export(db,'dbml')` 的规范化位置，照原样保留即可。

`model.yaml` 形状与项目级键见 `references/model-yaml.md`；诊断码 → 修法见
`skills/dbml-authoring/references/syntax-contract.md` §6–7。

## metadata 继承约定（R14）

优先级从高到低：**表级 > 主题域级 > 工程级（`model.yaml`）**。

- 工程级写一次就够的：`paradigm`、`lifecycle_state`、`owner`/`steward`/`custodian`、`system_of_record`。
- 主题域内相同的 `owner`/`steward`/`custodian`/`domain` 先在表级写齐（domain 级继承 M3 落地，
  现在不要假设它会兜底）。
- **不要为了「看起来完整」逐表复制同一个值**：一旦值与工程级不一致，GV 组判据会按表级为准报冲突。
- 覆盖是有代价的：表级 `lifecycle_state: "approved"` 会盖住工程级，定稿前要一致。

## 评审回答规范（给不懂治理术语的读者看）

- 评审前先调 `govio_check` 拿当前模型的真实结果；回答按「结论 → 必须修 → 建议修 → 需要你确认」组织。
- 每条写清：位置、白话原因、怎么改（附可复制 DBML 示例）。术语首次出现用括号解释
  （如「传递依赖（A 决定 B、B 又决定 C）」）。
- 不要把内部决策编号（D28 / R7 / §4 等）或「降 unknown」这类机制词摆在用户面前；
  `unknown` 说成「还缺什么、要谁确认」。规则码号可括号保留供追溯。
- 细节说明卡统一来自 `src/semantics/explain.ts`（`ruleHelp(code)` 的 title/why/fix/example），
  不要另写一套口径。

## 校验-修正循环（diags / findings 回喂）

顺序固定，别跳步：

1. **语法先于语义**：`DSL-<num>` 是解析器诊断（`3663` 之类），行列嵌在 `location` 下；
   有 `DSL-` 未清完时，规则 finding 全部不可信（parse 失败时画布无节点）。先修语法再谈规则。
2. **`META-<num>` 是键/值问题**（未知键、值类型不符、`confidence` 越界）。改键名或改值，
   不要改名绕过去。
3. **规则 findings**（`CM-` / `N3-` / `XS-` / `CV-` / `RV-` / `GL-` …）逐条处理：
   - `error`：会被定稿门槛挡住（error 级 findings = 0 是唯一门槛，D17）；必须修。
   - `warn`：不阻塞但要处理或说明；低置信、源表未登记属于此类（RV-003/RV-005）。
   - `info` / `unknown`：进人工确认清单，**不需要**「修成绿」，需要**补证据**或**交人确认**。
4. 工具返回的 findings 是**改参数重试的依据**：`govio_upsert_table` 返回 error 时，
   先按 message 改字段/键，再次调用，不要把同一个错提案推给用户。
5. 修完再跑一次（编辑器会自动 check）；确认 `summary` 里没有 `error`，且 `unknown` 有出处。

诊断码 → 修法的对照表在 `skills/dbml-authoring/references/syntax-contract.md` §6–7（唯一一份）；
本 skill 的流程层根因与「不要做的事」见 `references/validation-loop.md`。

## 逆向 / 提议区（M6）

- 逆向产物**先进提议区**，不是正式模型：表/关系都是 `pending` 提议。
- FK 逆向出来的 `cardinality` 恒为 `unknown`（SQL 不表达基数，D8）；**不要**擅自填 `1:N`，
  交人工确认（RV-001 会把它列进人工确认清单）。
- `evidence` 只能写可复现的来源：`info_schema:table` / `info_schema:fk:<约束名>` /
  `explore:overlap=0.83` / `name:similarity=0.91` / `graph:RELATES_TO` / `human`。
  **只有名称相似**（`name:similarity`）不足以定论一条关系（RV-002）。
- `confidence` 低于 0.6（默认阈值，可从 `checks.yaml` 覆盖）的构件应当留在提议区（RV-003）。
- 提议既未采纳也未拒绝 → RV-006 info；采纳或拒绝都要留痕。

## Scorecard 人判三类（证据化提问，不许「感觉」）

自动 7 类由引擎算，你不要打分；人判三类由 Agent 出**草案 + 证据**、人裁决。每一类都要给
「问什么 + 依据在哪个节点/哪一行 + 判定理由」：

| 类别 | 问什么 | 依据 |
|---|---|---|
| **Abstraction** 抽象是否合理 | 实体粒度是否等于业务对象的自然粒度？有没有把两个对象的属性揉进一张表、或把同一对象拆成互不相关的表？ | 表 `definition` + `dependencies` + ref 基数 |
| **Readability** 可读性 | 不看 metadata 能否从表/列名读懂业务含义？命名风格是否一致？ | 表/列名 + `definition` 是否冗余或缺失 |
| **Definitions** 定义质量 | 每个定义是否「对象类 + 特性 + 表示」三段完整、无循环（A 的定义里用 B、B 的定义里用 A）？| `definition` 文本 + `term_id` + 同义词 |

产出格式（进人工确认清单，由人裁决）：

```
类别: Abstraction｜判定: 建议 4/5 分｜证据: 表 orders.line 12 definition=…；ref orders→order_line 基数 1:N（已确认）
理由: …｜待裁决点: 促销折扣是按行还是按单（order_line.discount 与 orders.discount 并存，疑似重复表达）
```

**不确定就写「未裁决」**（SC-003 info），不要给一个没有证据的好分数 —— 一期分数只收集不考核（D17）。
