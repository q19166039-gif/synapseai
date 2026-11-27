import { cookies } from "next/headers";
import { authCookieOptions, sessionCookieName } from "@/lib/auth-cookies";
import { resolveSessionRecord, revokeSessionByToken, type SessionRecord } from "./session-store";

export const SESSION_COOKIE_MAX_AGE = 7 * 24 * 60 * 60;

/** 仅在数据库事务成功返回后调用；Cookie 不参与事务。 */
export async function setSessionCookie(token: string): Promise<void> {
  const store = await cookies();
  store.set(sessionCookieName(), token, { ...authCookieOptions(SESSION_COOKIE_MAX_AGE) });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.set(sessionCookieName(), "", { ...authCookieOptions(0) });
}

/**
 * 当前会话：任何数据库异常都返回 null（fail-closed，绝不默认放行）。
 * 注意：这里不删除无效 Cookie——Server Component 不允许写 Cookie，清理交给登录页/退出动作。
 */
/** 会话解析的 fail-closed 包装：任何数据库/解析异常一律视为未登录 */
export async function resolveSessionSafely(token: string): Promise<SessionRecord | null> {
  try {
    return await resolveSessionRecord(token);
  } catch {
    return null;
  }
}

export async function getCurrentSession(): Promise<SessionRecord | null> {
  const store = await cookies();
  const token = store.get(sessionCookieName())?.value;
  if (!token) return null;
  return resolveSessionSafely(token);
}

export async function getSessionToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(sessionCookieName())?.value ?? null;
}

export async function revokeCurrentSession(): Promise<void> {
  const token = await getSessionToken();
  if (token) await revokeSessionByToken(token);
}
