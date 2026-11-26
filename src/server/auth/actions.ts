"use server";

import { redirect } from "next/navigation";
import { UserStatus } from "@/generated/prisma/enums";
import { getPrisma } from "@/server/db/client";
import { assertCsrf } from "./csrf";
import { AuthError } from "./errors";
import { requireAdminAction } from "./guard";
import { writeAudit } from "./audit";
import { blockedSeconds, clearLoginFailures, recordLoginFailure } from "./rate-limit";
import { hashPassword, validatePasswordPolicy, verifyPassword } from "./password";
import { safeAdminNext } from "./redirect";
import { clearSessionCookie, createSessionForUser, getSessionToken, revokeCurrentSession } from "./session";
import { revokeAllSessionsForUser } from "./session-store";
import { normalizeEmail } from "./tokens";

export interface AuthActionState {
  error?: string;
  ok?: string;
}

const GENERIC_LOGIN_ERROR = "邮箱或密码错误";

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
  try {
    const remaining = await blockedSeconds(email);
    if (remaining > 0) {
      await writeAudit({
        action: "auth.login_blocked",
        actorEmail: email,
        resourceType: "auth",
        metadata: { reason: "rate_limited" },
      });
      return { error: "登录尝试过于频繁，请稍后再试" };
    }

    const user = await getPrisma().user.findUnique({
      where: { email },
      select: { id: true, email: true, passwordHash: true, status: true },
    });
    const passwordOk = await verifyPassword(password, user?.passwordHash ?? null);

    if (!user || !passwordOk) {
      const failure = await recordLoginFailure(email);
      // 只记录第 1 次与触发锁定的一次，避免恶意请求把审计表打满
      if (failure.count === 1 || failure.blocked) {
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
      await writeAudit({
        action: "auth.login_failed",
        actorEmail: email,
        resourceType: "auth",
        metadata: { reason: "account_inactive" },
      });
      return { error: GENERIC_LOGIN_ERROR };
    }

    await clearLoginFailures(email);
    const oldToken = await getSessionToken();
    await createSessionForUser(user.id, oldToken);
    userId = user.id;
    actorEmail = user.email;
  } catch {
    return { error: "服务暂时不可用，请稍后再试" };
  }

  await writeAudit({
    action: "auth.login",
    actorId: userId,
    actorEmail,
    resourceType: "session",
  });
  redirect(next);
}

export async function logoutAction(formData: FormData): Promise<void> {
  await assertCsrf(formData);
  const session = await requireAdminAction();
  await revokeCurrentSession();
  await clearSessionCookie();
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
      select: { passwordHash: true },
    });
    if (!user?.passwordHash || !(await verifyPassword(current, user.passwordHash))) {
      return { error: "当前密码不正确" };
    }
    if (current === nextPassword) return { error: "新密码不能与当前密码相同" };

    const passwordHash = await hashPassword(nextPassword);
    await getPrisma().user.update({ where: { id: session.user.id }, data: { passwordHash } });
    const revoked = await revokeAllSessionsForUser(session.user.id);
    await createSessionForUser(session.user.id);
    await writeAudit({
      action: "auth.password_changed",
      actorId: session.user.id,
      actorEmail: session.user.email,
      resourceType: "user",
      resourceId: session.user.id,
      metadata: { revokedSessions: revoked },
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return { error: error.code === "UNAUTHENTICATED" ? "登录已失效，请重新登录" : "请求被拒绝" };
    }
    return { error: "服务暂时不可用，请稍后再试" };
  }
  redirect("/admin/account?changed=1");
}

export async function revokeOtherSessionsAction(formData: FormData): Promise<void> {
  await assertCsrf(formData);
  const session = await requireAdminAction();
  // 撤销后重新签发当前会话，保持当前浏览器可用
  const revoked = await revokeAllSessionsForUser(session.user.id);
  await createSessionForUser(session.user.id);
  await writeAudit({
    action: "auth.sessions_revoked",
    actorId: session.user.id,
    actorEmail: session.user.email,
    resourceType: "session",
    metadata: { revokedSessions: revoked },
  });
  redirect("/admin/account?revoked=1");
}
