import type { SlashCommand, CommandContext } from "./types.ts";

function handleClear(ctx: CommandContext, _args: string): void {
  ctx.clearSession();
}

export function getBuiltInCommands(): SlashCommand[] {
  return [
    {
      name: "clear",
      description: "清空当前会话上下文",
      category: "builtin",
      handler: handleClear,
    },
  ];
}
