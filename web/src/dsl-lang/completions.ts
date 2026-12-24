/**
 * DBML 上下文补全 + metadata hover（CodeMirror 6）。
 *
 * 数据来自 store 当前工程的 model / anchors / ready.catalog（零 ws 往返）：
 *   · Ref: 行 → table.field（model / anchors.fields）
 *   · [...] 属性块 → DBML 属性 + catalog.metadataKeys 治理键
 *   · 类型位置 → catalog.typeHints
 *   · Table 块内 → 已有表名/字段名；顶层 → Table / Ref / TableGroup 片段
 */
import {
  autocompletion,
  snippetCompletion,
} from "@codemirror/autocomplete";
import type {
  Completion,
  CompletionContext,
  CompletionResult,
  CompletionSource,
} from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import { hoverTooltip } from "@codemirror/view";
import { useStore } from "../store.ts";

const FALLBACK_TYPES = [
  "int", "bigint", "varchar", "decimal", "text", "date", "timestamp", "boolean", "uuid", "jsonb",
];

const DBML_ATTRS = ["pk", "not null", "unique", "default", "increment", "ref", "note"];

interface ScanContext {
  inAttrs: boolean;
  inAttrValue: boolean;
  /** 当前最内层 `{ ... }` 块的种类（null = 顶层；other = 未知块） */
  block: string | null;
}

/** 粗略扫描光标前的文本：括号/花括号深度 + 属性值位置（忽略注释与字符串） */
function scanBefore(text: string): ScanContext {
  let bracket = 0;
  let attrSegStart = 0;
  const stack: string[] = [];
  let pending: string | null = null;
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i);
      if (nl < 0) break;
      i = nl + 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) break;
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const q = ch;
      if (text.startsWith(q + q + q, i)) {
        const end = text.indexOf(q + q + q, i + 3);
        if (end < 0) break;
        i = end + 3;
        continue;
      }
      i++;
      while (i < text.length) {
        const c = text[i]!;
        if (c === "\\") {
          i += 2;
          continue;
        }
        if (c === q) {
          i++;
          break;
        }
        if (c === "\n") break;
        i++;
      }
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j]!)) j++;
      const lower = text.slice(i, j).toLowerCase();
      if (lower === "table") pending = "Table";
      else if (lower === "tablegroup") pending = "TableGroup";
      else if (lower === "project") pending = "Project";
      else if (lower === "enum") pending = "Enum";
      else if (lower === "indexes") pending = "indexes";
      i = j;
      continue;
    }
    if (ch === "[") {
      bracket++;
      if (bracket === 1) attrSegStart = i + 1;
    } else if (ch === "]") {
      bracket = Math.max(0, bracket - 1);
      if (bracket === 0) attrSegStart = i + 1;
    } else if (ch === "{") {
      stack.push(pending ?? "other");
      pending = null;
    } else if (ch === "}") {
      stack.pop();
      pending = null;
    } else if (ch === "," && bracket === 1) {
      attrSegStart = i + 1;
    }
    i++;
  }
  const inAttrs = bracket > 0;
  const attrSegment = inAttrs ? text.slice(attrSegStart) : "";
  return {
    inAttrs,
    inAttrValue: inAttrs && /^[^:]*:/.test(attrSegment),
    block: stack.length > 0 ? stack[stack.length - 1]! : null,
  };
}

function collectTablesAndFields(): {
  tables: { name: string; fields: { name: string; type: string }[] }[];
} {
  const { model, anchors } = useStore.getState();
  const tables: { name: string; fields: { name: string; type: string }[] }[] = [];
  const seen = new Map<string, { name: string; fields: { name: string; type: string }[] }>();

  for (const schema of model?.schemas ?? []) {
    for (const t of schema.tables ?? []) {
      const entry = {
        name: t.name,
        fields: (t.fields ?? []).map((f) => ({ name: f.name, type: f.type?.type_name ?? "" })),
      };
      tables.push(entry);
      seen.set(entry.name, entry);
    }
  }
  // parse 未产出 model 或 anchors 有额外字段时补全
  for (const key of Object.keys(anchors?.fields ?? {})) {
    const dot = key.indexOf(".");
    if (dot <= 0) continue;
    const tableName = key.slice(0, dot);
    const fieldName = key.slice(dot + 1);
    let t = seen.get(tableName);
    if (!t) {
      t = { name: tableName, fields: [] };
      seen.set(tableName, t);
      tables.push(t);
    }
    if (!t.fields.some((f) => f.name === fieldName)) t.fields.push({ name: fieldName, type: "" });
  }
  return { tables };
}

function refOptions(): Completion[] {
  const { tables } = collectTablesAndFields();
  const options: Completion[] = [];
  for (const t of tables) {
    options.push({ label: t.name, type: "class", detail: "表" });
    for (const f of t.fields) {
      options.push({
        label: `${t.name}.${f.name}`,
        type: "variable",
        detail: f.type ? `字段 · ${f.type}` : "字段",
      });
    }
  }
  return options;
}

function metadataOptions(): Completion[] {
  const { catalog } = useStore.getState();
  const options: Completion[] = [];
  for (const attr of DBML_ATTRS) {
    options.push({
      label: attr,
      type: "keyword",
      detail: "DBML 属性",
      apply: attr,
    });
  }
  for (const k of catalog?.metadataKeys ?? []) {
    const infoParts = [k.valueType, k.targets.join("/")];
    if (k.hint) infoParts.push(k.hint);
    options.push({
      label: k.key,
      type: "property",
      detail: `metadata · ${k.targets.join("/")}`,
      apply: `${k.key}: `,
      info: infoParts.join(" · "),
    });
  }
  return options;
}

