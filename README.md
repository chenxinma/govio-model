# govio-model

[![npm](https://img.shields.io/npm/v/govio-model.svg)](https://www.npmjs.com/package/govio-model)
[![verify](https://github.com/chenxinma/govio-model/actions/workflows/verify.yml/badge.svg)](https://github.com/chenxinma/govio-model/actions/workflows/verify.yml)

**数据建模的治理合约层**：以 DBML v2 + 语义/治理 metadata 为真源，产出可校验的设计说明书、Scorecard 与多方言 DDL。

`govio-model` 不把模型当成一张 ER 图或一次性 SQL 脚本，而是把「模型文本」作为唯一真源：画布是视图，DDL 是派生物，治理要求（定义、责任、类型、命名、关系、证据与人工确认）都能在评审和 CI 中反复校验。

## 核心能力

- **DBML v2 模型工程**：多文件 `use * from` 闭包、表/字段/关系 metadata、类型与命名规范包、`model.yaml` 项目级治理属性与 `targets` 目标方言。
- **Studio 三栏工作台**：左侧 DBML 编辑 + findings，中间只读画布（概念/逻辑/物理视图、双向定位），右侧 AI Agent 对话与提案。支持批量应用提案、草稿覆盖校验、文件新建/删除与保存守卫。
- **检查与评分**：规则引擎覆盖命名、类型、范式、关系、证据、结构、生命周期等检查；缺输入按 `unknown` 降级并进入人工确认清单，不编造结论；产出设计说明书和 Scorecard。
- **多方言 DDL**：PostgreSQL、MySQL、Oracle、DuckDB、Trino；`verify:ddl` 按 `model.yaml` 的 `targets` 校验，未声明时校验全部支持方言。
- **AI 辅助建模**：Agent 通过 `govio_upsert_table`、`govio_set_metadata`、`govio_upsert_refs`、`govio_remove_table`、`govio_check` 等工具工作；模型修改先生成提案，用户 Apply 到草稿后再显式 Save，不直接写盘。
- **逆向工程**：通过 `govio-cli` 只读拉取数据源元数据，生成提议区 DBML（不直接落正式模型，FK 基数默认 `unknown`）。
- **分布式运行数据根**：模型工程与会话默认落 `GOVIO_HOME` 或启动 cwd；Web 静态资源、配置和技能随安装包，不随用户数据移动。

## 环境要求

- Node.js **>= 22.18**
- 使用真实数据源逆向时需安装/配置 `govio-cli`（不连库可用测试 stub）

## 快速开始

直接通过 `npx` 启动 Studio（包内自带 `models/sample` 样例工程）：

```bash
npx govio-model --project models/sample
```

然后打开 <http://127.0.0.1:5175>。

也可以全局安装后使用：

```bash
npm install -g govio-model
govio-model --project models/sample
```

不带 `--project` 启动会进入欢迎态，可在 Studio 里选择已有工程或新建工程：

```bash
govio-model
```

### 命令行参数

```text
govio-model [--project <dir>] [--port <port>] [--host <host>]
```

| 参数 | 默认值 | 说明 |
|---|---|---|
| `--project <dir>` | 无（欢迎态） | 工程目录；按 cwd → 数据根 → 安装包根查找 |
| `--port <port>` | `5175` | Studio 端口；`0` 由系统分配 |
| `--host <host>` | `127.0.0.1` | 监听地址；默认仅本机访问 |

### 环境变量

| 变量 | 说明 |
|---|---|
| `GOVIO_HOME` | 数据根，存放 `models/` 与 `.govio-model/sessions/`；缺省为启动 cwd |
| `GOVIO_CLI` | `govio-cli` 可执行文件名/路径 |
| `GOVIO_CLI_STUB_SCRIPT` | 测试/CI 用 stub 脚本路径，不连接真实数据库 |

> Studio 默认只绑定本机回环地址且没有账号鉴权；`/ws` 的浏览器升级请求仅接受本机 HTTP(S) Origin（无 Origin 的命令行客户端放行）。不要直接暴露到公网。

## 模型工程结构

一个典型工程位于 `models/<project>/`：

```text
models/<project>/
├── model.yaml          # 工程清单：name/version/paradigm/inputs.entry/gate/targets...
├── main.dbml           # 入口：use * from './domain.dbml' ...
├── domain.dbml         # 主题域表定义（表/字段 metadata + Ref）
├── order.dbml
└── refs.dbml           # 可选：跨文件关系集中声明
```

`model.yaml` 示例：

```yaml
name: sample-3nf
version: "1.0.0"
paradigm: 3nf
lifecycle_state: draft
targets: [postgres, duckdb]
inputs:
  entry: models/sample/main.dbml
  materials: []
  tds_source: null
checks: default
gate:
  mode: strict
  block_on: [error]
  scorecard_thresholds: null
```

DBML 写法（表级/字段级治理 metadata、独立 `Ref:` 行、`TablePartial` 审计字段、多文件 import 等）见 [`skills/dbml-authoring/SKILL.md`](skills/dbml-authoring/SKILL.md) 与 [`docs/dbml.md`](docs/dbml.md)。

> 约定：`use * from` **不传递**；引用方文件必须自己 import 被引用文件；`Project` 块不写自定义治理属性（写 `model.yaml`）；治理 metadata 键以 `src/dsl/metadata.ts` 为权威。

## 开发

```bash
npm ci
npm --prefix web ci

npm run dev              # 启动前端开发服务器
npm run dev:server       # 启动 Studio 服务端（默认 127.0.0.1:5175）
npm run typecheck        # 服务端/内核 + 测试类型检查
npm --prefix web run typecheck

npm test                 # 单元与契约测试
npm run verify           # 完整自检：catalog/A6/DSL/语义/夹具/DDL/工程/确定性/文档/Scorecard/逆向/Studio/Web
npm run build            # 就地编译服务端/共享 TypeScript 为 .js
npm run build:web        # 构建 web/dist
```

打包发布：

```bash
npm pack --dry-run       # prepack 自动构建并检查包内容
npm pack                 # 生成 govio-model-<version>.tgz
```

发布与 npmjs 操作流程见 [`docs/release-process.md`](docs/release-process.md)。

## 项目结构

| 路径 | 说明 |
|---|---|
| `src/dsl/` | DBML 解析、位置索引、类型归一、import、metadata 注册表与 block 渲染 |
| `src/semantics/` | 规则引擎、规则实现、解释文案、规范包与默认码表 |
| `src/ddl/` | 五方言 DDL emitter / lowering |
| `src/docs/` | 设计说明书生成 |
| `src/reverse/` | `govio-cli` 调用与逆向流水线 |
| `src/scorecard/` | Scorecard 与人工确认清单 |
| `server/` | Studio HTTP/WebSocket 服务、工程管理、Agent 工具与提案 |
| `web/` | React + Vite Studio 前端 |
| `shared/` | 前后端共享协议、画布布局与路径纯函数 |
| `config/` | 默认规范包、系统提示词 |
| `skills/` | 建模流程与 DBML 编写技能（随包分发） |
| `models/` | 样例模型工程 |
| `tests/` | 单元、契约、回归与端到端测试 |

## 文档

- [DBML 入门与速查](docs/dbml.md)
- [技能分工与单一事实源](docs/skills.md)
- [发版流程（npmjs）](docs/release-process.md)
- [立项与设计文档](docs/proposal/index.md)
- [路线图](docs/proposal/2026-12-18-govio-model-roadmap.md)
- [检查码表清单](docs/proposal/2026-12-13-govio-model-check-catalog.md)

## 许可证

[MIT](LICENSE)
