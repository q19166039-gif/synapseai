import { notFound, redirect } from "next/navigation";
import { UserRole } from "@/generated/prisma/enums";
import { AuthError } from "./errors";
import { getCurrentSession } from "./session";
import { writeAudit } from "./audit";
import type { SessionRecord } from "./session-store";

/** 页面级守卫：未登录跳登录页，非管理员 404（不泄露后台存在性） */
export async function requireAdminPage(nextPath = "/admin"): Promise<SessionRecord> {
  const session = await getCurrentSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  if (session.user.role !== UserRole.ADMIN) {
    await writeAudit({
      action: "auth.forbidden",
      actorId: session.user.id,
      actorEmail: session.user.email,
      resourceType: "admin",
      resourceId: nextPath,
      metadata: { reason: "role_not_admin" },
    });
    notFound();
  }
  return session;
}

/** API / Route Handler 守卫：未登录 401，非管理员 403 */
export async function requireAdminApi(): Promise<SessionRecord> {
  const session = await getCurrentSession();
  if (!session) throw new AuthError("UNAUTHENTICATED", "未登录", 401);
  if (session.user.role !== UserRole.ADMIN) throw new AuthError("FORBIDDEN", "无权访问", 403);
  return session;
}

/** Server Action 守卫（不跳转，由调用方返回统一错误） */
export async function requireAdminAction(): Promise<SessionRecord> {
  const session = await getCurrentSession();
  if (!session) throw new AuthError("UNAUTHENTICATED", "未登录", 401);
  if (session.user.role !== UserRole.ADMIN) throw new AuthError("FORBIDDEN", "无权访问", 403);
  return session;
}
