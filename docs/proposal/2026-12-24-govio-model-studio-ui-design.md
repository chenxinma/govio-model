# govio-model Studio UI 设计：从零新建模型与 DSL 编辑器

> 2026-12-24 · 状态：**已确认（v0.2，§9 已裁决）** · 承接 spec v1.1 / roadmap v1.1（D23–D34）
>
> 范围：三栏工作台（左 DSL 编辑 | 中画布 | 右 chat）的**首启/新建模型流程**与**DSL 编辑器能力**。
> 不含：画布 → DSL 写回（D26 延后）、Star/Data Vault 档位（D29 延后）、多人协作与分享。

## 1. 问题：当前 UI 无法「从零开始」

现状（2026-12-24 代码实测）：

| # | 断点 | 证据 |
|---|---|---|
| 1 | 工程在服务端启动时固定 | `server/serve.ts` 的 `--project` 只读一次；`loadProject()` 要求 `model.yaml` 已存在，否则抛错；dev 固定 `GOVIIO_PROJECT ?? models/sample`；`ws-handler` 里 `project` 是闭包常量 |
| 2 | 没有新建工程/骨架的能力 | 无创建 `model.yaml` + 入口 DBML 的入口；ws 协议（`shared/ws-protocol.ts`）没有 project 列表/新建/切换消息 |
| 3 | 空工程没有引导 | `CanvasPane` 的 `!model` 分支只有一行 `模型为空或 parse 失败`，把「等待 check / 空模型 / parse 失败」混为一种；DSL tabs 为空无新建；Chat 空态只有一句提示；agent 未配置要到首条消息才报错 |
| 4 | 首次建模反馈弱 | 保存靠 TopBar 逐文件按钮（无 Cmd+S / 无 beforeunload）；协议有 `abort` 但无 Stop 按钮；findings 只在列表、无行内标记；DBML 编辑器用 `@codemirror/lang-sql` 高亮，语法语义不对；`model.yaml` 不在可编辑闭包，清单类 finding 在 `DslPane` 里是 disabled 灰行 |

结论：零到一目前靠手工建目录、写 YAML、重启 server，再用 chat 让 agent 建表。roadmap M6 已承诺「首启向导（模型来源 + 范式档位 + 素材导入）」，本文把它展开为可实施设计。

## 2. 目标与非目标

**目标（本次落地，顺序即优先级）**

1. 三栏之前有「欢迎/工程入口」；支持 **新建模型**、打开已有工程、切换最近工程。
2. 新建向导：模型来源 → 名称/入口 → 范式说明，生成 `model.yaml` + 入口 DBML 骨架并进入 studio。
3. 空态分型 + CTA；首次进入能把第一张表建出来（手写 / 模板 / 让 agent 起草）。
4. DSL 编辑器在 CodeMirror 6 上补 **DBML 语言支持**：正确高亮、上下文自动补全、findings 行内诊断、metadata hover/补全。
5. 首次建模过程的最小反馈：Cmd+S / 保存态 / 未保存拦截 / Chat 引导 prompt / Agent 未配置横幅 / Stop 按钮。

**非目标**

- 画布拖拽写回 DBML（D26 仍延后）；画布仍只读渲染 + 双向定位。
- Star / Data Vault 档位选择 UI（D29 延后，一期固定 3NF，向导只说明不提供假选项）。
- 素材 T1–T4 的完整校验与覆盖矩阵 UI（M3/M6 后续，向导只留入口占位或直接隐藏）。
- 会话持久化、bundle、分享、多用户并发（按需另行移植）。

## 3. 设计原则

- **模型文本是唯一真源**：新建/编辑最终都落到 `model.yaml` + `*.dbml` 文件；UI 不引入第二份存储。
- **draft 纪律不变**：新建向导产出的文件进入 draft buffer 还是直接写盘，见 §4.3（建议走现有 `save` 守卫）；Agent 仍只能走 proposal。
- **确定性不变（A1）**：新建生成的 YAML/DBML 字节确定（固定键序、LF 换行、无时间戳）；同输入同输出。
- **单端口同源 `/ws` 不变**：不引入 HTTP API 与双端口。
- **视觉沿用 `docs/design.md`**：无新色相；状态用字母徽标（E/W/I/U）与既有 pill/tab 组件。

