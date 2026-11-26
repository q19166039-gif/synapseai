import { Pool } from "pg";

/**
 * 数据库就绪检查（R04）
 *
 * 与健康检查（api/healthz，仅进程存活）区分：
 * - 这里执行真实的 `SELECT 1` 查询，验证“能连上 + 能认证 + 能查询”三件事
 * - 连接失败、认证失败、查询失败、超时都返回 ok=false，由调用方转成 503
 * - 不向调用方返回连接串、SQL、异常堆栈或驱动错误原文
 */
const DEFAULT_TIMEOUT_MS = 3000;

export interface DatabaseHealth {
  ok: boolean;
  latencyMs: number;
}

let sharedPool: Pool | null = null;

function getPool(): Pool {
  if (sharedPool) return sharedPool;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    // 由调用方统一转成 ok=false；这里不打印任何连接信息
    throw new Error("database not configured");
  }

  sharedPool = new Pool({
    connectionString,
    max: 2,
    min: 0,
    connectionTimeoutMillis: DEFAULT_TIMEOUT_MS,
    idleTimeoutMillis: 30_000,
    query_timeout: DEFAULT_TIMEOUT_MS,
    allowExitOnIdle: true,
  });

  // 空闲连接的异步错误若不消费会让进程崩溃；这里吞掉，仅表现为就绪检查失败
  sharedPool.on("error", () => {});

  return sharedPool;
}

/** 关闭连接池（仅测试与进程优雅退出时使用） */
export async function closeDatabase(): Promise<void> {
  if (!sharedPool) return;
  const pool = sharedPool;
  sharedPool = null;
  await pool.end().catch(() => {});
}

export async function checkDatabase(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<DatabaseHealth> {
  const startedAt = Date.now();

  try {
    const pool = getPool();
    const query = pool.query("SELECT 1");

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("database check timeout")), timeoutMs);
      // 不因为探针超时把进程事件循环拖住
      (timer as unknown as { unref?: () => void }).unref?.();
    });

    try {
      await Promise.race([query, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
      // 超时后查询仍可能在跑，确保连接归还，避免连接泄漏
      query.catch(() => {});
    }

    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch {
    return { ok: false, latencyMs: Date.now() - startedAt };
  }
}
