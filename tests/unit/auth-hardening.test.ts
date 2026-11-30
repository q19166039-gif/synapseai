import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authCookieOptions, csrfCookieName, sessionCookieName } from "@/lib/auth-cookies";
import { expectedOrigin } from "@/server/auth/csrf";
import {
  DUMMY_PASSWORD_HASH,
  PASSWORD_HASH_POLICY,
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from "@/server/auth/password";
import { hashPasswordBounded } from "@/server/auth/hash-budget";
import { safeAdminNext, safeLoginNext } from "@/server/auth/redirect";
import {
  MAX_HASH_CONCURRENCY,
  LOGIN_GLOBAL_MAX,
  LOGIN_SOURCE_MAX,
  activeHashCount,
  consumeGlobalLoginBudget,
  consumeSourceLoginBudget,
  resolveTrustedClientKey,
  tryAcquireHashSlot,
} from "@/server/auth/rate-limit";
import { isValidCsrfToken } from "@/server/auth/csrf";
import {
  AUTH_AUDIT_MAX_PER_WINDOW,
  resetAuthAuditSamplerForTests,
  shouldAuditAuthEvent,
} from "@/server/auth/audit-sampler";

afterEach(() => {
  vi.unstubAllEnvs();
  resetAuthAuditSamplerForTests();
});

describe("密码哈希策略（A05）", () => {
  it("固定为 scrypt N=32768 r=8 p=3，DUMMY 同参数", () => {
    expect(PASSWORD_HASH_POLICY).toMatchObject({ N: 32768, r: 8, p: 3 });
    expect(DUMMY_PASSWORD_HASH.startsWith("scrypt$32768$8$3$")).toBe(true);
  });

  it("新哈希可验证；p=1 旧参数与畸形编码一律拒绝", async () => {
    const hash = await hashPassword("Hardening-Pass-2026");
    expect(hash.startsWith("scrypt$32768$8$3$")).toBe(true);
    await expect(verifyPassword("Hardening-Pass-2026", hash)).resolves.toBe(true);
    await expect(verifyPassword("Wrong-Pass-2026", hash)).resolves.toBe(false);

    const legacy = hash.replace("$32768$8$3$", "$32768$8$1$");
    await expect(verifyPassword("Hardening-Pass-2026", legacy)).resolves.toBe(false);
    await expect(verifyPassword("x", "scrypt$32768$8$3$AAAA$BBBB")).resolves.toBe(false);
    await expect(verifyPassword("x", "scrypt$32768$8$3$" + "A".repeat(22) + "$" + "A".repeat(44))).resolves.toBe(false);
  });

  it("密码策略校验", () => {
    expect(validatePasswordPolicy("short1")).not.toBeNull();
    expect(validatePasswordPolicy("allletterslong")).not.toBeNull();
    expect(validatePasswordPolicy("Good-Pass-2026")).toBeNull();
  });

  it("改密新哈希与登录共用 2 个槽位；槽位耗尽立即失败，不排队", async () => {
    const releases = [tryAcquireHashSlot(), tryAcquireHashSlot()];
    expect(releases.every(Boolean)).toBe(true);
    try {
      expect(activeHashCount()).toBe(MAX_HASH_CONCURRENCY);
      await expect(hashPasswordBounded("Budgeted-Pass-2026")).resolves.toBeNull();
    } finally {
      for (const release of releases) release?.();
    }
    expect(activeHashCount()).toBe(0);
    const hash = await hashPasswordBounded("Budgeted-Pass-2026");
    expect(hash?.startsWith("scrypt$32768$8$3$")).toBe(true);
  });
});

describe("Cookie 与 CSRF 格式（A06/A09）", () => {
  it("生产强制 Secure，即使 COOKIE_SECURE=0；使用 __Host- 名称", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("COOKIE_SECURE", "0");
    vi.stubEnv("SYNAPSE_TEST_MODE", "");
    expect(authCookieOptions().secure).toBe(true);
    expect(authCookieOptions()).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    expect(sessionCookieName()).toBe("__Host-synapseai_session");
    expect(csrfCookieName()).toBe("__Host-synapseai_csrf");
    expect(authCookieOptions()).not.toHaveProperty("domain");
  });

  it("测试模式必须显式 SYNAPSE_TEST_MODE=1 才允许 HTTP Cookie", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("COOKIE_SECURE", "0");
    vi.stubEnv("SYNAPSE_TEST_MODE", "1");
    expect(authCookieOptions().secure).toBe(false);
    expect(sessionCookieName()).toBe("synapseai_test_session");
  });

  it("CSRF 只接受 64 位小写十六进制", () => {
    expect(isValidCsrfToken("a".repeat(64))).toBe(true);
    expect(isValidCsrfToken("A".repeat(64))).toBe(false);
    expect(isValidCsrfToken("a".repeat(63))).toBe(false);
    expect(isValidCsrfToken("a".repeat(64) + "\u2028")).toBe(false);
  });

  it("Origin 必须是完整协议+主机；生产不配置 APP_ORIGIN 时 fail-closed", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SYNAPSE_TEST_MODE", "");
    vi.stubEnv("APP_ORIGIN", "");
    expect(() => expectedOrigin(() => null)).toThrow();
    vi.stubEnv("APP_ORIGIN", "https://blog.example.com");
    expect(expectedOrigin(() => null)).toBe("https://blog.example.com");
    vi.stubEnv("APP_ORIGIN", "https://blog.example.com/path");
    expect(() => expectedOrigin(() => null)).toThrow();
  });
});

