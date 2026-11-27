"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { UserStatus } from "@/generated/prisma/enums";
import { getPrisma } from "@/server/db/client";
import { assertCsrf, clearCsrfCookie, rotateCsrfToken } from "./csrf";
import { AuthError } from "./errors";
import { requireAdminAction } from "./guard";
import { writeAudit } from "./audit";
import { shouldAuditAuthEvent } from "./audit-sampler";
import { cleanupAuthState } from "./maintenance";
import {
  blockedSeconds,
  clearLoginFailures,
  consumeGlobalLoginBudget,
  consumeSourceLoginBudget,
  recordLoginFailure,
  resolveTrustedClientKey,
  tryAcquireHashSlot,
} from "./rate-limit";
import { validatePasswordPolicy, verifyPassword } from "./password";
import { hashPasswordBounded } from "./hash-budget";
import { changePasswordAndRotateSession } from "./password-change";
import { safeAdminNext } from "./redirect";
import {
  clearSessionCookie,
  getSessionToken,
  revokeCurrentSession,
  setSessionCookie,
} from "./session";
import {
  createSessionIfPasswordCurrent,
  createSessionRecordWithClient,
  revokeAllSessionsForUserWithClient,
  revokeSessionByToken,
} from "./session-store";
import { generateSessionToken, hashEmailForKey, normalizeEmail } from "./tokens";

export interface AuthActionState {
  error?: string;
  ok?: string;
}

const GENERIC_LOGIN_ERROR = "邮箱或密码错误";
const THROTTLED_ERROR = "登录尝试过于频繁，请稍后再试";

export async function loginAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const next = safeAdminNext(String(formData.get("next") ?? ""));
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const password = String(formData.get("password") ?? "");
  if (!email || email.length > 254 || !password || password.length > 128) {
    return { error: GENERIC_LOGIN_ERROR };
  }

  try {
    await assertCsrf(formData);
  } catch (error) {
    if (error instanceof AuthError) return { error: "请求校验失败，请刷新页面后重试" };
    throw error;
  }

  let userId: string | null = null;
  let actorEmail: string | null = null;
  let issuedToken: string | null = null;
  try {
    await cleanupAuthState();

    if (!consumeGlobalLoginBudget()) {
      if (shouldAuditAuthEvent("auth.login_throttled", "global-budget")) {
        await writeAudit({
          action: "auth.login_throttled",
          actorEmail: email,
          resourceType: "auth",
          metadata: { reason: "global_budget" },
        });
      }
      return { error: THROTTLED_ERROR };
    }

    const h = await headers();
    const sourceKey = resolveTrustedClientKey((name) => h.get(name));
    if (sourceKey && !consumeSourceLoginBudget(sourceKey)) {
      if (shouldAuditAuthEvent("auth.login_throttled", sourceKey)) {
        await writeAudit({
          action: "auth.login_throttled",
          actorEmail: email,
          resourceType: "auth",
          metadata: { reason: "source_budget" },
        });
      }
      return { error: THROTTLED_ERROR };
    }

    const remaining = await blockedSeconds(email);
    if (remaining > 0) {
      if (shouldAuditAuthEvent("auth.login_blocked", hashEmailForKey(email))) {
        await writeAudit({
          action: "auth.login_blocked",
          actorEmail: email,
          resourceType: "auth",
          metadata: { reason: "rate_limited" },
        });
      }
      return { error: THROTTLED_ERROR };
    }

    const user = await getPrisma().user.findUnique({
      where: { email },
      select: { id: true, email: true, passwordHash: true, status: true },
    });

    const release = tryAcquireHashSlot();
    if (!release) {
      return { error: "登录服务繁忙，请稍后再试" };
    }
    let passwordOk: boolean;
    try {
      passwordOk = await verifyPassword(password, user?.passwordHash ?? null);
    } finally {
      release();
    }

    if (!user || !passwordOk) {
      const failure = await recordLoginFailure(email);
      // 只记录第 1 次与触发锁定的一次，并经过全局采样，避免审计表被打满
      if ((failure.count === 1 || failure.blocked) && shouldAuditAuthEvent("auth.login_failed", hashEmailForKey(email))) {
        await writeAudit({
          action: "auth.login_failed",
          actorEmail: email,
          resourceType: "auth",
          metadata: { reason: "invalid_credentials", count: failure.count },
        });
      }
      return { error: GENERIC_LOGIN_ERROR };
    }

    if (user.status !== UserStatus.ACTIVE) {
      if (shouldAuditAuthEvent("auth.login_failed", hashEmailForKey(email))) {
        await writeAudit({
          action: "auth.login_failed",
          actorEmail: email,
          resourceType: "auth",
          metadata: { reason: "account_inactive" },
        });
      }
      return { error: GENERIC_LOGIN_ERROR };
    }

    const token = generateSessionToken();
    const oldToken = await getSessionToken();
    if (oldToken) await revokeSessionByToken(oldToken);
    const created = await createSessionIfPasswordCurrent(user.id, user.passwordHash, token);
    if (!created) {
      // 并发密码重置/禁用已使旧密码验证失效，不创建会话
      return { error: GENERIC_LOGIN_ERROR };
    }
    issuedToken = token;

    await setSessionCookie(token);
    await rotateCsrfToken();
    await clearLoginFailures(email);
    userId = user.id;
    actorEmail = user.email;
    await writeAudit({
      action: "auth.login",
      actorId: userId,
      actorEmail,
      resourceType: "session",
    });
  } catch {
    // 登录后任何一步失败都不能留下可用的数据库会话/浏览器 Cookie。
    if (issuedToken) {
      await revokeSessionByToken(issuedToken).catch(() => {});
      await clearSessionCookie().catch(() => {});
      await clearCsrfCookie().catch(() => {});
    }
    return { error: "服务暂时不可用，请稍后再试" };
  }

  redirect(next);
}

