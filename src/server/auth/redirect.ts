/**
 * 登录后跳转只允许规范化后的 `/admin` 或其子路径（P1-04R A10）。
 * 拒绝协议相对、反斜杠、路径穿越、编码斜杠/点、控制字符与站外 Origin。
 */
const BASE = "https://admin.invalid";

export function safeAdminNext(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "/admin";
  if (!raw.startsWith("/admin")) return "/admin";
  if (raw.length > 512) return "/admin";
  if (raw.startsWith("//") || raw.includes("\\") || raw.includes("://")) return "/admin";
  if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(raw)) return "/admin";
  if (/%2f|%5c|%2e|%00/i.test(raw)) return "/admin";
  if (raw.includes("#")) return "/admin";

  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return "/admin";
  }
  if (url.origin !== BASE) return "/admin";
  if (url.username || url.password) return "/admin";

  const path = url.pathname;
  if (path !== "/admin" && !path.startsWith("/admin/")) return "/admin";
  return `${path}${url.search}`;
}