## 4. 方案

### 4.1 服务端：Project 可变 + 工程管理协议

`server/ws-handler.ts` 的 `project` 由闭包常量改为单连接内的可变引用（默认指向启动时载入的工程）：

```ts
// 现状：setupWebSocket(server, project) 捕获 project 常量
// 改为：一个 session 状态对象，ready/check/save/工具都读当前 project
interface StudioState { project: Project | null; lastDrafts: Record<string, string>; }
```

新增协议消息（`shared/ws-protocol.ts`，同一 `type` 判别纪律）：

```ts
// C → S
| { type: "project_list" }                         // 启动/欢迎页拉最近工程
| { type: "project_create"; name: string; entry: string; source: NewProjectSource }
| { type: "project_open"; dir: string }            // 工程目录（仓库根相对或绝对，服务端守卫）
// S → C
| { type: "project_list_result"; projects: ProjectSummary[] }
| { type: "ready"; /* 现有字段不变，新增 catalog?: DslCatalog */ }
| { type: "project_error"; message: string; code: string }
```

`NewProjectSource`（向导第一步）：
- `{ kind: "blank" }`：空骨架
- `{ kind: "dbml"; text: string }`：粘贴的 DBML 作为入口文件内容（经 parse 校验，报错时留在向导内定位）
- **不支持**：SQL DDL 粘贴导入、素材 T1–T4 导入与 observe 逆向**本期不做**（M3/M6 后续再接；向导里不出现灰置选项）

服务端职责（`server/project.ts` 扩展）：
1. `listProjects()`：扫描仓库 `models/*/model.yaml`（唯一来源，不维护额外登记文件）；返回 `{ name, dir, entry }`，按 name 排序（确定性）。
2. `createProject({ name, entry, source })`：
   - 目录 = `models/<slug>`（slug 由 name 规范化，重名报错不覆盖）；
   - 写 `model.yaml`（`name / version: "1.0.0" / paradigm: 3nf / inputs.entry`，键序固定，无时间戳）与入口 `*.dbml`（blank = 只写注释头；dbml/ddl = 内容）；
   - 经 `loadProject` 校验后才能切换当前工程，失败回滚已创建目录。
3. `openProject(dir)`：仅允许 `models/*` 子目录（`project_list` 给出的集合），拒绝越界；`loadProject(dir)` 失败回 `project_error`。
4. 切换工程时清空 `lastDrafts`、重置 agent 会话上下文（新增 `server/agent.ts` 的 `resetSession()`；工具闭包读当前 project）。
5. `server/serve.ts`：`--project` 改为可选；**无参启动时不 loadProject，直接进欢迎页**（由 `project_create/project_open` 装载）；带 `--project` 时行为与现状一致（直接进入该工程）。

### 4.2 欢迎页与新建向导

```
┌─ 欢迎（无当前工程 / 首次打开）──────────────────────────┐
│  govio-model Studio                                      │
│  数据建模治理工作台 · 一期 3NF                            │
│  [ 新建模型 ]  [ 打开已有工程 ▾ ]                          │
│  最近工程：customer-crm · models/sample · …              │
└──────────────────────────────────────────────────────────┘
```

- **何时显示欢迎页**：`serve.ts` 无 `--project` 启动、或连接后无当前工程时直接显示（不是 modal 叠在三栏上）；已有工程（带 `--project` 或上次未关）直接进三栏。用户从 TopBar「工程 → 新建/打开」时以全屏 modal 出现。
- **新建向导（3 步，单 modal，可后退）**：
  1. **模型来源**：空白起步 / 粘贴 DBML（粘贴项给等宽 textarea + 即时 parse 校验提示）；DDL 导入、素材导入与逆向本期不出现。
  2. **工程信息**：模型名（必填，slug 预览）、入口文件名（默认 `main.dbml`）；显示将创建的两个文件预览（只读，等宽）。
  3. **范式档位**：固定 3NF，展示一句说明（“一期仅支持贴源 3NF；Star / Data Vault 二期”）+ 创建按钮。
