import { getPrisma } from "@/server/db/client";
import { UserStatus, type UserRole } from "@/generated/prisma/enums";
import { hashSessionToken, generateSessionToken } from "./tokens";

/** 会话绝对有效期 7 天；空闲超过 24 小时失效 */
export const SESSION_ABSOLUTE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_IDLE_TTL_MS = 24 * 60 * 60 * 1000;
/** 刷新 last_used_at 的最小间隔，避免每个请求都写库 */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  role: UserRole;
  status: UserStatus;
}

export interface SessionRecord {
  id: string;
  userId: string;
  expires: Date;
  revokedAt: Date | null;
  lastUsedAt: Date;
  user: SessionUser;
}

/** 创建会话记录：数据库只存 sha256(token)，原始令牌只存在于 HttpOnly Cookie */
export async function createSessionRecord(
  userId: string,
  token: string,
  now = new Date(),
): Promise<void> {
  await getPrisma().session.create({
    data: {
      sessionToken: hashSessionToken(token),
      userId,
      expires: new Date(now.getTime() + SESSION_ABSOLUTE_TTL_MS),
      lastUsedAt: now,
    },
  });
}

/**
 * 解析并校验会话：
 * - 令牌摘要匹配、未撤销、未超过绝对有效期
 * - 空闲时间不超过 24 小时
 * - 用户必须为 ACTIVE
 * 任何数据库异常由调用方按 fail-closed 处理。
 */
export async function resolveSessionRecord(token: string, now = new Date()): Promise<SessionRecord | null> {
  const tokenHash = hashSessionToken(token);
  const record = await getPrisma().session.findUnique({
    where: { sessionToken: tokenHash },
    select: {
      id: true,
      userId: true,
      expires: true,
      revokedAt: true,
      lastUsedAt: true,
      user: { select: { id: true, email: true, name: true, role: true, status: true } },
    },
  });
  if (!record) return null;
  if (record.revokedAt) return null;
  if (record.expires.getTime() <= now.getTime()) return null;
  if (record.lastUsedAt.getTime() + SESSION_IDLE_TTL_MS <= now.getTime()) {
    await revokeSessionById(record.id, now);
    return null;
  }
  if (record.user.status !== UserStatus.ACTIVE) return null;

  if (now.getTime() - record.lastUsedAt.getTime() > SESSION_TOUCH_INTERVAL_MS) {
    await getPrisma().session.updateMany({
      where: { id: record.id, revokedAt: null },
      data: { lastUsedAt: now },
    });
  }
  return record;
}

export async function revokeSessionById(sessionId: string, now = new Date()): Promise<void> {
  await getPrisma().session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: now },
  });
}

export async function revokeSessionByToken(token: string, now = new Date()): Promise<void> {
  await getPrisma().session.updateMany({
    where: { sessionToken: hashSessionToken(token), revokedAt: null },
    data: { revokedAt: now },
  });
}

/** 撤销某用户全部会话（修改密码、禁用账户、密码重置时调用） */
export async function revokeAllSessionsForUser(userId: string, now = new Date()): Promise<number> {
  const result = await getPrisma().session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: now },
  });
  return result.count;
}

export { generateSessionToken };
