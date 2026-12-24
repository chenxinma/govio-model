/** 斜杠命令定义（参考 govio-map src/commands/types.ts 收敛后的最小版） */
export interface SlashCommand {
  name: string;
  description: string;
  category: "builtin";
  handler?: (ctx: CommandContext, args: string) => void;
}

/** 命令可用的宿主能力（只保留当前用到的；后续命令按需加） */
export interface CommandContext {
  /** 清空当前会话上下文（服务端归档 session + 广播清屏） */
  clearSession: () => void;
  /** 本地系统提示（不走 agent） */
  addSystemMessage: (text: string) => void;
}
