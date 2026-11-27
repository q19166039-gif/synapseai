/**
 * 认证审计采样（P1-04R A07）
 *
 * 恶意请求不能让 audit_logs 无界增长：
 * - 同一 action + key 在窗口内最多一条（账户锁定/禁用等重复拒绝合并）
 * - 全进程每分钟最多 25 条认证失败类审计（随机邮箱也只能制造有限记录）
 * 审计表仍只追加；采样只决定是否写，不删除已有记录。
 */
export const AUTH_AUDIT_WINDOW_MS = 60 * 1000;
export const AUTH_AUDIT_MAX_PER_WINDOW = 25;
export const AUTH_AUDIT_KEY_WINDOW_MS = 15 * 60 * 1000;
const MAX_KEY_ENTRIES = 2048;

let windowStart = 0;
let windowCount = 0;
const lastByKey = new Map<string, number>();

export function shouldAuditAuthEvent(action: string, key: string, now = Date.now()): boolean {
  const mapKey = `${action}:${key}`;
  const last = lastByKey.get(mapKey);
  if (last !== undefined && now - last < AUTH_AUDIT_KEY_WINDOW_MS) return false;

  if (now - windowStart >= AUTH_AUDIT_WINDOW_MS) {
    windowStart = now;
    windowCount = 0;
  }
  if (windowCount >= AUTH_AUDIT_MAX_PER_WINDOW) return false;

  windowCount += 1;
  lastByKey.set(mapKey, now);
  if (lastByKey.size > MAX_KEY_ENTRIES) {
    // Map 按插入顺序淘汰最早的条目，保持内存有界。
    let toDelete = lastByKey.size - MAX_KEY_ENTRIES;
    for (const keyToDelete of lastByKey.keys()) {
      if (toDelete <= 0) break;
      lastByKey.delete(keyToDelete);
      toDelete -= 1;
    }
  }
  return true;
}

export function resetAuthAuditSamplerForTests(): void {
  if (process.env.NODE_ENV !== "test") return;
  windowStart = 0;
  windowCount = 0;
  lastByKey.clear();
}
