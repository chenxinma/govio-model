/** 空态引导共用文案：CanvasPane 空模型 CTA 与 ChatPane 空态示例 prompt 复用同一组。 */

export const FIRST_TABLE_PROMPT =
  "请用 govio_upsert_table 起草第一张表：客户主数据（customer），并补齐 definition / owner / domain 等治理 metadata。";

export const SAMPLE_PROMPTS: readonly string[] = [
  FIRST_TABLE_PROMPT,
  "为当前模型的表补全缺失的 definition、term_id 与 owner 等治理属性。",
  "检查当前模型的命名、重复列（传递依赖）和缺失说明问题，并用白话给出修改建议和示例。",
];

/** 画布 `+ 新建表` 插入的最小 DBML 模板（置脏 → debounce check） */
export function tableTemplate(name: string): string {
  return [
    `Table ${name} {`,
    `  id bigint [pk, increment, definition: "主键"]`,
    "",
    "  Note: '新建表（待补充定义）'",
    "}",
    "",
  ].join("\n");
}

/** DSL tabs `+` 新建文件的初始注释头（非空 → 进入脏态，保存走 save） */
export function newDbmlFileText(name: string): string {
  return [`// ${name}`, ""].join("\n");
}
