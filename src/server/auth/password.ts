import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

/**
 * 密码哈希（P1-04R A05）
 *
 * 方案：Node 内置 scrypt（RFC 7914），不引入原生模块，ARM64 与 amd64 行为一致。
 * 参数：N=32768 (2^15), r=8, p=3, dkLen=32, salt=16 bytes。
 * 说明：p=3 是本项目在 2 vCPU / 1 GiB 应用容器内的确定参数，不把它描述为
 *      "OWASP 推荐下限"；OWASP 只要求同等或更高工作因子，具体按部署环境实测。
 * 存储格式：scrypt$N$r$p$<salt base64url>$<hash base64url>。
 */
export const PASSWORD_HASH_POLICY = {
  N: 32_768,
  r: 8,
  p: 3,
  keyLen: 32,
  saltLen: 16,
} as const;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

const MAX_MEM = 64 * 1024 * 1024;
const SCRYPT_PREFIX = "scrypt";
const SALT_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const HASH_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/** 不存在账户时也执行一次同成本哈希，避免通过响应时间枚举账户 */
export const DUMMY_PASSWORD_HASH =
  `scrypt$${PASSWORD_HASH_POLICY.N}$${PASSWORD_HASH_POLICY.r}$${PASSWORD_HASH_POLICY.p}` +
  `$${Buffer.alloc(PASSWORD_HASH_POLICY.saltLen).toString("base64url")}` +
  `$${Buffer.alloc(PASSWORD_HASH_POLICY.keyLen).toString("base64url")}`;

export function validatePasswordPolicy(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `密码至少 ${PASSWORD_MIN_LENGTH} 位`;
  if (password.length > PASSWORD_MAX_LENGTH) return `密码最长 ${PASSWORD_MAX_LENGTH} 位`;
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return "密码需同时包含字母与数字";
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(PASSWORD_HASH_POLICY.saltLen);
  const hash = await scrypt(password, salt, PASSWORD_HASH_POLICY.keyLen, {
    N: PASSWORD_HASH_POLICY.N,
    r: PASSWORD_HASH_POLICY.r,
    p: PASSWORD_HASH_POLICY.p,
    maxmem: MAX_MEM,
  });
  return (
    `${SCRYPT_PREFIX}$${PASSWORD_HASH_POLICY.N}$${PASSWORD_HASH_POLICY.r}$${PASSWORD_HASH_POLICY.p}` +
    `$${salt.toString("base64url")}$${hash.toString("base64url")}`
  );
}

/** 严格解码：只接受规范 base64url、固定字节数，拒绝畸形/超长/非规范编码。 */
function decodeExact(value: string, bytes: number, pattern: RegExp): Buffer | null {
  if (!pattern.test(value)) return null;
  const buffer = Buffer.from(value, "base64url");
  if (buffer.length !== bytes) return null;
  if (buffer.toString("base64url") !== value) return null;
  return buffer;
}

async function verifyScrypt(password: string, parts: string[]): Promise<boolean> {
  if (parts.length !== 6 || parts[0] !== SCRYPT_PREFIX) return false;
  const [, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts;
  if (
    nRaw !== String(PASSWORD_HASH_POLICY.N) ||
    rRaw !== String(PASSWORD_HASH_POLICY.r) ||
    pRaw !== String(PASSWORD_HASH_POLICY.p)
  ) {
    return false;
  }
  const salt = decodeExact(saltRaw ?? "", PASSWORD_HASH_POLICY.saltLen, SALT_PATTERN);
  const expected = decodeExact(hashRaw ?? "", PASSWORD_HASH_POLICY.keyLen, HASH_PATTERN);
  if (!salt || !expected) return false;

  const actual = await scrypt(password, salt, expected.length, {
    N: PASSWORD_HASH_POLICY.N,
    r: PASSWORD_HASH_POLICY.r,
    p: PASSWORD_HASH_POLICY.p,
    maxmem: MAX_MEM,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) {
    await verifyScrypt(password, DUMMY_PASSWORD_HASH.split("$"));
    return false;
  }
  return verifyScrypt(password, stored.split("$"));
}
