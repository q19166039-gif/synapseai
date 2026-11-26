import { getPrisma } from "@/server/db/client";
import { hashEmailForKey } from "./tokens";

/** 5 次失败 / 15 分钟窗口；触发后锁定 15 分钟 */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_BLOCK_MS = 15 * 60 * 1000;

export async function blockedSeconds(email: string, now = new Date()): Promise<number> {
  const row = await getPrisma().loginAttempt.findUnique({
    where: { keyHash: hashEmailForKey(email) },
    select: { blockedUntil: true },
  });
  if (!row?.blockedUntil) return 0;
  return Math.max(0, Math.ceil((row.blockedUntil.getTime() - now.getTime()) / 1000));
}

export interface FailureResult {
  count: number;
  blocked: boolean;
}

/** 记录一次失败；返回累计次数，用于控制审计日志频率 */
export async function recordLoginFailure(email: string, now = new Date()): Promise<FailureResult> {
  const keyHash = hashEmailForKey(email);
  const prisma = getPrisma();
  const existing = await prisma.loginAttempt.findUnique({ where: { keyHash } });

  if (!existing) {
    const created = await prisma.loginAttempt.create({
      data: {
        keyHash,
        failureCount: 1,
        windowStart: now,
        blockedUntil: null,
      },
    });
    return { count: created.failureCount, blocked: false };
  }

  const windowExpired = now.getTime() - existing.windowStart.getTime() > LOGIN_WINDOW_MS;
  const count = windowExpired ? 1 : existing.failureCount + 1;
  const shouldBlock = count >= LOGIN_MAX_FAILURES;
  const blockedUntil = shouldBlock ? new Date(now.getTime() + LOGIN_BLOCK_MS) : existing.blockedUntil;

  await prisma.loginAttempt.update({
    where: { keyHash },
    data: {
      failureCount: count,
      windowStart: windowExpired ? now : existing.windowStart,
      blockedUntil,
    },
  });
  return { count, blocked: shouldBlock };
}

export async function clearLoginFailures(email: string): Promise<void> {
  await getPrisma().loginAttempt.deleteMany({ where: { keyHash: hashEmailForKey(email) } });
}
