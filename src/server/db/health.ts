import { getPrisma } from "./client";

/**
 * 数据库就绪检查（R04）
 *
 * 与 /api/healthz（仅进程存活）区分：这里通过 Prisma driver adapter 执行真实
 * `SELECT 1`，同时验证「连接建立 + 凭据认证 + 查询执行」三件事。
 * 使用 ORM 而不是裸 socket，是为了确保就绪检查覆盖真正对外提供数据的那条链路。
 *
 * 失败（凭据错误 / 数据库不可达 / 查询错误 / 超时）统一返回 ok=false，
 * 由路由层转成 503；响应体不包含连接串、SQL 或异常堆栈。
 */
const DEFAULT_TIMEOUT_MS = 3000;

export interface DatabaseHealth {
  ok: boolean;
  latencyMs: number;
}

export async function checkDatabase(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<DatabaseHealth> {
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const query = getPrisma().$queryRaw`SELECT 1`;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("database check timeout")), timeoutMs);
      (timer as unknown as { unref?: () => void }).unref?.();
    });

    try {
      await Promise.race([query, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
      // 超时后查询可能仍在进行，显式吞掉其 rejection，避免未处理拒绝
      query.catch(() => {});
    }

    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch {
    return { ok: false, latencyMs: Date.now() - startedAt };
  }
}
