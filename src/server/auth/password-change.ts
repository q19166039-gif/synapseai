import { getPrisma } from "@/server/db/client";
import { UserStatus } from "@/generated/prisma/enums";
import { AuthError } from "./errors";
import { generateSessionToken } from "./tokens";
import {
  createSessionRecordWithClient,
  revokeAllSessionsForUserWithClient,
} from "./session-store";

export interface ChangePasswordInput {
  userId: string;
  sessionId: string;
  actorEmail: string;
  expectedPasswordHash: string;
  newPasswordHash: string;
  now?: Date;
}

export interface ChangePasswordResult {
  token: string;
  revokedSessions: number;
}

export interface ChangePasswordTestHooks {
  /** 仅供故障注入测试：在密码更新后、撤销会话前抛错，验证整个事务回滚。 */
  afterPasswordUpdate?: () => void;
}

/**
 * 密码修改事务（P1-04R A03/A04）：
 * 1. 对用户行加锁，重新确认账户状态、密码版本（expectedPasswordHash）与当前会话仍有效
 * 2. 更新密码、撤销全部旧会话、创建当前浏览器的新会话、写审计——同一事务
 * 3. 事务提交后才允许调用方下发新 Cookie；任何失败都不会留下“密码已改、旧会话仍有效”的状态
 */
export async function changePasswordAndRotateSession(
  input: ChangePasswordInput,
  hooks: ChangePasswordTestHooks = {},
): Promise<ChangePasswordResult> {
  const now = input.now ?? new Date();
  return getPrisma().$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ password_hash: string | null; status: string }>>`
      SELECT password_hash, status FROM users WHERE id = ${input.userId}::uuid FOR UPDATE
    `;
    const user = rows[0];
    if (!user) throw new AuthError("UNAUTHENTICATED", "登录已失效", 401);
    if (user.status !== UserStatus.ACTIVE) {
      throw new AuthError("CONFLICT", "账户状态已变化", 409);
    }
    if (user.password_hash !== input.expectedPasswordHash) {
      throw new AuthError("CONFLICT", "密码已在其他会话修改", 409);
    }

    const currentSession = await tx.session.findFirst({
      where: {
        id: input.sessionId,
        userId: input.userId,
        revokedAt: null,
        expires: { gt: now },
      },
      select: { id: true },
    });
    if (!currentSession) throw new AuthError("UNAUTHENTICATED", "登录已失效", 401);

    await tx.user.update({
      where: { id: input.userId },
      data: { passwordHash: input.newPasswordHash, updatedAt: now },
    });
    hooks.afterPasswordUpdate?.();

    const revokedSessions = await revokeAllSessionsForUserWithClient(tx, input.userId, now);
    const token = generateSessionToken();
    await createSessionRecordWithClient(tx, input.userId, token, now);
    await tx.auditLog.create({
      data: {
        actorId: input.userId,
        actorEmail: input.actorEmail,
        action: "auth.password_changed",
        resourceType: "user",
        resourceId: input.userId,
        metadata: { revokedSessions },
      },
    });
    return { token, revokedSessions };
  });
}
