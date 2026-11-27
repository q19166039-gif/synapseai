/**
 * 管理员初始化 / 密码重置（P1-04C / P1-04R A11-A12）
 *
 * 只允许在受信任服务器环境执行：
 *   pnpm exec tsx scripts/admin-cli.ts init  --email admin@example.com
 *   pnpm exec tsx scripts/admin-cli.ts reset --email admin@example.com
 *   生产镜像内：node dist-admin/admin-cli.cjs <init|reset> --email ...
 *
 * 密码来源（二选一，不接受明文命令行参数）：
 *   1) 交互输入（TTY 隐藏回显，输入两次）
 *   2) ADMIN_PASSWORD_FILE 指向 600 普通文件（第一行，最大 4 KiB）
 *
 * 安全约束：
 * - 不设置默认密码；重复 init 不覆盖已有账户
 * - 生产模式必须显式使用 MIGRATION_DATABASE_URL，禁止回退应用账户
 * - 初始化 / 重置、会话撤销、审计写入均在事务内；失败整体回滚
 * - 重置后撤销全部会话并清除该账户的登录锁定记录
 * - 邮箱只作为登录标识；本项目没有邮件验证流程，email_verified 保持 NULL
 * - 任何输出都不包含密码、哈希、连接串或原始 SQL 错误
 */
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { Client } from "pg";
import { hashPassword, validatePasswordPolicy } from "../src/server/auth/password";
import { hashEmailForKey } from "../src/server/auth/tokens";

type Command = "init" | "reset";

class CliError extends Error {}

function fail(message: string): never {
  throw new CliError(message);
}

function parseArgs(argv: string[]): { command: Command; email: string } {
  if (argv.some((a) => a === "--password" || a.startsWith("--password="))) {
    fail("不接受明文密码命令行参数；请使用交互输入或 ADMIN_PASSWORD_FILE");
  }
  const command = argv[0];
  if (command !== "init" && command !== "reset") fail("用法：admin-cli <init|reset> --email <邮箱>");
  const idx = argv.indexOf("--email");
  const email = idx >= 0 ? argv[idx + 1] : undefined;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("必须提供合法邮箱：--email <邮箱>");
  return { command, email: email.trim().toLowerCase() };
}

