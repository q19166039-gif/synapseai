import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { getPrisma } from "@/server/db/client";
import { hashEmailForKey } from "./tokens";

/** 5 次失败 / 15 分钟窗口；触发后锁定 15 分钟（保留账户级限流） */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_BLOCK_MS = 15 * 60 * 1000;

/** 单实例全局预算（按 2 vCPU / 1 GiB 大阪应用容器定容量，不做分布式限流） */
export const LOGIN_GLOBAL_WINDOW_MS = 60 * 1000;
export const LOGIN_GLOBAL_MAX = 40;
/** 可信来源预算（仅确认 Cloudflare→Caddy→应用代理边界后启用） */
export const LOGIN_SOURCE_WINDOW_MS = 60 * 1000;
export const LOGIN_SOURCE_MAX = 10;
/** scrypt 并发上限：p=3 时每次哈希约占用一个 vCPU，2 vCPU 容器最多同时 2 个 */
export const MAX_HASH_CONCURRENCY = 2;

interface Bucket {
  start: number;
  count: number;
}

const globalBucket: Bucket = { start: 0, count: 0 };
const sourceBuckets = new Map<string, Bucket>();
let activeHashes = 0;

function consumeBucket(bucket: Bucket, limit: number, windowMs: number, now: number): boolean {
  if (now - bucket.start >= windowMs) {
    bucket.start = now;
    bucket.count = 0;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

function pruneSourceBuckets(now: number): void {
  if (sourceBuckets.size < 1024) return;
  for (const [key, bucket] of sourceBuckets) {
    if (now - bucket.start >= LOGIN_SOURCE_WINDOW_MS) sourceBuckets.delete(key);
  }
  // 极端情况下仍然过大时丢弃最旧的桶，保持内存有界。
  while (sourceBuckets.size > 2048) {
    const oldest = sourceBuckets.keys().next().value;
    if (oldest === undefined) break;
    sourceBuckets.delete(oldest);
  }
}

export function consumeGlobalLoginBudget(now = Date.now()): boolean {
  return consumeBucket(globalBucket, LOGIN_GLOBAL_MAX, LOGIN_GLOBAL_WINDOW_MS, now);
}

export function consumeSourceLoginBudget(source: string, now = Date.now()): boolean {
  pruneSourceBuckets(now);
  let bucket = sourceBuckets.get(source);
  if (!bucket) {
    bucket = { start: now, count: 0 };
    sourceBuckets.set(source, bucket);
  }
  return consumeBucket(bucket, LOGIN_SOURCE_MAX, LOGIN_SOURCE_WINDOW_MS, now);
}

/**
 * 只信任 Caddy 注入的共享密钥 + Cloudflare 的 CF-Connecting-IP。
 * - 未配置 SYNAPSE_PROXY_SECRET / TRUST_PROXY_HEADERS=1 时直接返回 null（不按 IP 限流）
 * - 客户端自带的 X-Forwarded-For / CF-Connecting-IP 不会被直接信任
 */
export function resolveTrustedClientKey(
  getHeader: (name: string) => string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (env.TRUST_PROXY_HEADERS !== "1") return null;
  const expectedSecret = env.SYNAPSE_PROXY_SECRET;
  if (!expectedSecret) return null;

  const suppliedSecret = getHeader("x-synapseai-proxy-secret")?.trim() ?? "";
  if (!suppliedSecret) return null;
  const expectedDigest = createHash("sha256").update(expectedSecret, "utf8").digest();
  const suppliedDigest = createHash("sha256").update(suppliedSecret, "utf8").digest();
  if (!timingSafeEqual(expectedDigest, suppliedDigest)) return null;

  const clientIp = getHeader("cf-connecting-ip")?.trim() ?? "";
  if (!clientIp || isIP(clientIp) === 0) return null;
  return `ip:${clientIp}`;
}

/** 有界哈希并发：拿不到槽位立即拒绝，不建立等待队列。 */
export function tryAcquireHashSlot(): (() => void) | null {
  if (activeHashes >= MAX_HASH_CONCURRENCY) return null;
  activeHashes += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeHashes = Math.max(0, activeHashes - 1);
  };
}

export function activeHashCount(): number {
  return activeHashes;
}

export async function blockedSeconds(email: string, now = new Date()): Promise<number> {
  const row = await getPrisma().loginAttempt.findUnique({
    where: { keyHash: hashEmailForKey(email) },
    select: { blockedUntil: true },
  });
  if (!row?.blockedUntil) return 0;
  return Math.max(0, Math.ceil((row.blockedUntil.getTime() - now.getTime()) / 1000));
}

export interface FailureResult {
  count: number;
  blocked: boolean;
}

/**
 * 原子记录失败：单条 INSERT ... ON CONFLICT DO UPDATE 在 PostgreSQL 行锁内完成
 * 计数、窗口重置与锁定，避免先读后写丢失更新或并发唯一约束异常。
 */
export async function recordLoginFailure(email: string, now = new Date()): Promise<FailureResult> {
  const keyHash = hashEmailForKey(email);
  const rows = await getPrisma().$queryRaw<Array<{ failure_count: number; blocked_until: Date | null }>>`
    INSERT INTO login_attempts (id, key_hash, failure_count, window_start, blocked_until, updated_at)
    VALUES (gen_random_uuid(), ${keyHash}, 1, ${now}::timestamptz, NULL, now())
    ON CONFLICT (key_hash) DO UPDATE SET
      failure_count = CASE
        WHEN login_attempts.window_start <= ${now}::timestamptz - (${LOGIN_WINDOW_MS} * interval '1 millisecond')
        THEN 1
        ELSE login_attempts.failure_count + 1
      END,
      window_start = CASE
        WHEN login_attempts.window_start <= ${now}::timestamptz - (${LOGIN_WINDOW_MS} * interval '1 millisecond')
        THEN ${now}::timestamptz
        ELSE login_attempts.window_start
      END,
      blocked_until = CASE
        WHEN (
          CASE
            WHEN login_attempts.window_start <= ${now}::timestamptz - (${LOGIN_WINDOW_MS} * interval '1 millisecond')
            THEN 1
            ELSE login_attempts.failure_count + 1
          END
        ) >= ${LOGIN_MAX_FAILURES}
        THEN ${now}::timestamptz + (${LOGIN_BLOCK_MS} * interval '1 millisecond')
        WHEN login_attempts.blocked_until IS NOT NULL AND login_attempts.blocked_until <= ${now}::timestamptz
        THEN NULL
        ELSE login_attempts.blocked_until
      END,
      updated_at = now()
    RETURNING failure_count, blocked_until
  `;
  const row = rows[0];
  if (!row) throw new Error("login attempt upsert returned no row");
  return {
    count: row.failure_count,
    blocked: row.blocked_until !== null && row.blocked_until.getTime() > now.getTime(),
  };
}

export async function clearLoginFailures(email: string): Promise<void> {
  await getPrisma().loginAttempt.deleteMany({ where: { keyHash: hashEmailForKey(email) } });
}