function typeOptions(): Completion[] {
  const { catalog } = useStore.getState();
  const hints = catalog?.typeHints && catalog.typeHints.length > 0 ? catalog.typeHints : FALLBACK_TYPES;
  return hints.map((t) => ({ label: t, type: "type", detail: "类型" }));
}

function tableBlockOptions(): Completion[] {
  const { tables } = collectTablesAndFields();
  const options: Completion[] = [];
  for (const t of tables) {
    options.push({ label: t.name, type: "class", detail: "表名" });
    for (const f of t.fields) {
      options.push({ label: f.name, type: "variable", detail: `${t.name}.${f.name} 字段` });
    }
  }
  return options;
}

function snippetOptions(): Completion[] {
  return [
    snippetCompletion(
      'Table ${name} {\n  id bigint [pk, definition: "${definition}"]\n}',
      { label: "Table", type: "keyword", detail: "表模板", boost: 2 }
    ),
    snippetCompletion(
      "Ref: ${table}.${field} < ${targetTable}.${targetField}",
      { label: "Ref", type: "keyword", detail: "关系模板", boost: 2 }
    ),
    snippetCompletion(
      "TableGroup ${name} {\n  ${tableName}\n}",
      { label: "TableGroup", type: "keyword", detail: "表组模板", boost: 2 }
    ),
  ];
}

const dbmlCompletionSource: CompletionSource = (
  context: CompletionContext
): CompletionResult | null => {
  const { state, pos, explicit } = context;
  const line = state.doc.lineAt(pos);
  const before = state.doc.sliceString(0, pos);
  const scan = scanBefore(before);
  const token = context.matchBefore(/[A-Za-z0-9_./-]*/);
  const typed = token?.text ?? "";
  if (!explicit && typed === "") return null;
  const from = token ? token.from : pos;

  // Ref: 行：table.field 补全
  if (/^\s*Ref\b/i.test(line.text)) {
    const options = refOptions();
    if (options.length === 0) return null;
    return { from, options, validFor: /^[A-Za-z0-9_.]*$/ };
  }

  // [...] 属性块内：DBML 属性 + metadata 键；值位置给 booleans
  if (scan.inAttrs) {
    if (scan.inAttrValue) {
      const options: Completion[] = [
        { label: "true", type: "constant", detail: "布尔值" },
        { label: "false", type: "constant", detail: "布尔值" },
      ];
      return { from, options, validFor: /^[A-Za-z0-9_-]*$/ };
    }
    const options = metadataOptions();
    if (options.length === 0) return null;
    return { from, options, validFor: /^[A-Za-z0-9_-]*$/ };
  }

  // Table 块内：类型位置给 typeHints；其余位置给已有表名/字段名
  if (scan.block === "Table") {
    const lineBeforeToken = line.text.slice(0, Math.max(0, from - line.from));
    const typePos = /^\s+[A-Za-z_][A-Za-z0-9_]*\s+$/.test(lineBeforeToken);
    if (typePos) return { from, options: typeOptions(), validFor: /^[A-Za-z0-9_]*$/ };
    const options = tableBlockOptions();
    if (options.length === 0) return null;
    return { from, options, validFor: /^[A-Za-z0-9_]*$/ };
  }

  // 顶层 / TableGroup / Project 块：DBML 片段模板
  return { from, options: snippetOptions() };
};

export function dbmlAutocompletion(): Extension {
  return autocompletion({ override: [dbmlCompletionSource] });
}

export function dbmlHover(): Extension {
  return hoverTooltip((view, pos) => {
    const { catalog } = useStore.getState();
    if (!catalog) return null;
    const line = view.state.doc.lineAt(pos);
    const text = line.text;
    let start = pos - line.from;
    while (start > 0 && /[A-Za-z0-9_]/.test(text[start - 1]!)) start--;
    let end = pos - line.from;
    while (end < text.length && /[A-Za-z0-9_]/.test(text[end]!)) end++;
    if (end <= start) return null;
    const word = text.slice(start, end);
    const key = catalog.metadataKeys.find((k) => k.key === word);
    if (!key) return null;
    // 只在属性块内显示（避免与普通字段名/表名同形词混淆）
    const scan = scanBefore(view.state.doc.sliceString(0, line.from + start));
    if (!scan.inAttrs) return null;
    return {
      pos: line.from + start,
      end: line.from + end,
      above: true,
      create: () => {
        const dom = document.createElement("div");
        dom.className = "cm-dbml-hover";
        const title = document.createElement("div");
        title.className = "cm-dbml-hover-key t-mono";
        title.textContent = key.key;
        dom.appendChild(title);
        const meta = document.createElement("div");
        meta.className = "cm-dbml-hover-meta t-caption";
        meta.textContent = `${key.valueType} · 适用：${key.targets.join(" / ")}`;
        dom.appendChild(meta);
        if (key.hint) {
          const hint = document.createElement("div");
          hint.className = "cm-dbml-hover-hint t-caption";
          hint.textContent = key.hint;
          dom.appendChild(hint);
        }
        return { dom };
      },
    };
  });
}
