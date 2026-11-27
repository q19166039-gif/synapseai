import { getPrisma } from "@/server/db/client";

/**
 * 认证数据低频维护（P1-04R A08）
 *
 * 不引入独立定时任务：在认证请求路径上按时间戳触发，单次有界删除。
 * - 只清理已过期/已撤销一段时间的会话，绝不删除有效会话
 * - 只清理已解除锁定超过 1 天且窗口超过 7 天的限流记录，不影响正在生效的锁定
 * - 审计日志不在此清理（应用账户也没有 DELETE 权限）
 */
const LOGIN_CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
const SESSION_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const LOGIN_BATCH = 200;
const SESSION_BATCH = 500;
const REVOKED_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const EXPIRED_GRACE_MS = 24 * 60 * 60 * 1000;

let lastLoginCleanup = 0;
let lastSessionCleanup = 0;

async function cleanupLoginAttempts(now: Date): Promise<void> {
  const blockedCutoff = new Date(now.getTime() - EXPIRED_GRACE_MS);
  const windowCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  await getPrisma().$executeRaw`
    DELETE FROM login_attempts
    WHERE id IN (
      SELECT id FROM login_attempts
      WHERE (blocked_until IS NOT NULL AND blocked_until < ${blockedCutoff}::timestamptz)
         OR (blocked_until IS NULL AND window_start < ${windowCutoff}::timestamptz)
      ORDER BY updated_at ASC
      LIMIT ${LOGIN_BATCH}
    )
  `;
}

async function cleanupSessions(now: Date): Promise<void> {
  const revokedCutoff = new Date(now.getTime() - REVOKED_GRACE_MS);
  const expiredCutoff = new Date(now.getTime() - EXPIRED_GRACE_MS);
  await getPrisma().$executeRaw`
    DELETE FROM sessions
    WHERE id IN (
      SELECT id FROM sessions
      WHERE (revoked_at IS NOT NULL AND revoked_at < ${revokedCutoff}::timestamptz)
         OR expires < ${expiredCutoff}::timestamptz
      ORDER BY created_at ASC
      LIMIT ${SESSION_BATCH}
    )
  `;
}

export async function cleanupAuthState(now = new Date(), force = false): Promise<void> {
  const timestamp = now.getTime();
  if (force || timestamp - lastLoginCleanup >= LOGIN_CLEANUP_INTERVAL_MS) {
    lastLoginCleanup = timestamp;
    try {
      await cleanupLoginAttempts(now);
    } catch {
      console.error("[auth] login_attempts_cleanup_failed");
    }
  }
  if (force || timestamp - lastSessionCleanup >= SESSION_CLEANUP_INTERVAL_MS) {
    lastSessionCleanup = timestamp;
    try {
      await cleanupSessions(now);
    } catch {
      console.error("[auth] sessions_cleanup_failed");
    }
  }
}

export function resetAuthCleanupForTests(): void {
  if (process.env.NODE_ENV !== "test") return;
  lastLoginCleanup = 0;
  lastSessionCleanup = 0;
}
