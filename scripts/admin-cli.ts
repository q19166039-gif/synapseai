/**
 * 管理员初始化 / 密码重置（P1-04C）
 *
 * 只允许在受信任服务器环境执行：
 *   pnpm exec tsx scripts/admin-cli.ts init  --email admin@example.com
 *   pnpm exec tsx scripts/admin-cli.ts reset --email admin@example.com
 *   生产镜像内：node admin-cli.cjs <init|reset> --email ...
 *
 * 密码来源（二选一，不接受明文命令行参数）：
 *   1) 交互输入（TTY 隐藏回显，输入两次）
 *   2) ADMIN_PASSWORD_FILE 指向 root:600 文件（第一行）
 *
 * 安全约束：
 * - 不设置默认密码；重复 init 不覆盖已有账户
 * - 不使用应用账户（synapseai_app）执行；优先使用 MIGRATION_DATABASE_URL
 * - 初始化 / 重置写入 audit_logs；重置后撤销该用户全部会话
 * - 任何输出都不包含密码、哈希、连接串
 */
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { Client } from "pg";
import { hashPassword, validatePasswordPolicy } from "../src/server/auth/password";

type Command = "init" | "reset";

function fail(message: string): never {
  console.error(`错误：${message}`);
  process.exit(1);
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
          reject(new Error("已取消"));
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
      stat = statSync(file);
    } catch {
      fail("ADMIN_PASSWORD_FILE 无法读取");
    }
    if ((stat.mode & 0o077) !== 0) fail("ADMIN_PASSWORD_FILE 权限过宽，必须是 600（不得 group/world 可读）");
    const content = readFileSync(file, "utf8").split(/\r?\n/)[0] ?? "";
    if (!content) fail("ADMIN_PASSWORD_FILE 为空");
    return content;
  }
  const first = await readSecret("请输入管理员密码（至少 12 位，字母+数字）：");
  const second = await readSecret("再次输入确认：");
  if (first !== second) fail("两次输入的密码不一致");
  return first;
}

async function main() {
  const { command, email } = parseArgs(process.argv.slice(2));
  const connectionString = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) fail("缺少 MIGRATION_DATABASE_URL / DATABASE_URL");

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
    if (who.rows[0]?.current_user === "synapseai_app") {
      fail("拒绝使用应用账户执行管理员命令；请使用 synapseai_migrator 连接串");
    }

    const existing = await client.query<{ id: string; role: string; status: string }>(
      "select id, role, status from users where email = $1",
      [email],
    );

    if (command === "init") {
      if (existing.rowCount && existing.rowCount > 0) {
        fail("该邮箱已存在，init 不会覆盖已有账户；如需改密请使用 reset");
      }
      const id = randomUUID();
      await client.query(
        `insert into users (id, email, name, password_hash, role, status, email_verified, created_at, updated_at)
         values ($1, $2, null, $3, 'ADMIN', 'ACTIVE', now(), now(), now())`,
        [id, email, passwordHash],
      );
      const auditId = randomUUID();
      await client.query(
        `insert into audit_logs (id, actor_id, actor_email, action, resource_type, resource_id, metadata)
         values ($4, null, $1, 'admin.init', 'user', $2, $3::jsonb)`,
        [email, id, JSON.stringify({ source: "admin-cli" }), auditId],
      );
      console.log(`已初始化管理员：${email}（id=${id}）`);
      return;
    }

    const target = existing.rows[0];
    if (!target) fail("目标账户不存在");
    if (target.role !== "ADMIN") fail("目标账户不是管理员，拒绝重置");
    await client.query("update users set password_hash = $2, updated_at = now() where id = $1", [
      target.id,
      passwordHash,
    ]);
    const revoked = await client.query(
      "update sessions set revoked_at = now() where user_id = $1 and revoked_at is null",
      [target.id],
    );
    const auditId = randomUUID();
    await client.query(
      `insert into audit_logs (id, actor_id, actor_email, action, resource_type, resource_id, metadata)
       values ($4, null, $1, 'admin.password_reset', 'user', $2, $3::jsonb)`,
      [email, target.id, JSON.stringify({ source: "admin-cli", revokedSessions: revoked.rowCount ?? 0 }), auditId],
    );
    console.log(`已重置管理员密码：${email}（撤销会话 ${revoked.rowCount ?? 0} 个）`);
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((error: unknown) => {
  console.error(`错误：${error instanceof Error ? error.message : "执行失败"}`);
  process.exit(1);
});
