import { cookies } from "next/headers";
import { createSessionRecord, resolveSessionRecord, revokeSessionByToken, type SessionRecord } from "./session-store";
import { generateSessionToken } from "./tokens";

export const SESSION_COOKIE = "synapseai_session";

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE !== "0" && process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
  };
}

/** 登录成功后总是生成新令牌（防会话固定）；若存在旧 Cookie，先撤销旧会话 */
export async function createSessionForUser(userId: string, oldToken?: string | null): Promise<string> {
  if (oldToken) await revokeSessionByToken(oldToken);
  const token = generateSessionToken();
  await createSessionRecord(userId, token);
  const store = await cookies();
  store.set(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: 7 * 24 * 60 * 60 });
  return token;
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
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
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return resolveSessionSafely(token);
}

export async function getSessionToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(SESSION_COOKIE)?.value ?? null;
}

export async function revokeCurrentSession(): Promise<void> {
  const token = await getSessionToken();
  if (token) await revokeSessionByToken(token);
}