describe("登录后跳转（A10）", () => {
  it.each([
    ["/admin", "/admin"],
    ["/admin/account?changed=1", "/admin/account?changed=1"],
    ["/admin/../login", "/admin"],
    ["/administrator", "/admin"],
    ["//evil.example", "/admin"],
    ["/%2fadmin", "/admin"],
    ["/admin%2f..%2flogin", "/admin"],
    ["/\\evil", "/admin"],
    ["https://evil.example", "/admin"],
    ["/admin#fragment", "/admin"],
  ])("%s -> %s", (input, output) => {
    expect(safeAdminNext(input)).toBe(output);
  });

  it.each([
    ["/learn/me", "/learn/me"],
    ["/learn/me/wrong-answers?course=x", "/learn/me/wrong-answers?course=x"],
    ["/learn/sample-course/sample-lesson", "/learn/sample-course/sample-lesson"],
    ["/learn", "/learn"],
    ["/learn/../admin", "/admin"],
    ["/learning", "/admin"],
    ["/learn/%2e%2e/admin", "/admin"],
    ["//evil.example/learn/me", "/admin"],
    ["https://evil.example/learn/me", "/admin"],
    ["/admin/account", "/admin/account"],
    ["/posts", "/admin"],
  ])("learner next %s -> %s", (input, output) => {
    expect(safeLoginNext(input)).toBe(output);
  });
});

describe("限流与资源保护（A01/A02）", () => {
  it("全局预算 40/分钟，超过立即拒绝；窗口后可恢复", () => {
    const now = 1_000_000_000_000;
    for (let i = 0; i < LOGIN_GLOBAL_MAX; i += 1) {
      expect(consumeGlobalLoginBudget(now)).toBe(true);
    }
    expect(consumeGlobalLoginBudget(now)).toBe(false);
    expect(consumeGlobalLoginBudget(now + 61_000)).toBe(true);
  });

  it("可信来源预算 10/分钟，不同来源隔离", () => {
    const now = 2_000_000_000_000;
    for (let i = 0; i < LOGIN_SOURCE_MAX; i += 1) expect(consumeSourceLoginBudget("ip:1.2.3.4", now)).toBe(true);
    expect(consumeSourceLoginBudget("ip:1.2.3.4", now)).toBe(false);
    expect(consumeSourceLoginBudget("ip:5.6.7.8", now)).toBe(true);
  });

  it("只信任带共享密钥的 Caddy 头；伪造 CF-Connecting-IP 无效", () => {
    // 测试值运行时随机生成，避免被 secret scanning 误判为真实凭据。
    const proxySecret = randomBytes(24).toString("hex");
    const env = {
      TRUST_PROXY_HEADERS: "1",
      SYNAPSE_PROXY_SECRET: proxySecret,
      NODE_ENV: "test",
    } as NodeJS.ProcessEnv;
    const headers: Record<string, string> = {
      "x-synapseai-proxy-secret": proxySecret,
      "cf-connecting-ip": "203.0.113.9",
    };
    expect(resolveTrustedClientKey((n) => headers[n], env)).toBe("ip:203.0.113.9");
    expect(resolveTrustedClientKey((n) => headers[n], { ...env, TRUST_PROXY_HEADERS: "0" })).toBeNull();
    expect(resolveTrustedClientKey((n) => headers[n], { ...env, SYNAPSE_PROXY_SECRET: "other" })).toBeNull();
    expect(
      resolveTrustedClientKey((n) => (n === "cf-connecting-ip" ? "evil" : null), env),
    ).toBeNull();
  });

  it("哈希并发有界，第三请求立即拒绝而排队", () => {
    const first = tryAcquireHashSlot();
    const second = tryAcquireHashSlot();
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(tryAcquireHashSlot()).toBeNull();
    expect(activeHashCount()).toBe(MAX_HASH_CONCURRENCY);
    first?.();
    const third = tryAcquireHashSlot();
    expect(third).not.toBeNull();
    second?.();
    third?.();
    expect(activeHashCount()).toBe(0);
  });
});

describe("认证审计采样（A07）", () => {
  it("同 key 窗口内只一次，随机 key 也受全局 25/分钟上限", () => {
    resetAuthAuditSamplerForTests();
    const now = 5_000_000_000_000;
    expect(shouldAuditAuthEvent("auth.login_failed", "same-key", now)).toBe(true);
    expect(shouldAuditAuthEvent("auth.login_failed", "same-key", now + 1000)).toBe(false);
    for (let i = 0; i < AUTH_AUDIT_MAX_PER_WINDOW + 10; i += 1) {
      shouldAuditAuthEvent("auth.login_failed", `random-${i}`, now);
    }
    let accepted = 0;
    for (let i = 0; i < 10; i += 1) {
      if (shouldAuditAuthEvent("auth.login_failed", `late-${i}`, now)) accepted += 1;
    }
    expect(accepted).toBe(0);
  });
});
