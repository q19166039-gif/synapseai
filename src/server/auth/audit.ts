import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/server/db/client";

export interface AuditInput {
  action: string;
  actorId?: string | null;
  actorEmail?: string | null;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

/**
 * 审计日志：只写脱敏元数据，绝不写入密码、会话令牌、Cookie、连接串。
 * 审计写入失败不阻断认证主流程，但会在服务端日志记录动作名（不含参数）。
 */
export async function writeAudit(input: AuditInput): Promise<void> {
  try {
    await getPrisma().auditLog.create({
      data: {
        action: input.action,
        actorId: input.actorId ?? null,
        actorEmail: input.actorEmail ?? null,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        metadata: input.metadata ?? undefined,
      },
    });
  } catch {
    console.error(`[audit] write_failed action=${input.action}`);
  }
}
