/** 取路径最后一段（兼容 POSIX `/` 与 Windows `\` 分隔符） */
export function basename(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i >= 0 ? path.slice(i + 1) : path;
}
