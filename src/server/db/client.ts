import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * 数据库访问层（P1-03）
 *
 * 设计要点：
 * - Prisma 7 为 Rust-free 客户端，必须通过 driver adapter（PrismaPg）连接 PostgreSQL；
 *   因此镜像内不存在平台专用的查询引擎二进制（R02 的 ARM64 兼容问题从架构上消除）
 * - 单例 + 懒初始化：只在真正查询时才读取 DATABASE_URL，避免构建/静态分析阶段因缺少
 *   环境变量而失败；连接串缺失时抛出明确的配置错误，不打印连接串本身
 * - 仅允许服务端引用（本模块只被 route / server 侧代码 import）
 */
const globalForPrisma = globalThis as unknown as { __synapseaiPrisma?: PrismaClient };
let moduleClient: PrismaClient | undefined;

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super("数据库未配置");
    this.name = "DatabaseNotConfiguredError";
  }
}

function createClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new DatabaseNotConfiguredError();

  const adapter = new PrismaPg({
    connectionString,
    // Prisma 的 PostgreSQL driver adapter 会把 timestamptz 的当地时间规范化为 +00:00。
    // 数据库会话必须固定 UTC，否则在非 UTC 的服务器时区下会读写都偏移。
    options: "-c timezone=UTC",
    max: 5,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30_000,
    // 驱动层超时：Promise.race 只能放弃等待，不能取消已发出的查询；
    // 这里让 PostgreSQL / pg 客户端真正中断长查询，避免连接池被积压查询占满
    statement_timeout: 5000,
    query_timeout: 5000,
  });

  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "production" ? ["error"] : ["warn", "error"],
  });
}

export function getPrisma(): PrismaClient {
  const existing = globalForPrisma.__synapseaiPrisma ?? moduleClient;
  if (existing) return existing;

  const client = createClient();
  if (process.env.NODE_ENV === "production") {
    moduleClient = client;
  } else {
    // 开发环境热重载时复用同一 client，避免连接池泄漏
    globalForPrisma.__synapseaiPrisma = client;
  }
  return client;
}

export async function disconnectPrisma(): Promise<void> {
  const client = globalForPrisma.__synapseaiPrisma ?? moduleClient;
  globalForPrisma.__synapseaiPrisma = undefined;
  moduleClient = undefined;
  if (!client) return;
  await client.$disconnect().catch(() => {});
}
