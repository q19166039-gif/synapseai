/**
 * 搜索成本保护（单实例、有界内存）。
 *
 * 搜索走 PostgreSQL 子串扫描，单次成本随文章量增长。这里对公开搜索做
 * “可信来源 30 次/分钟 + 全局 120 次/分钟”的双层预算；没有可信代理头时
 * 只消耗全局预算，不接受客户端伪造的 X-Forwarded-For。
 */
export const SEARCH_WINDOW_MS = 60_000;
export const SEARCH_SOURCE_MAX = 30;
export const SEARCH_GLOBAL_MAX = 120;

interface Bucket {
  start: number;
  count: number;
}

const globalBucket: Bucket = { start: 0, count: 0 };
const sourceBuckets = new Map<string, Bucket>();

function consume(bucket: Bucket, limit: number, now: number): boolean {
  if (now - bucket.start >= SEARCH_WINDOW_MS) {
    bucket.start = now;
    bucket.count = 0;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

function prune(now: number): void {
  if (sourceBuckets.size < 512) return;
  for (const [key, bucket] of sourceBuckets) {
    if (now - bucket.start >= SEARCH_WINDOW_MS) sourceBuckets.delete(key);
  }
  while (sourceBuckets.size > 1024) {
    const oldest = sourceBuckets.keys().next().value;
    if (oldest === undefined) break;
    sourceBuckets.delete(oldest);
  }
}

export function consumeSearchBudget(source: string | null, now = Date.now()): boolean {
  if (!consume(globalBucket, SEARCH_GLOBAL_MAX, now)) return false;
  if (!source) return true;
  prune(now);
  let bucket = sourceBuckets.get(source);
  if (!bucket) {
    bucket = { start: now, count: 0 };
    sourceBuckets.set(source, bucket);
  }
  return consume(bucket, SEARCH_SOURCE_MAX, now);
}

export function resetSearchBudget(): void {
  globalBucket.start = 0;
  globalBucket.count = 0;
  sourceBuckets.clear();
}