- 提交走 `project_create` → 服务端成功回 `ready` → `store.ingestReady` 后自动发空 `check`，进入三栏；失败在向导内展示 `project_error`，不关闭 modal。
- 引导生成的文件**直接作为磁盘真源创建**（不是 draft）；之后的编辑仍走 draft → check → save。

### 4.3 空态分型与第一张表

`CanvasPane`/`DslPane`/`ChatPane` 共享一个空态呈现规则：

| 状态 | 判定 | 呈现 |
|---|---|---|
| 等待检查 | `connected && anchors === null` | 骨架/“正在校验…”（非错误文案） |
| parse 失败 | `anchors !== null && model === undefined` | 画布中央：错误卡片 + `DSL-*` 诊断列表（可点跳转）；不放“模型为空” |
| 空模型 | `model` 存在但 0 张表 | 画布中央：**「还没有表」** + 3 个 CTA：`让 Agent 起草第一张表`（预填示例 prompt 到 chat）、`手写 DBML`（聚焦编辑器）、`粘贴 DBML`（打开粘贴 modal 替换当前 entry buffer）；下方 3 条示例 prompt pill |
| 正常 | 有表 | 现有画布 |

- DSL tabs 栏右侧加 `+`（新建 `*.dbml` 文件到工程；先插入编辑器 buffer，走既有 save 写盘；文件名经同一个路径守卫）。
- 画布工具条（左上角 overlay）加 `+ 新建表`：插入 `Table` 模板到当前 entry 的 buffer（或把预填 prompt 发给 chat），**不做画布拖拽编辑**。
- 无工程时的 `ready` 之前不发 `check`，store 增加 `phase: "welcome" | "loading" | "studio"` 状态，避免半空的三栏闪烁。

### 4.4 DSL 编辑器：是否引入 React DSL 编辑器组件

**结论：没有可直接用的成熟 React DBML 编辑器组件。保留 CodeMirror 6（`@uiw/react-codemirror`），在仓内补一层 DBML 语言扩展；不引入 Monaco / Ace / 第三方 DBML 编辑器壳。**

选型对比：

| 方案 | 结论 | 理由 |
|---|---|---|
| 现有 SQL 模式（`@codemirror/lang-sql`） | 替换 | DBML 不是 SQL：`Table x { ... [pk, metadata: ...] }` 被 SQL 高亮误判，且补全候选全是 SQL 关键字 |
| CodeMirror 6 + 自写 DBML 扩展 | **采用** | 已装依赖，增补仅 `@codemirror/language` 已有、`@codemirror/autocomplete`（随 basicSetup 已有）、`@codemirror/lint`（补装一个官方插件）；包体小、与现有主题/高度链（styles.css §注意）兼容 |
| Monaco Editor | 不采用 | 体积/worker 配置与单端口 Vite 不匹配；仍需自写 Monarch DBML 语法与补全；对编辑单文件 DBML 收益低 |
| Ace / react-ace | 不采用 | 生态老旧、主题体系与设计系统不一致 |
| DBML 专用编辑器/语言服务器 | 无可用件 | `@dbml/core` 只有 parser/renderer，无 LSP/编辑器组件；dbdiagram.io 为闭源产品不可嵌入 |

**DBML 扩展的三块能力（`, web/src/dsl-lang/`）**

1. **语法高亮**（`web/src/dsl-lang/dbml.ts`）：`StreamLanguage.define(dbmlStreamParser)` 轻量 tokenizer —— 关键字（`Table / as / Ref / Enum / TableGroup / Project / Note / indexes / partial / }` 与 `[pk, not null, unique, default, increment, ref, note]` 属性）、类型名、字符串、注释 `// /* */`、数字、行首结构词。不追求完整 Lezer grammar（S3 再升级）。
2. **自动补全**（`web/src/dsl-lang/completions.ts`）：`autocompletion({ override: [...] })` 按光标上下文给候选：
   - `Ref:` 行：`tableName.fieldName` 来自当前 `model` / `anchors.fields`（已随 `check_result` 到达前端，零新依赖）；
   - `Table`/`TableGroup` 块内：已有表名/字段名引用、DBML 片段（`Table`、`Ref`、`TableGroup` 模板）；
   - `[ ... ]` 属性块内：DBML 属性 + **metadata 治理键**（来自 `ready.catalog.metadataKeys`，服务端从 `META_KEYS` 下发，前端不直接 import `src/`，保持 shared 零运行时依赖纪律）；
   - 类型位置：`ready.catalog.typeHints`（`config/naming.default.yaml` + 常见类型）。
