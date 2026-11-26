/** 登录后跳转只允许站内 /admin 路径，禁止开放重定向 */
export function safeAdminNext(raw: string | null | undefined): string {
  if (!raw) return "/admin";
  if (!raw.startsWith("/admin")) return "/admin";
  if (raw.startsWith("//") || raw.includes("\\") || raw.includes("://")) return "/admin";
  if (/[\u0000-\u001f\u007f]/.test(raw)) return "/admin";
  // 仅允许路径与查询串，不允许片段（避免前端路由注入）
  if (raw.includes("#")) return "/admin";
  return raw;
}