export async function logoutAction(formData: FormData): Promise<void> {
  await assertCsrf(formData);
  const session = await requireAdminAction();
  await revokeCurrentSession();
  await clearSessionCookie();
  await clearCsrfCookie();
  await writeAudit({
    action: "auth.logout",
    actorId: session.user.id,
    actorEmail: session.user.email,
    resourceType: "session",
    resourceId: session.id,
  });
  redirect("/login");
}

export async function changePasswordAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  try {
    await assertCsrf(formData);
    const session = await requireAdminAction();
    const current = String(formData.get("currentPassword") ?? "");
    const nextPassword = String(formData.get("newPassword") ?? "");
    const confirm = String(formData.get("confirmPassword") ?? "");

    if (!current || nextPassword !== confirm) return { error: "两次输入的新密码不一致" };
    const policyError = validatePasswordPolicy(nextPassword);
    if (policyError) return { error: policyError };

    const user = await getPrisma().user.findUnique({
      where: { id: session.user.id },
      select: { passwordHash: true, status: true },
    });
    if (!user?.passwordHash || user.status !== UserStatus.ACTIVE) {
      return { error: "账户状态已变化，请重新登录" };
    }

    const release = tryAcquireHashSlot();
    if (!release) return { error: "服务繁忙，请稍后再试" };
    let currentOk: boolean;
    try {
      currentOk = await verifyPassword(current, user.passwordHash);
    } finally {
      release();
    }
    if (!currentOk) return { error: "当前密码不正确" };
    if (current === nextPassword) return { error: "新密码不能与当前密码相同" };

    // 新密码哈希同样受 Web 端 2 个 scrypt 槽位约束；拿不到槽位立即返回繁忙，不排队。
    const newPasswordHash = await hashPasswordBounded(nextPassword);
    if (!newPasswordHash) return { error: "服务繁忙，请稍后再试" };
    const result = await changePasswordAndRotateSession({
      userId: session.user.id,
      sessionId: session.id,
      actorEmail: session.user.email,
      expectedPasswordHash: user.passwordHash,
      newPasswordHash,
    });

    // 只有事务成功后才下发当前浏览器的新 Cookie
    await setSessionCookie(result.token);
    await rotateCsrfToken();
  } catch (error) {
    if (error instanceof AuthError) {
      if (error.code === "UNAUTHENTICATED") return { error: "登录已失效，请重新登录" };
      if (error.code === "CONFLICT") return { error: "账户状态或密码已变化，请重新登录" };
      return { error: "请求被拒绝" };
    }
    return { error: "服务暂时不可用，请稍后再试" };
  }
  redirect("/admin/account?changed=1");
}

export async function revokeOtherSessionsAction(formData: FormData): Promise<void> {
  await assertCsrf(formData);
  const session = await requireAdminAction();
  const now = new Date();
  const result = await getPrisma().$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT status FROM users WHERE id = ${session.user.id}::uuid FOR UPDATE
    `;
    if (rows[0]?.status !== UserStatus.ACTIVE) {
      throw new AuthError("UNAUTHENTICATED", "登录已失效", 401);
    }
    const current = await tx.session.findFirst({
      where: { id: session.id, userId: session.user.id, revokedAt: null, expires: { gt: now } },
      select: { id: true },
    });
    if (!current) throw new AuthError("UNAUTHENTICATED", "登录已失效", 401);

    const revoked = await revokeAllSessionsForUserWithClient(tx, session.user.id, now);
    const token = generateSessionToken();
    await createSessionRecordWithClient(tx, session.user.id, token, now);
    await tx.auditLog.create({
      data: {
        actorId: session.user.id,
        actorEmail: session.user.email,
        action: "auth.sessions_revoked",
        resourceType: "session",
        metadata: { revokedSessions: revoked },
      },
    });
    return { token, revoked };
  });

  await setSessionCookie(result.token);
  await rotateCsrfToken();
  redirect("/admin/account?revoked=1");
}