3. **诊断与悬停**：`@codemirror/lint` 把 store 里本文件的 `findings` 映射为 diagnostics（`severity: error/warn/info/unknown → Error/Warning/Info/Hint`，位置用 `line/column`；`line` 超界 clamp）；hover 在 metadata 键上显示 `META_KEYS` 的说明/取值示例（由 catalog 下发文案）。

数据契约变更（最小）：`ready` 消息追加可选 `catalog?: { metadataKeys: { key; targets; valueType; hint? }[]; typeHints: string[] }`，旧前端忽略未知字段不破协议（§2 纪律）。补全与 lint 全部在前端计算：**不增加 ws 往返**；服务端 debounce check 仍返回权威 findings。

**不做**：语义定位跳转（Ref → Table）本期不做（留待 S3）；跨文件补全的索引仍用单一 `model` 闭包结果。

### 4.5 首次建模过程的反馈打磨

- **TopBar**：工程名 → 可点击下拉（新建 / 打开（`models/*` 列表））；保存区显示「已保存 / 未保存 n 个文件」+ 主按钮「全部保存」；四态计数（E/W/I/U）带既有 `sev-*` 徽标并可点击筛选 findings；`Cmd/Ctrl + S` 保存全部脏文件；`beforeunload` 脏文件拦截。`Save` 仍逐文件发 `{type:"save"}`。
- **工程设置**：`model.yaml` 通过设置面板编辑（名称、entry、checks.yaml 是否存在），保存走同一 `save` 路径，不再以 disabled finding 形式无入口；或最小方案把 `model.yaml` 加入 `ready.files` 闭包作为可编辑 tab —— 采用面板（避免在 DSL tabs 里混 YAML 与 DBML）。
- **Chat**：空态按阶段给 3–5 条可点击示例 prompt；`agentStatus === "running"` 显示 Stop 按钮发 `{type:"abort"}`；agent 未配置（拿不到 session/模型）在服务端回 `chat_status(error)` / `error` 后显示明显横幅 + 配置指引入口（**启动期探测本期延后**：不在连接时探测，首次 prompt 发起失败后才暴露）；`tool_end` 的成功/失败映射到 chat tool 行（成功 ✓ / 失败 ✗）。
- **Findings 面板**：行内诊断之外，finding 行保持点击定位；非 DBML 闭包（model.yaml、规范包、码表）的 finding 不再 disabled，改为可打开对应设置面板或文档抽屉。

## 5. 变更清单（文件级）

| 文件 | 变更 |
|---|---|
| `server/project.ts` | `listProjects / createProject / openProject`；路径守卫扩为「允许根」集合；生成的 YAML/DBML 骨架模板（固定键序） |
| `server/ws-handler.ts` | `project` 改可变状态；处理 `project_list / project_create / project_open`；`ready` 带 `catalog`；切换时清 drafts/会话 |
| `server/agent.ts` | `resetSession()`（切换工程用） |
| `shared/ws-protocol.ts` | 新增 4 条消息 + `DslCatalog` 类型 |
| `web/src/store.ts` | `phase` 状态、`projectList`、`catalog`、`ingestReady` 扩展到欢迎/切换、`pendingProject` 错误 |
| `web/src/hooks/useWs.ts` | 分发新消息；welcome 阶段不自动 check |
| `web/src/components/WelcomeScreen.tsx` | 新建/打开/最近工程 |
| `web/src/components/NewProjectModal.tsx` | 三步向导 |
| `web/src/components/CanvasPane.tsx` | 空态分型 + CTA + 画布工具条 `+ 新建表` |
| `web/src/components/DslPane.tsx` | tab `+`；挂 DBML 语言扩展 + lint + autocomplete |
| `web/src/dsl-lang/dbml.ts` | DBML StreamLanguage tokenizer |
| `web/src/dsl-lang/completions.ts` | 上下文补全源（表/字段/metadata/片段） |
| `web/src/dsl-lang/lint.ts` | findings → CodeMirror diagnostics |
| `web/src/components/TopBar.tsx` | 工程下拉、保存态、Cmd+S、可点计数 |
| `web/src/components/ChatPane.tsx` | 示例 prompt、Stop、未配置横幅、tool_end 状态 |
| `web/src/components/ProjectSettings.tsx` | model.yaml 最小表单 |
| `web/package.json` | 增 `@codemirror/lint`（官方小件）；`@codemirror/lang-sql` 移除（若无其他使用） |
| `scripts/smoke-studio.ts` | 增加 `project_create → check → save` 冒烟；最近工程列表断言 |
| `docs/proposal/index.md` | 登记本文档 |

