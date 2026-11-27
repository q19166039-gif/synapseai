import { hashPassword } from "./password";
import { tryAcquireHashSlot } from "./rate-limit";

/**
 * Web 端受控密码哈希：与登录验证共用同一组 scrypt 并发槽位。
 * 返回 null 表示当前无可用槽位，调用方必须立即返回繁忙，不得排队。
 */
export async function hashPasswordBounded(password: string): Promise<string | null> {
  const release = tryAcquireHashSlot();
  if (!release) return null;
  try {
    return await hashPassword(password);
  } finally {
    release();
  }
}
