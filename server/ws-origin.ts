/** 浏览器 /ws 来源守卫；只认本机 HTTP(S) 页面，不把“无 Origin”的 CLI 客户端误杀。 */
export function isAllowedWebSocketOrigin(origin: unknown): boolean {
  if (origin === undefined) return true;
  if (typeof origin !== "string" || origin.trim() === "") return false;
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "" || url.pathname !== "/") return false;
    const host = url.hostname.toLowerCase();
    return host === "localhost" || host === "localhost." || host === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(host);
  } catch {
    return false;
  }
}