## 6. 验收标准

1. 无参启动 `node server/serve.ts`：前端直接进欢迎页，不报错；新建向导走完 blank 来源能在 `models/<slug>/` 生成 `model.yaml` + 入口 DBML，并进入三栏；`check` 返回 0 表。
2. 向导 粘贴 DBML 来源：合法内容直接建表渲染；非法内容留在向导内并解释行列。带 `--project models/x` 启动则直接进入该工程，行为与现状一致。
3. 空模型画布显示「还没有表」+ 3 个 CTA，不再出现「模型为空或 parse 失败」的混合文案；parse 失败显示诊断列表且可点回行。
4. DSL 编辑器：DBML 高亮不再把 `Table`/属性块按 SQL 渲染；`Ref:` 行输入表名出现候选；`[...]` 内出现 metadata 键候选；错误 findings 在编辑器内可见。
5. Chat：running 时能 Stop；未配置模型时，prompt 返回 `chat_status` / `error` 后显示明显横幅（启动期探测本期延后，不在进入时探测）；空格后示例 prompt 可一键填入。
6. `npm run verify` 全绿（含新增 studio 冒烟）；`web` typecheck 通过。

## 7. 风险与边界

- **目录安全**：`project_open` 接受目录参数是新增攻击面；只允许 `models/` 下的工程目录，路径穿越测试进 `smoke-studio`。
- **A1 确定性**：新建生成的 `model.yaml`/DBML 不得含时间戳；工程列表按 name 排序，不引入 `updatedAt` 等运行时排序字段到模型真源。
- **DBML tokenizer 精度**：StreamLanguage 是行级近似，复杂 Note 多行字符串可能高亮不准；权威校验仍由服务端 `@dbml/core` 给出，避免前端高亮与诊断冲突。
- **store 单例切换**：切换工程时 proposal、chat、locate 状态必须清空，否则旧工程 finding 会钉到新画布；`ingestReady` 负责重置，单独测试。
- **协议兼容**：`ready.catalog` 可选，旧前端不受影响；新消息服务端对未知 type 已回 error，前端对旧服务端缺字段需容忍。

## 8. 里程碑拆分建议

| 阶段 | 内容 | 可独立验收 |
|---|---|---|
| S1 | 服务端可变 Project + 4 条协议消息 + smoke 测试（无 UI 也可用 ws 客户端验证） | smoke-studio 新增用例绿 |
| S2 | 欢迎页 + 新建向导（blank / dbml / ddl）+ 空态分型 + TopBar 工程入口 | 验收 1/2/3 |
| S3 | DBML CodeMirror 扩展（高亮 → 补全 → lint/hover）+ catalog 下发 | 验收 4 |
| S4 | Chat/TopBar/设置面板打磨（Stop、横幅、示例 prompt、Cmd+S、工程设置） | 验收 5 |

## 9. 裁决（原待确认项，2026-12-24 已确认）

| # | 问题 | 裁决 |
|---|---|---|
| 1 | 默认工程目录 | 固定 `models/<slug>`，不提供任意目录 |
| 2 | DDL 导入 | 本期不支持粘贴 SQL DDL（仅空白 / 粘贴 DBML） |
| 3 | `model.yaml` 编辑 | 独立工程设置面板（不进 DSL tabs） |
| 4 | 最近工程来源 | 仅扫描 `models/*/model.yaml`，不维护 `.govio-model/recent.json`（未单独回复，按本文默认执行） |
| 5 | 无 `--project` 启动 | 直接进欢迎页；`--project` 仍可选，带了就直接进入该工程 |
