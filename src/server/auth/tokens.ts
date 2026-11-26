import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** 会话令牌：32 bytes CSPRNG，base64url（43 字符）；数据库只存 sha256 摘要 */
export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** CSRF 令牌：32 bytes CSPRNG，hex；双提交校验（Cookie + 表单隐藏字段） */
export function generateCsrfToken(): string {
  return randomBytes(32).toString("hex");
}

export function safeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

/** 邮箱归一化（限流键、查询共用），不做本地化猜测 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashEmailForKey(email: string): string {
  return createHash("sha256").update(normalizeEmail(email), "utf8").digest("hex");
}
