import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

/**
 * 密码哈希（P1-04）
 *
 * 方案：Node 内置 scrypt（RFC 7914），不引入原生模块，ARM64 与 amd64 行为一致。
 * 参数：N=32768 (2^15), r=8, p=1, dkLen=32, salt=16 bytes
 * 依据：OWASP Password Storage Cheat Sheet 对 scrypt 的推荐下限（N=2^15, r=8, p=1），
 *      单次哈希内存约 32 MiB；登录接口另有 5 次/15 分钟限流，CPU/内存成本可控。
 * 存储格式：scrypt$N$r$p$<salt base64url>$<hash base64url>
 *
 * 为什么不是 Argon2id：node-argon2 需要为 linux/arm64 提供预编译或构建工具链；
 * 本项目发布镜像在 amd64 构建、arm64 原生运行，且 Dockerfile 明确要求不引入平台
 * 相关二进制。scrypt 是 Node 标准库实现，无此风险，参数满足同等量级的安全目标。
 */
const N = 32_768;
const R = 8;
const P = 1;
const KEY_LEN = 32;
const SALT_LEN = 16;
const MAX_MEM = 64 * 1024 * 1024;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/** 不存在账户时也执行一次同成本哈希，避免通过响应时间枚举账户 */
export const DUMMY_PASSWORD_HASH =
  "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$" + Buffer.alloc(KEY_LEN).toString("base64url");

export function validatePasswordPolicy(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `密码至少 ${PASSWORD_MIN_LENGTH} 位`;
  if (password.length > PASSWORD_MAX_LENGTH) return `密码最长 ${PASSWORD_MAX_LENGTH} 位`;
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return "密码需同时包含字母与数字";
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const hash = await scrypt(password, salt, KEY_LEN, { N, r: R, p: P, maxmem: MAX_MEM });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    return false;
  }
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts;
  const n = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  // 只接受本项目生成的参数范围，避免被构造的超大参数拖垮进程
  if (n < 16_384 || n > 65_536 || r < 4 || r > 16 || p < 1 || p > 4) return false;

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltRaw ?? "", "base64url");
    expected = Buffer.from(hashRaw ?? "", "base64url");
  } catch {
    return false;
  }
  if (salt.length < 8 || expected.length < 16 || expected.length > 64) return false;

  const actual = await scrypt(password, salt, expected.length, { N: n, r, p, maxmem: MAX_MEM });
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
