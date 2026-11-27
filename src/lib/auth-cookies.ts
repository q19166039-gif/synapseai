/**
 * 认证 Cookie 的集中配置（P1-04R A09）
 *
 * - 生产：`__Host-` 前缀 + Secure + Path=/ + 无 Domain
 * - 测试：明确使用 `synapseai_test_*` 名称，仅当 SYNAPSE_TEST_MODE=1 且
 *   COOKIE_SECURE=0 时允许 HTTP；生产部署脚本拒绝这两个变量。
 * - 本地开发：不带 __Host- 前缀，避免 localhost HTTP 下浏览器拒收。
 */
export function isAuthTestMode(): boolean {
  return process.env.SYNAPSE_TEST_MODE === "1";
}

export function authCookieSecure(): boolean {
  if (process.env.NODE_ENV !== "production") return false;
  if (isAuthTestMode() && process.env.COOKIE_SECURE === "0") return false;
  // 生产环境无论 COOKIE_SECURE 如何设置都强制 Secure
  return true;
}

export function sessionCookieName(): string {
  if (isAuthTestMode()) return "synapseai_test_session";
  if (process.env.NODE_ENV === "production") return "__Host-synapseai_session";
  return "synapseai_session";
}

export function csrfCookieName(): string {
  if (isAuthTestMode()) return "synapseai_test_csrf";
  if (process.env.NODE_ENV === "production") return "__Host-synapseai_csrf";
  return "synapseai_csrf";
}

export function authCookieOptions(maxAge?: number) {
  return {
    httpOnly: true,
    secure: authCookieSecure(),
    sameSite: "lax" as const,
    path: "/",
    ...(maxAge === undefined ? {} : { maxAge }),
  };
}
