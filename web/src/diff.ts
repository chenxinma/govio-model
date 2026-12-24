/**
 * 行级 diff（LCS）：提案卡片的变更预览用。
 * 输出带上下文的 hunk；不相邻的 hunk 之间插入 gap 行。
 */
export interface DiffRow {
  kind: "add" | "del" | "ctx" | "gap";
  text: string;
}

function splitLines(text: string): string[] {
  const norm = text.replace(/\r\n?/g, "\n");
  const lines = norm.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function diffLines(before: string, after: string, context = 2): DiffRow[] {
  const a = splitLines(before);
  const b = splitLines(after);
  if (before === after) return [];

  // shortcut: 超大文件（>2M 格）放弃 LCS，整段替换展示，避免卡 UI
  if (a.length * b.length > 2_000_000) {
    return [...a.map((text) => ({ kind: "del" as const, text })), ...b.map((text) => ({ kind: "add" as const, text }))];
  }

  // LCS DP
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i]!;
    const next = dp[i + 1]!;
    for (let j = m - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? next[j + 1]! + 1 : Math.max(next[j]!, row[j + 1]!);
    }
  }

  const ops: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: "ctx", text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ kind: "del", text: a[i]! });
      i++;
    } else {
      ops.push({ kind: "add", text: b[j]! });
      j++;
    }
  }
  while (i < n) ops.push({ kind: "del", text: a[i++]! });
  while (j < m) ops.push({ kind: "add", text: b[j++]! });

  // 只保留变更附近的上下文
  const keep = new Array<boolean>(ops.length).fill(false);
  for (let k = 0; k < ops.length; k++) {
    if (ops[k]!.kind === "ctx") continue;
    for (let c = Math.max(0, k - context); c <= Math.min(ops.length - 1, k + context); c++) keep[c] = true;
  }
  const out: DiffRow[] = [];
  let gap = false;
  for (let k = 0; k < ops.length; k++) {
    if (keep[k]) {
      if (gap && out.length > 0) out.push({ kind: "gap", text: "…" });
      gap = false;
      out.push(ops[k]!);
    } else {
      gap = true;
    }
  }
  return out;
}
