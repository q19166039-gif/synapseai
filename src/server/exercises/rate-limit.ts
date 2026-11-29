import { createHash } from "node:crypto";
import { resolveTrustedClientKey } from "@/server/auth/rate-limit";

export const JUDGE_GLOBAL_WINDOW_MS = 60 * 1000;
export const JUDGE_GLOBAL_MAX = 600;
export const JUDGE_SOURCE_WINDOW_MS = 60 * 1000;
export const JUDGE_SOURCE_MAX = 40;
export const JUDGE_EXERCISE_WINDOW_MS = 60 * 1000;
export const JUDGE_EXERCISE_MAX = 20;

interface Bucket {
  start: number;
  count: number;
}

const globalBucket: Bucket = { start: 0, count: 0 };
const sourceBuckets = new Map<string, Bucket>();
const exerciseBuckets = new Map<string, Bucket>();

function consume(bucket: Bucket, limit: number, windowMs: number, now: number): boolean {
  if (now - bucket.start >= windowMs) {
    bucket.start = now;
    bucket.count = 0;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

function prune(map: Map<string, Bucket>, now: number, windowMs: number): void {
  if (map.size < 1024) return;
  for (const [key, bucket] of map) {
    if (now - bucket.start >= windowMs) map.delete(key);
  }
  while (map.size > 2048) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export interface JudgeBudget {
  ok: boolean;
  retryAfterSeconds: number;
}

/**
 * 匿名判题的三层内存预算：
 * - 进程级总预算防止单实例被打满；
 * - 可信来源预算限制单个 IP（仅 Caddy 共享密钥 + CF-Connecting-IP 成立时启用）；
 * - 单题预算限制反复枚举同一道题的频率。
 *
 * 无状态单实例部署不做分布式限流；重启后预算重置，这是已记录的边界。
 */
export function consumeJudgeBudget(exerciseId: string, getHeader: (name: string) => string | null, now = Date.now()): JudgeBudget {
  if (!consume(globalBucket, JUDGE_GLOBAL_MAX, JUDGE_GLOBAL_WINDOW_MS, now)) {
    return { ok: false, retryAfterSeconds: Math.ceil(JUDGE_GLOBAL_WINDOW_MS / 1000) };
  }

  const source = resolveTrustedClientKey(getHeader);
  if (source) {
    let sourceBucket = sourceBuckets.get(source);
    if (!sourceBucket) {
      sourceBucket = { start: now, count: 0 };
      sourceBuckets.set(source, sourceBucket);
    }
    prune(sourceBuckets, now, JUDGE_SOURCE_WINDOW_MS);
    if (!consume(sourceBucket, JUDGE_SOURCE_MAX, JUDGE_SOURCE_WINDOW_MS, now)) {
      return { ok: false, retryAfterSeconds: Math.ceil(JUDGE_SOURCE_WINDOW_MS / 1000) };
    }
  }

  // 用哈希作为键，避免把 URL 中的 UUID 长期明文保留在内存键里。
  const key = createHash("sha256").update(exerciseId, "utf8").digest("hex").slice(0, 24);
  let exerciseBucket = exerciseBuckets.get(key);
  if (!exerciseBucket) {
    exerciseBucket = { start: now, count: 0 };
    exerciseBuckets.set(key, exerciseBucket);
  }
  prune(exerciseBuckets, now, JUDGE_EXERCISE_WINDOW_MS);
  if (!consume(exerciseBucket, JUDGE_EXERCISE_MAX, JUDGE_EXERCISE_WINDOW_MS, now)) {
    return { ok: false, retryAfterSeconds: Math.ceil(JUDGE_EXERCISE_WINDOW_MS / 1000) };
  }

  return { ok: true, retryAfterSeconds: 0 };
}

export function resetJudgeBudgetForTests(): void {
  globalBucket.start = 0;
  globalBucket.count = 0;
  sourceBuckets.clear();
  exerciseBuckets.clear();
}
