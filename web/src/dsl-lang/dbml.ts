/**
 * DBML 轻量语法高亮（CodeMirror 6 StreamLanguage）。
 *
 * 不追求完整 Lezer grammar：行级 tokenizer 识别关键字、[] 属性、类型、字符串、
 * 注释（// 与 /* *\/）、数字与多行三引号；权威校验仍是服务端 @dbml/core。
 */
import { StreamLanguage } from "@codemirror/language";

type BlockKind = "table" | "tablegroup" | "project" | "enum" | "indexes" | "other";

interface DbmlState {
  blocks: BlockKind[];
  /** 刚读到 Table/TableGroup/... 关键字，等 `{` 入栈 */
  pendingBlock: BlockKind | null;
  /** 在 `[ ... ]` 属性块内（可跨行，如 Table 级 metadata） */
  inAttributes: boolean;
  /** 在 /* *\/ 注释内（跨行） */
  blockComment: boolean;
  /** 多行三引号字符串（''' 或 """） */
  triple: "" | "'''" | '"""';
  /** 当前行已读到的字段名（Table 块内首词） */
  fieldNameSeen: boolean;
  /** 下一个标识符是字段类型 */
  expectType: boolean;
}

const STRUCT_KEYWORDS = new Set([
  "table",
  "ref",
  "enum",
  "tablegroup",
  "project",
  "note",
  "indexes",
  "partial",
  "as",
  "use",
  "from",
  "import",
  "on",
  "delete",
  "update",
  "cascade",
  "restrict",
  "set",
  "null",
  "no",
  "action",
  "inject",
]);

const ATTR_KEYWORDS = new Set([
  "pk",
  "not",
  "null",
  "unique",
  "default",
  "increment",
  "ref",
  "note",
  "primary",
  "key",
]);

const BOOLS = new Set(["true", "false"]);

function blockOf(lower: string): BlockKind | null {
  switch (lower) {
    case "table":
      return "table";
    case "tablegroup":
      return "tablegroup";
    case "project":
      return "project";
    case "enum":
      return "enum";
    case "indexes":
      return "indexes";
    default:
      return null;
  }
}

export function dbmlLanguage() {
  return StreamLanguage.define<DbmlState>({
    name: "dbml",
    startState: () => ({
      blocks: [],
      pendingBlock: null,
      inAttributes: false,
      blockComment: false,
      triple: "",
      fieldNameSeen: false,
      expectType: false,
    }),
    token(stream, state) {
      // 行首重置行级状态（StreamLanguage 的行解析器在每行开头调用 token）
      if (stream.sol()) {
        state.fieldNameSeen = false;
        state.expectType = false;
      }

      // ---- 跨行注释 ----
      if (state.blockComment) {
        while (!stream.eol()) {
          if (stream.match("*/")) {
            state.blockComment = false;
            break;
          }
          stream.next();
        }
        return "comment";
      }

      // ---- 跨行三引号字符串 ----
      if (state.triple !== "") {
        const close = state.triple;
        while (!stream.eol()) {
          if (stream.match(close)) {
            state.triple = "";
            break;
          }
          stream.next();
        }
        return "string";
      }

      if (stream.eatSpace()) return null;

      // 行注释
      if (stream.match("//")) {
        stream.skipToEnd();
        return "comment";
      }

      // 块注释起始（可能同行闭合）
      if (stream.match("/*")) {
        state.blockComment = true;
        while (!stream.eol()) {
          if (stream.match("*/")) {
            state.blockComment = false;
            break;
          }
          stream.next();
        }
        return "comment";
      }

      // 三引号字符串起始
      if (stream.match("'''")) {
        state.triple = "'''";
        while (!stream.eol()) {
          if (stream.match("'''")) {
            state.triple = "";
            break;
          }
          stream.next();
        }
        return "string";
      }
      if (stream.match('"""')) {
        state.triple = '"""';
        while (!stream.eol()) {
          if (stream.match('"""')) {
            state.triple = "";
            break;
          }
          stream.next();
        }
        return "string";
      }

      // 单/双引号字符串（行内）
      const quote = stream.peek();
      if (quote === "'" || quote === '"') {
        stream.next();
        while (!stream.eol()) {
          const ch = stream.next();
          if (ch === "\\") {
            if (!stream.eol()) stream.next();
            continue;
          }
          if (ch === quote) break;
        }
        return "string";
      }

      // 数字
      if (stream.match(/^\d+(?:\.\d+)?/)) return "number";

      // 结构符号
      const ch = stream.peek();
      if (ch === "[") {
        stream.next();
        state.inAttributes = true;
        return "punctuation";
      }
      if (ch === "]") {
        stream.next();
        state.inAttributes = false;
        return "punctuation";
      }
      if (ch === "{") {
        stream.next();
        state.blocks.push(state.pendingBlock ?? "other");
        state.pendingBlock = null;
        return "punctuation";
      }
      if (ch === "}") {
        stream.next();
        state.blocks.pop();
        return "punctuation";
      }
      if (ch === "." || ch === "," || ch === ":" || ch === "(" || ch === ")") {
        stream.next();
        return "punctuation";
      }
      if (ch === "<" || ch === ">" || ch === "-" || ch === "*" || ch === "=" || ch === "+") {
        stream.next();
        return "operator";
      }

      // 标识符 / 关键字
      if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) {
        const word = stream.current();
        const lower = word.toLowerCase();
        const block: BlockKind | undefined = state.blocks[state.blocks.length - 1];

        if (state.inAttributes) {
          if (ATTR_KEYWORDS.has(lower)) return "keyword";
          if (BOOLS.has(lower)) return "bool";
          if (/^\s*:/.test(stream.string.slice(stream.pos))) return "propertyName";
          return "variableName";
        }

        // 字段名后的第一个标识符是类型（如 id bigint / name varchar(200)）
        if (state.expectType) {
          state.expectType = false;
          return "typeName";
        }

        if (STRUCT_KEYWORDS.has(lower)) {
          const kind = blockOf(lower);
          if (kind !== null) state.pendingBlock = kind;
          return "keyword";
        }
        if (BOOLS.has(lower)) return "bool";

        // `Table customer` 的表名（pendingBlock 在 `{` 前保持）
        if (state.pendingBlock === "table") return "variableName";

        if (block === "table") {
          if (!state.fieldNameSeen) {
            state.fieldNameSeen = true;
            state.expectType = true;
            return "variableName";
          }
          return "variableName";
        }
        return "variableName";
      }

      // 其余单字符（空白之外的兜底）
      stream.next();
      return null;
    },
  });
}
