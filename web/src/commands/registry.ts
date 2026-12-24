import type { SlashCommand } from "./types.ts";
import { getBuiltInCommands } from "./built-in.ts";

export function loadCommands(): SlashCommand[] {
  return getBuiltInCommands();
}

export function filterCommands(commands: SlashCommand[], query: string): SlashCommand[] {
  const q = query.toLowerCase().replace(/^\//, "").trim();
  if (!q) return commands;
  return commands.filter(
    (cmd) => cmd.name.toLowerCase().includes(q) || cmd.description.toLowerCase().includes(q)
  );
}

export interface ParsedSlashCommand {
  command: SlashCommand;
  /** 命令名之后的余串（已 trim；无参数时为空串） */
  args: string;
}

/**
 * 精确匹配斜杠命令：首个空白前的段与命令名全等（大小写不敏感），不做前缀模糊匹配
 * （避免把 `/clear-cache` 误判成 `/clear`）。不匹配返回 null（照常发给 agent）。
 */
export function parseSlashCommand(input: string, commands: SlashCommand[]): ParsedSlashCommand | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return null;
  const body = trimmed.slice(1);
  const cut = body.search(/\s/);
  const name = (cut === -1 ? body : body.slice(0, cut)).toLowerCase();
  if (name === "") return null;
  const command = commands.find((c) => c.name.toLowerCase() === name);
  if (!command) return null;
  return { command, args: (cut === -1 ? "" : body.slice(cut + 1)).trim() };
}
