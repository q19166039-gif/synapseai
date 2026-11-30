/**
 * 登录后跳转只允许规范化后的 `/admin` 或其子路径（P1-04R A10）。
 * 拒绝协议相对、反斜杠、路径穿越、编码斜杠/点、控制字符与站外 Origin。
 */
const BASE = "https://admin.invalid";

function safeInternalPath(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  if (raw.length > 512) return null;
  if (raw.startsWith("//") || raw.includes("\\") || raw.includes("://")) return null;
  if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(raw)) return null;
  if (/%2f|%5c|%2e|%00/i.test(raw)) return null;
  if (raw.includes("#")) return null;

  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  if (url.username || url.password) return null;
  return `${url.pathname}${url.search}`;
}

/**
 * 登录后跳转只允许规范化后的 `/admin` 或其子路径（P1-04R A10）。
 * 拒绝协议相对、反斜杠、路径穿越、编码斜杠/点、控制字符与站外 Origin。
 */
export function safeAdminNext(raw: string | null | undefined): string {
  const path = safeInternalPath(raw);
  if (!path || (path !== "/admin" && !path.startsWith("/admin/"))) return "/admin";
  return path;
}

/**
 * 通用内部登录跳转：仍只允许站内路径，但学习闭环页面也允许登录后返回。
 * 管理后台路径继续沿用 safeAdminNext 的严格前缀。
 */
export function safeLoginNext(raw: string | null | undefined): string {
  const path = safeInternalPath(raw);
  if (!path) return "/admin";
  if (path === "/admin" || path.startsWith("/admin/")) return path;
  if (path === "/learn" || path.startsWith("/learn/")) return path;
  return "/admin";
}