async function readSecret(label: string): Promise<string> {
  if (!process.stdin.isTTY) fail("当前不是交互终端，请改用 ADMIN_PASSWORD_FILE");
  process.stdout.write(label);
  return new Promise<string>((resolve, reject) => {
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
      process.stdout.write("\n");
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          cleanup();
          reject(new CliError("已取消"));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          resolve(value);
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        if (ch >= " ") value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function getPassword(): Promise<string> {
  const file = process.env.ADMIN_PASSWORD_FILE;
  if (file) {
    let stat;
    try {
      stat = lstatSync(file);
    } catch {
      fail("ADMIN_PASSWORD_FILE 无法读取");
    }
    if (!stat.isFile()) fail("ADMIN_PASSWORD_FILE 必须是普通文件（不得为符号链接/设备）");
    if (stat.size <= 0 || stat.size > 4096) fail("ADMIN_PASSWORD_FILE 大小必须在 1..4096 字节");
    if ((stat.mode & 0o077) !== 0) fail("ADMIN_PASSWORD_FILE 权限过宽，必须是 600（不得 group/world 可读）");
    if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
      fail("ADMIN_PASSWORD_FILE 必须属于当前进程用户");
    }
    let content: string;
    try {
      content = readFileSync(file, "utf8");
    } catch {
      fail("ADMIN_PASSWORD_FILE 无法读取");
    }
    const first = content.split(/\r?\n/)[0] ?? "";
    if (!first) fail("ADMIN_PASSWORD_FILE 为空");
    if (first.includes("\u0000")) fail("ADMIN_PASSWORD_FILE 含非法字符");
    return first;
  }
  const first = await readSecret("请输入管理员密码（至少 12 位，字母+数字）：");
  const second = await readSecret("再次输入确认：");
  if (first !== second) fail("两次输入的密码不一致");
  return first;
}

function resolveConnectionString(): string {
  if (process.env.NODE_ENV === "production") {
    if (!process.env.MIGRATION_DATABASE_URL) {
      fail("生产模式必须显式设置 MIGRATION_DATABASE_URL（禁止回退到 DATABASE_URL/应用账户）");
    }
    return process.env.MIGRATION_DATABASE_URL;
  }
  const connectionString = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) fail("缺少 MIGRATION_DATABASE_URL / DATABASE_URL");
  return connectionString;
}

async function runInit(
  client: Client,
  email: string,
  passwordHash: string,
): Promise<void> {
  await client.query("BEGIN");
  try {
    const existing = await client.query<{ id: string }>("select id from users where email = $1", [email]);
    if (existing.rowCount && existing.rowCount > 0) {
      fail("该邮箱已存在，init 不会覆盖已有账户；如需改密请使用 reset");
    }
    const id = randomUUID();
    await client.query(
      `insert into users (id, email, name, password_hash, role, status, email_verified, created_at, updated_at)
       values ($1, $2, null, $3, 'ADMIN', 'ACTIVE', null, now(), now())`,
      [id, email, passwordHash],
    );
    await client.query(
      `insert into audit_logs (id, actor_id, actor_email, action, resource_type, resource_id, metadata)
       values ($4, null, $1, 'admin.init', 'user', $2, $3::jsonb)`,
      [email, id, JSON.stringify({ source: "admin-cli" }), randomUUID()],
    );
    await client.query("COMMIT");
    console.log(`已初始化管理员：${email}（id=${id}）`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function runReset(
  client: Client,
  email: string,
  passwordHash: string,
): Promise<void> {
  await client.query("BEGIN");
  try {
    const existing = await client.query<{ id: string; role: string }>(
      "select id, role from users where email = $1 for update",
      [email],
    );
    const target = existing.rows[0];
    if (!target) fail("目标账户不存在");
    if (target.role !== "ADMIN") fail("目标账户不是管理员，拒绝重置");

    await client.query("update users set password_hash = $2, updated_at = now() where id = $1", [
      target.id,
      passwordHash,
    ]);
    if (process.env.SYNAPSE_TEST_MODE === "1" && process.env.SYNAPSE_TEST_FAIL_ADMIN_RESET === "1") {
      throw new Error("injected reset failure");
    }
    const revoked = await client.query(
      "update sessions set revoked_at = now() where user_id = $1 and revoked_at is null",
      [target.id],
    );
    // 清除该账户的登录锁定，保证合法管理员重置后可立即恢复访问
    await client.query("delete from login_attempts where key_hash = $1", [hashEmailForKey(email)]);
    await client.query(
      `insert into audit_logs (id, actor_id, actor_email, action, resource_type, resource_id, metadata)
       values ($4, null, $1, 'admin.password_reset', 'user', $2, $3::jsonb)`,
      [
        email,
        target.id,
        JSON.stringify({ source: "admin-cli", revokedSessions: revoked.rowCount ?? 0 }),
        randomUUID(),
      ],
    );
    await client.query("COMMIT");
    console.log(`已重置管理员密码：${email}（撤销会话 ${revoked.rowCount ?? 0} 个）`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function main(): Promise<void> {
  const { command, email } = parseArgs(process.argv.slice(2));
  const connectionString = resolveConnectionString();
  const password = await getPassword();
  const policyError = validatePasswordPolicy(password);
  if (policyError) fail(policyError);
  const passwordHash = await hashPassword(password);

  const client = new Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 10_000 });
  try {
    await client.connect();
  } catch {
    fail("数据库连接失败");
  }

  try {
    const who = await client.query<{ current_user: string }>("select current_user");
    const currentUser = who.rows[0]?.current_user;
    if (process.env.NODE_ENV === "production" && currentUser !== "synapseai_migrator") {
      fail("生产模式必须使用 synapseai_migrator 账户执行管理员命令；拒绝其他账户（含超级用户）");
    }
    if (currentUser === "synapseai_app") {
      fail("拒绝使用应用账户执行管理员命令；请使用 synapseai_migrator 连接串");
    }
    if (command === "init") await runInit(client, email, passwordHash);
    else await runReset(client, email, passwordHash);
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((error: unknown) => {
  if (error instanceof CliError) {
    console.error(`错误：${error.message}`);
  } else {
    console.error("错误：执行失败（详细信息已隐藏）");
  }
  process.exit(1);
});
