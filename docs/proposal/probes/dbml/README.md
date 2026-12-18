# DBML 探针（2026-12-12）

为 govio-model 规格草案 §4 做的实测取证，未入任何项目仓。

复现：
```bash
mkdir dbml-probe && cd dbml-probe && npm init -y && npm i @dbml/core@13.1.1
node probe.mjs      # 语义 metadata / 四方言 DDL / SQL 逆向 / 计时
node probe2.mjs     # COMMENT→Note、MySQL 逆向、generateDbml 形状、round-trip 引号缺陷、多文件
node probe3.mjs     # 多文件 import 语法变体、generateDbml 形状尝试
node probe4.mjs     # use * from 绝对路径（失败）、connector 形状（失败）
node probe5.mjs     # use * from 绝对路径复测（失败）
node probe6.mjs     # use * from 相对路径（成功：./sem.dbml、./sem、sem.dbml、./sub/sem.dbml）
node err*.mjs       # 各语法变体与 e.diags 诊断形状（e.message 为 undefined）
node shape.mjs      # model JSON 结构：table.metadata / field.metadata 带 token 行列位置
```

结论汇总见 `../../2026-12-12-govio-model-spec.md` §4.1（含缺陷表 R1–R5）。
