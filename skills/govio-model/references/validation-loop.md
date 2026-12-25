# 校验-修正循环（把 diags / findings 回喂）

Agent 的目标不是「一次写对」，而是**把每一条诊断消化掉**。本文件给出可照做的顺序。

## 1. 读诊断（形状是硬约定）

`e.diags[]` 实测形状（M0 契约 F1）：

```
{ message, code, filepath, location: { start: {line, column}, end: {…} } }
```

- 行列在 **`location.start/end`** 下，不在顶层；`e.message` 是 `undefined`，**不要读它**。
- DBML 的数字 code 加前缀成 `DSL-<num>`（如 `DSL-3076`）。
- `META-<num>` 是 metadata schema 校验（未知键 / 值类型 / `confidence` 越界 0–1）。
- 规则 finding 是 `<组>-<num>`，带 `path:line:column`。

## 2. 修的顺序（跳步会浪费一轮）

1. **`DSL-`**：语法/引用/属性语法错。这一层不清，规则层结论不可信（parse 失败时画布没有节点）。
2. **`META-`**：键名不在注册表、值类型不符（DBML 只收 string/number/bool）、`confidence` 越界。
3. **`error` 级规则**：会挡定稿（error = 0 是唯一门槛）。典型：`N3-001` 实体无声明键、
   `N3-003` 传递依赖、`CM-004` 黑名单、`CM-006` 缺 definition。
4. **`warn` 级规则**：处理或显式说明。典型：`RV-003` 低置信被采纳、`RV-005` 源表未登记。
5. **`info` / `unknown`**：不是「修绿」的对象，而是**补证据**或**交人确认**：
   - `RV-001` 基数未确认 → 人确认后写 `cardinality`；
   - `RV-006` 提议未处理 → 采纳或拒绝；
   - `N3-014` FD 未声明 → 补 `dependencies`，或保留 unknown 进人工清单。

## 3. 提案工具的回喂

`govio_upsert_table` / `govio_set_metadata` / `govio_remove_table` 的返回值里带：

```
校验 findings（用户 Apply 前可见；error 会阻塞定稿）：
  ERROR N3-001:12 表 "orders" 既无主键（pk）也无候选键声明（unique）
```

**先改参数再重提**；连续两次同样的 error 说明你没读到 message，停下来重读。

## 4. 常见报错 → 根因

| 现象 | 根因 | 修法 |
|---|---|---|
| `Table 'x' does not exist in Schema 'public'` | `use * from` **不传递**（F6） | 引用方自己 `use * from './x.dbml'` |
| `Custom setting … must be a string…`（3076） | 值没加引号 / 写了数组 | `"张三"`、`"a,b"` |
| `A Custom element can only appear in a Project or a Dep`（3063） | 在命名 ref 块里写 metadata | 改成匿名 `Ref:` 行 + 行尾 `[…]` |
| `A Project shouldn't have a setting list`（3006） | 在 `Project` 块里写自定义属性 | 项目级键搬 `model.yaml` |
| `varchar` 无长度 / `decimal` 缺 precision | CM-007 / CM-008 | `varchar(32)` / `decimal(18,2)` |
| 规则 `unknown`（如 N3-014） | 判据所需输入不在 DSL 里 | 补 `dependencies`，不要编造 |

## 5. 不要做的事

- 不要为了让 findings 变绿而删掉 metadata（会把 error 换成更糟的 unknown 链）。
- 不要用 `edit`/`write`/`bash` 改 `.dbml`：提案 → Apply → Save 是唯一路径。
- 不要在没有 parse 通过的情况下解释规则结论。
- 不要自造键名：先查 `references/dsl-and-metadata.md`，再查 `src/dsl/metadata.ts`。
