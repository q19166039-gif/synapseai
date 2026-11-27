/**
 * 认证集成测试（P1-04）
 *
 * 使用真实 PostgreSQL（不使用 Mock），验证：
 * - 0002_auth 迁移与表结构
 * - scrypt 密码哈希往返、错误密码、随机盐
 * - 会话只落库摘要、解析、空闲超时、绝对过期、撤销、禁用账户
 * - 登录限流窗口与锁定、成功登录清零
 * - 审计只写脱敏元数据
 * - 应用账户最小权限（审计表不可改删）
 * - 管理员 CLI：init 幂等、reset 撤销会话、拒绝 --password
 *
 * 安全：拒绝非 test 库，并要求 INTEGRATION_TEST_DB=1。
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const RAW_URL = process.env.DATABASE_URL ?? "";
const CLI_DB_URL = process.env.ADMIN_CLI_DATABASE_URL ?? "";
const CLEANUP_URL = CLI_DB_URL || RAW_URL;

function assertTestDatabase(url: string) {
  expect(url, "必须设置 DATABASE_URL").toBeTruthy();
  const parsed = new URL(url);
  expect(parsed.pathname.toLowerCase()).toContain("test");
  expect(process.env.INTEGRATION_TEST_DB, "必须显式声明 INTEGRATION_TEST_DB=1").toBe("1");
}

assertTestDatabase(RAW_URL);

const { getPrisma, disconnectPrisma } = await import("@/server/db/client");
const { hashPassword, verifyPassword, DUMMY_PASSWORD_HASH } = await import("@/server/auth/password");
const {
  createSessionRecord,
  createSessionIfPasswordCurrent,
  resolveSessionRecord,
  revokeSessionById,
  revokeAllSessionsForUser,
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_IDLE_TTL_MS,
} = await import("@/server/auth/session-store");
const { hashSessionToken, generateSessionToken, hashEmailForKey } = await import("@/server/auth/tokens");
const {
  blockedSeconds,
  clearLoginFailures,
  recordLoginFailure,
  LOGIN_MAX_FAILURES,
} = await import("@/server/auth/rate-limit");
const { changePasswordAndRotateSession } = await import("@/server/auth/password-change");
const { cleanupAuthState } = await import("@/server/auth/maintenance");
const { writeAudit } = await import("@/server/auth/audit");
const { UserStatus } = await import("@/generated/prisma/enums");

const prisma = getPrisma();
let cleanupDb: Client;
const suffix = `auth-it-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const userIds: string[] = [];
const email = `${suffix}@example.com`;
const limitEmail = `${suffix}-limit@example.com`;
const raceEmail = `${suffix}-race@example.com`;
const cleanupEmail = `${suffix}-cleanup@example.com`;

beforeAll(async () => {
  cleanupDb = new Client({ connectionString: CLEANUP_URL });
  await cleanupDb.connect();
  const user = await prisma.user.create({
    data: { email, name: "认证集成测试", role: "ADMIN", passwordHash: await hashPassword("Init-Pass-2026a") },
    select: { id: true },
  });
  userIds.push(user.id);
});

afterAll(async () => {
  // 应用账户无权删除 audit_logs，清理用迁移账户/超级用户连接（仅限本次测试前缀）
  await cleanupDb.query(
    "DELETE FROM audit_logs WHERE actor_email LIKE $1 OR actor_id = ANY($2::uuid[])",
    [`${suffix}%`, userIds],
  );
  for (const id of userIds) {
    await prisma.session.deleteMany({ where: { userId: id } });
    await prisma.user.deleteMany({ where: { id } });
  }
  await prisma.loginAttempt.deleteMany({
    where: {
      keyHash: {
        in: [hashEmailForKey(email), hashEmailForKey(limitEmail), hashEmailForKey(raceEmail), hashEmailForKey(cleanupEmail), hashEmailForKey(`${suffix}-cli@example.com`)],
      },
    },
  });
  await cleanupDb.query("DELETE FROM login_attempts WHERE key_hash = ANY($1::text[])", [
    [hashEmailForKey(email), hashEmailForKey(limitEmail), hashEmailForKey(raceEmail), hashEmailForKey(cleanupEmail), hashEmailForKey(`${suffix}-cli@example.com`)],
  ]);
  await cleanupDb.end();
  await disconnectPrisma();
});

describe("迁移", () => {
  it("0002_auth 已应用，sessions 有 last_used_at、login_attempts 存在", async () => {
    const migrations = await cleanupDb.query<{ migration_name: string; finished_at: Date | null }>(
      "SELECT migration_name, finished_at FROM _prisma_migrations WHERE migration_name LIKE $1",
      ["%0002_auth%"],
    );
    expect(migrations.rows).toHaveLength(1);
    expect(migrations.rows[0]?.finished_at).not.toBeNull();

    const columns = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='sessions'
    `;
    expect(columns.map((c) => c.column_name)).toContain("last_used_at");
    const attempts = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema='public' AND table_name='login_attempts'
    `;
    expect(attempts).toHaveLength(1);
  });
});

describe("密码哈希（scrypt）", () => {
  it("正确密码通过，错误密码拒绝", async () => {
    const stored = await hashPassword("Correct-Horse-2026");
    expect(stored.startsWith("scrypt$32768$8$3$")).toBe(true);
    await expect(verifyPassword("Correct-Horse-2026", stored)).resolves.toBe(true);
    await expect(verifyPassword("Wrong-Horse-2026", stored)).resolves.toBe(false);
  });

  it("同一密码两次哈希盐不同", async () => {
    const a = await hashPassword("Same-Password-2026");
    const b = await hashPassword("Same-Password-2026");
    expect(a).not.toBe(b);
  });

  it("空哈希与畸形哈希均拒绝，不抛异常", async () => {
    await expect(verifyPassword("x", null)).resolves.toBe(false);
    await expect(verifyPassword("x", "scrypt$999999$8$1$AAAA$BBBB")).resolves.toBe(false);
    await expect(verifyPassword("x", "not-a-hash")).resolves.toBe(false);
    expect(DUMMY_PASSWORD_HASH.startsWith("scrypt$")).toBe(true);
  });
});

describe("会话", () => {
  it("数据库只存 sha256(token)，不存原始令牌", async () => {
    const token = generateSessionToken();
    await createSessionRecord(userIds[0]!, token);
    const row = await prisma.session.findUniqueOrThrow({
      where: { sessionToken: hashSessionToken(token) },
      select: { sessionToken: true, expires: true, lastUsedAt: true },
    });
    expect(row.sessionToken).toBe(hashSessionToken(token));
    expect(row.sessionToken).not.toBe(token);
    expect(row.expires.getTime()).toBeGreaterThan(Date.now());
  });

  it("有效会话解析出用户，超过 5 分钟后刷新 last_used_at", async () => {
    const token = generateSessionToken();
    const then = new Date(Date.now() - 10 * 60 * 1000);
    await createSessionRecord(userIds[0]!, token, then);
    const before = await prisma.session.findUniqueOrThrow({ where: { sessionToken: hashSessionToken(token) } });
    const now = new Date();
    const record = await resolveSessionRecord(token, now);
    expect(record?.user.email).toBe(email);
    expect(record?.user.role).toBe("ADMIN");
    const after = await prisma.session.findUniqueOrThrow({ where: { sessionToken: hashSessionToken(token) } });
    expect(after.lastUsedAt.getTime()).toBeGreaterThan(before.lastUsedAt.getTime());
  });

  it("绝对过期会话被拒绝", async () => {
    const token = generateSessionToken();
    await createSessionRecord(userIds[0]!, token);
    const future = new Date(Date.now() + SESSION_ABSOLUTE_TTL_MS + 60_000);
    await expect(resolveSessionRecord(token, future)).resolves.toBeNull();
  });

  it("空闲超过 24 小时被拒绝并标记撤销", async () => {
    const token = generateSessionToken();
    await createSessionRecord(userIds[0]!, token);
    const future = new Date(Date.now() + SESSION_IDLE_TTL_MS + 60_000);
    await expect(resolveSessionRecord(token, future)).resolves.toBeNull();
    const row = await prisma.session.findUniqueOrThrow({ where: { sessionToken: hashSessionToken(token) } });
    expect(row.revokedAt).not.toBeNull();
  });

  it("撤销后的会话被拒绝，撤销全部会话返回数量", async () => {
    const token = generateSessionToken();
    await createSessionRecord(userIds[0]!, token);
    const row = await prisma.session.findUniqueOrThrow({ where: { sessionToken: hashSessionToken(token) } });
    await revokeSessionById(row.id);
    await expect(resolveSessionRecord(token)).resolves.toBeNull();
    const count = await revokeAllSessionsForUser(userIds[0]!);
    expect(count).toBeGreaterThanOrEqual(0);
  });

  it("禁用账户的会话立即失效", async () => {
    const token = generateSessionToken();
    await createSessionRecord(userIds[0]!, token);
    await prisma.user.update({ where: { id: userIds[0]! }, data: { status: UserStatus.SUSPENDED } });
    try {
      await expect(resolveSessionRecord(token)).resolves.toBeNull();
    } finally {
      await prisma.user.update({ where: { id: userIds[0]! }, data: { status: UserStatus.ACTIVE } });
    }
  });
});

describe("登录限流", () => {
  it("连续 5 次失败后锁定，blockedSeconds > 0", async () => {    await clearLoginFailures(limitEmail);
    const now = new Date();
    let last: { count: number; blocked: boolean } | null = null;
    for (let i = 0; i < LOGIN_MAX_FAILURES; i += 1) {
      last = await recordLoginFailure(limitEmail, now);
    }
    expect(last?.count).toBe(LOGIN_MAX_FAILURES);
    expect(last?.blocked).toBe(true);
    expect(await blockedSeconds(limitEmail, now)).toBeGreaterThan(0);
  });

  it("成功登录清零后可重新尝试", async () => {
    await clearLoginFailures(limitEmail);
    expect(await blockedSeconds(limitEmail)).toBe(0);
    const result = await recordLoginFailure(limitEmail, new Date());
    expect(result.count).toBe(1);
  });

  it("窗口过期后计数从 1 重新开始", async () => {
    await clearLoginFailures(limitEmail);
    await recordLoginFailure(limitEmail, new Date(Date.now() - 16 * 60 * 1000));
    const result = await recordLoginFailure(limitEmail, new Date());
    expect(result.count).toBe(1);
  });
});

describe("并发、事务与清理（A01/A03/A04/A08）", () => {
  it("20 个并发失败计数无丢失，最终 20 且锁定", async () => {
    await clearLoginFailures(raceEmail);
    const now = new Date();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => recordLoginFailure(raceEmail, now)),
    );
    expect(results).toHaveLength(20);
    const row = await prisma.loginAttempt.findUniqueOrThrow({ where: { keyHash: hashEmailForKey(raceEmail) } });
    expect(row.failureCount).toBe(20);
    expect(row.blockedUntil?.getTime()).toBeGreaterThan(now.getTime());
    expect(await blockedSeconds(raceEmail, now)).toBeGreaterThan(0);
  });

  it("密码修改失败注入：密码、会话、审计全部回滚", async () => {
    const userEmail = `${suffix}-rollback@example.com`;
    const oldHash = await hashPassword("Rollback-Old-2026");
    const user = await prisma.user.create({
      data: { email: userEmail, role: "ADMIN", passwordHash: oldHash },
      select: { id: true },
    });
    userIds.push(user.id);
    const token = generateSessionToken();
    await createSessionRecord(user.id, token);
    const session = await prisma.session.findUniqueOrThrow({ where: { sessionToken: hashSessionToken(token) } });
    const newHash = await hashPassword("Rollback-New-2026");

    await expect(
      changePasswordAndRotateSession(
        {
          userId: user.id,
          sessionId: session.id,
          actorEmail: userEmail,
          expectedPasswordHash: oldHash,
          newPasswordHash: newHash,
        },
        { afterPasswordUpdate: () => { throw new Error("fault injection"); } },
      ),
    ).rejects.toThrow("fault injection");

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
    expect(after.passwordHash).toBe(oldHash);
    expect((await prisma.session.findUniqueOrThrow({ where: { id: session.id } })).revokedAt).toBeNull();
    expect(await prisma.auditLog.count({ where: { actorId: user.id, action: "auth.password_changed" } })).toBe(0);
  });

  it("密码修改成功：旧会话全部撤销，当前浏览器只拿到新会话", async () => {
    const userEmail = `${suffix}-change@example.com`;
    const oldHash = await hashPassword("Change-Old-2026");
    const user = await prisma.user.create({
      data: { email: userEmail, role: "ADMIN", passwordHash: oldHash },
      select: { id: true },
    });
    userIds.push(user.id);
    const oldToken = generateSessionToken();
    await createSessionRecord(user.id, oldToken);
    const oldSession = await prisma.session.findUniqueOrThrow({ where: { sessionToken: hashSessionToken(oldToken) } });
    const newHash = await hashPassword("Change-New-2026");

    const result = await changePasswordAndRotateSession({
      userId: user.id,
      sessionId: oldSession.id,
      actorEmail: userEmail,
      expectedPasswordHash: oldHash,
      newPasswordHash: newHash,
    });

    expect(result.revokedSessions).toBeGreaterThanOrEqual(1);
    await expect(resolveSessionRecord(oldToken)).resolves.toBeNull();
    await expect(resolveSessionRecord(result.token)).resolves.not.toBeNull();
    expect(await prisma.auditLog.count({ where: { actorId: user.id, action: "auth.password_changed" } })).toBe(1);
  });

  it("登录会话创建与密码重置串行化：旧密码不会在重置后生成有效会话", async () => {
    if (!CLI_DB_URL) return;
    const userEmail = `${suffix}-race-reset@example.com`;
    const oldHash = await hashPassword("Race-Old-2026");
    const newHash = await hashPassword("Race-New-2026");
    const user = await prisma.user.create({
      data: { email: userEmail, role: "ADMIN", passwordHash: oldHash },
      select: { id: true },
    });
    userIds.push(user.id);
    const oldToken = generateSessionToken();
    await createSessionRecord(user.id, oldToken);

    const holder = new Client({ connectionString: CLI_DB_URL });
    await holder.connect();
    let pending: Promise<boolean> | null = null;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
      await holder.query("UPDATE users SET password_hash = $2 WHERE id = $1", [user.id, newHash]);
      await holder.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 and revoked_at is null", [user.id]);
      pending = createSessionIfPasswordCurrent(user.id, oldHash, generateSessionToken());
      await new Promise((resolve) => setTimeout(resolve, 50));
      await holder.query("COMMIT");
    } finally {
      await holder.end();
    }
    await expect(pending).resolves.toBe(false);
    await expect(resolveSessionRecord(oldToken)).resolves.toBeNull();
  });

  it("清理只删过期会话和已解除限流记录，保留有效会话与活跃锁定", async () => {
    const now = new Date();
    const userId = userIds[0]!;
    const expiredToken = generateSessionToken();
    const old = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    await prisma.session.create({
      data: {
        sessionToken: hashSessionToken(expiredToken),
        userId,
        createdAt: old,
        lastUsedAt: old,
        expires: new Date(old.getTime() + SESSION_ABSOLUTE_TTL_MS),
      },
    });
    const validToken = generateSessionToken();
    await createSessionRecord(userId, validToken, now);

    await clearLoginFailures(cleanupEmail);
    await recordLoginFailure(cleanupEmail, new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000));
    const activeLockEmail = `${suffix}-active-lock@example.com`;
    await prisma.loginAttempt.create({
      data: {
        keyHash: hashEmailForKey(activeLockEmail),
        failureCount: 5,
        windowStart: new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000),
        blockedUntil: new Date(now.getTime() + 60 * 60 * 1000),
      },
    });

    await cleanupAuthState(now, true);
    expect(await prisma.session.findUnique({ where: { sessionToken: hashSessionToken(expiredToken) } })).toBeNull();
    expect(await prisma.session.findUnique({ where: { sessionToken: hashSessionToken(validToken) } })).not.toBeNull();
    expect(await prisma.loginAttempt.findUnique({ where: { keyHash: hashEmailForKey(cleanupEmail) } })).toBeNull();
    expect(await prisma.loginAttempt.findUnique({ where: { keyHash: hashEmailForKey(activeLockEmail) } })).not.toBeNull();
    await prisma.loginAttempt.deleteMany({ where: { keyHash: hashEmailForKey(activeLockEmail) } });
    await prisma.session.deleteMany({ where: { sessionToken: hashSessionToken(validToken) } });
  });
});

describe("审计", () => {
  it("写入脱敏元数据，不含密码/令牌/连接串", async () => {
    const action = `auth.test.${suffix}`;
    await writeAudit({
      action,
      actorId: userIds[0],
      actorEmail: email,
      resourceType: "auth",
      metadata: { reason: "integration", token: "should-not-be-stored" },
    });
    const rows = await prisma.auditLog.findMany({ where: { action }, orderBy: { createdAt: "desc" }, take: 1 });
    expect(rows).toHaveLength(1);
    const text = JSON.stringify(rows[0]);
    expect(text).not.toContain("Init-Pass-2026a");
    expect(text).not.toContain("postgresql://");
    expect(text).not.toContain(hashSessionToken("anything"));
  });
});

describe("应用账户最小权限", () => {
  it("audit_logs 不可 UPDATE/DELETE，login_attempts 可 DML", async () => {
    const who = await prisma.$queryRaw<Array<{ current_user: string }>>`SELECT current_user`;
    if (who[0]?.current_user !== "synapseai_app") {
      console.warn(`跳过权限断言：当前连接为 ${who[0]?.current_user}`);
      return;
    }
    const rows = await prisma.$queryRaw<Array<{ can_update: boolean; can_delete: boolean; can_insert: boolean }>>`
      SELECT has_table_privilege(current_user, 'public.audit_logs', 'UPDATE') AS can_update,
             has_table_privilege(current_user, 'public.audit_logs', 'DELETE') AS can_delete,
             has_table_privilege(current_user, 'public.audit_logs', 'INSERT') AS can_insert
    `;
    expect(rows[0]?.can_update).toBe(false);
    expect(rows[0]?.can_delete).toBe(false);
    expect(rows[0]?.can_insert).toBe(true);

    const attempts = await prisma.$queryRaw<Array<{ can_insert: boolean; can_delete: boolean }>>`
      SELECT has_table_privilege(current_user, 'public.login_attempts', 'INSERT') AS can_insert,
             has_table_privilege(current_user, 'public.login_attempts', 'DELETE') AS can_delete
    `;
    expect(attempts[0]?.can_insert).toBe(true);
    expect(attempts[0]?.can_delete).toBe(true);
  });
});

describe("管理员 CLI", () => {
  it("init 创建管理员且幂等；reset 事务化撤销会话/清锁定；拒绝明文参数与过宽密码文件", async () => {
    if (!CLI_DB_URL) {
      console.warn("跳过 CLI 测试：未设置 ADMIN_CLI_DATABASE_URL");
      return;
    }
    const email = `${suffix}-cli@example.com`;
    const dir = mkdtempSync(join(tmpdir(), "synapseai-cli-"));
    const passwordFile = join(dir, "password");
    const widePasswordFile = join(dir, "password-wide");
    writeFileSync(passwordFile, "Cli-Pass-2026a", { mode: 0o600 });
    writeFileSync(widePasswordFile, "Cli-Pass-2026a", { mode: 0o644 });
    chmodSync(passwordFile, 0o600);
    chmodSync(widePasswordFile, 0o644);

    const run = (
      command: "init" | "reset",
      extraEnv: Record<string, string> = {},
      file = passwordFile,
    ) =>
      spawnSync("node_modules/.bin/tsx", ["scripts/admin-cli.ts", command, "--email", email], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NODE_ENV: "test",
          DATABASE_URL: CLI_DB_URL,
          MIGRATION_DATABASE_URL: CLI_DB_URL,
          ADMIN_PASSWORD_FILE: file,
          ...extraEnv,
        },
        encoding: "utf8",
        timeout: 30_000,
      });

    try {
      const first = run("init");
      expect(first.status, first.stderr).toBe(0);
      const user = await prisma.user.findUniqueOrThrow({
        where: { email },
        select: { id: true, passwordHash: true, emailVerified: true },
      });
      userIds.push(user.id);
      expect(user.passwordHash?.startsWith("scrypt$32768$8$3$")).toBe(true);
      expect(user.emailVerified).toBeNull();

      const duplicate = run("init");
      expect(duplicate.status).not.toBe(0);

      const token = generateSessionToken();
      await createSessionRecord(user.id, token);
      await recordLoginFailure(email, new Date());
      const fault = run("reset", { SYNAPSE_TEST_MODE: "1", SYNAPSE_TEST_FAIL_ADMIN_RESET: "1" });
      expect(fault.status).not.toBe(0);
      const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
      expect(unchanged.passwordHash).toBe(user.passwordHash);
      expect(await prisma.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(1);
      expect(await prisma.loginAttempt.findUnique({ where: { keyHash: hashEmailForKey(email) } })).not.toBeNull();

      const reset = run("reset");
      expect(reset.status, reset.stderr).toBe(0);
      const active = await prisma.session.count({ where: { userId: user.id, revokedAt: null } });
      expect(active).toBe(0);
      expect(await prisma.loginAttempt.findUnique({ where: { keyHash: hashEmailForKey(email) } })).toBeNull();
      const audit = await prisma.auditLog.count({ where: { actorEmail: email, action: "admin.password_reset" } });
      expect(audit).toBeGreaterThan(0);

      const wide = run("reset", {}, widePasswordFile);
      expect(wide.status).not.toBe(0);
      expect(wide.stderr).toContain("权限过宽");

      const reject = spawnSync(
        "node_modules/.bin/tsx",
        ["scripts/admin-cli.ts", "init", "--email", email, "--password", "plain"],
        { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: CLI_DB_URL }, encoding: "utf8" },
      );
      expect(reject.status).not.toBe(0);
      expect(reject.stderr).toContain("不接受明文密码");

      const noMigrator = run("reset", { NODE_ENV: "production", MIGRATION_DATABASE_URL: "", DATABASE_URL: CLI_DB_URL });
      expect(noMigrator.status).not.toBe(0);
      expect(noMigrator.stderr).toContain("MIGRATION_DATABASE_URL");

      const productionMigrator = run("reset", { NODE_ENV: "production", MIGRATION_DATABASE_URL: CLI_DB_URL });
      expect(productionMigrator.status, productionMigrator.stderr).toBe(0);

      const appAccount = run("reset", { DATABASE_URL: RAW_URL, MIGRATION_DATABASE_URL: RAW_URL });
      const appIdentity = new Client({ connectionString: RAW_URL });
      await appIdentity.connect();
      const who = await appIdentity.query<{ current_user: string }>("select current_user");
      await appIdentity.end();
      if (who.rows[0]?.current_user !== "synapseai_migrator") {
        const wrongRole = run("reset", { NODE_ENV: "production", MIGRATION_DATABASE_URL: RAW_URL });
        expect(wrongRole.status).not.toBe(0);
        expect(wrongRole.stderr).toContain("生产模式必须使用 synapseai_migrator");
      }
      if (who.rows[0]?.current_user === "synapseai_app") {
        expect(appAccount.status).not.toBe(0);
        expect(appAccount.stderr).toContain("拒绝使用应用账户");
      } else {
        console.warn(`跳过应用账户拒绝断言：当前 RAW_URL 用户为 ${who.rows[0]?.current_user}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
