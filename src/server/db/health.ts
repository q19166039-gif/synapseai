import { getPrisma } from "./client";

/**
 * 数据库就绪检查（R04 + 健康检查补充整改）
 *
 * 两层检查：
 *   1. 连通性：SELECT 1，验证「连接建立 + 凭据认证 + 查询执行」
 *   2. 业务 schema：确认迁移已应用且十三张业务表可访问
 *      —— 数据库可连接但表不存在时，部署阶段不能算成功
 *
 * 超时：Promise.race 只限制"等待时间"，不会取消已发出的查询。真正的取消依赖
 * 驱动层 query_timeout / statement_timeout（见 client.ts），避免连接池被积压查询耗尽。
 *
 * 失败统一返回 ok=false，由路由转 503；响应体不含连接串、SQL 或异常堆栈。
 */
const DEFAULT_TIMEOUT_MS = 3000;

export interface DatabaseHealth {
  ok: boolean;
  latencyMs: number;
  schemaReady: boolean;
}

export async function checkDatabase(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<DatabaseHealth> {
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const queries: Array<Promise<unknown>> = [];
  const race = <T,>(p: Promise<T>) => {
    queries.push(p);
    return p;
  };

  try {
    const client = getPrisma();

    const connectivity = race(client.$queryRaw`SELECT 1`);

    // 单条查询同时验证七张业务表与迁移记录表是否存在；
    // 用 to_regclass（catalog 解析）而不是 information_schema.tables：
    // information_schema 会按当前账户权限过滤，应用账户对 _prisma_migrations
    // 没有任何权限（R08 故意如此），用 information_schema 会永远判为未就绪。
    const schema = race(
      client.$queryRaw<Array<{ present: number; migrations: number }>>`
        SELECT
          num_nonnulls(
            to_regclass('public.users'),
            to_regclass('public.sessions'),
            to_regclass('public.posts'),
            to_regclass('public.categories'),
            to_regclass('public.tags'),
            to_regclass('public.post_tags'),
            to_regclass('public.audit_logs'),
            to_regclass('public.courses'),
            to_regclass('public.course_sections'),
            to_regclass('public.lessons'),
            to_regclass('public.exercises'),
            to_regclass('public.exercise_choices'),
            to_regclass('public.lesson_exercises')
          ) AS present,
          num_nonnulls(to_regclass('public._prisma_migrations')) AS migrations
      `,
    );

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("database check timeout")), timeoutMs);
      (timer as unknown as { unref?: () => void }).unref?.();
    });

    try {
      const [, schemaRows] = (await Promise.race([
        Promise.all([connectivity, schema]),
        timeout,
      ])) as [unknown, Array<{ present: number; migrations: number }>];
      const row = schemaRows[0];
      const schemaReady = Number(row?.present ?? 0) === 13 && Number(row?.migrations ?? 0) >= 1;
      return { ok: schemaReady, latencyMs: Date.now() - startedAt, schemaReady };
    } finally {
      if (timer) clearTimeout(timer);
      // 超时后查询可能仍在进行，显式吞掉 rejection，避免未处理拒绝
      for (const q of queries) q.catch(() => {});
    }
  } catch {
    return { ok: false, latencyMs: Date.now() - startedAt, schemaReady: false };
  }
}
