import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth/session-store", () => ({
  resolveSessionRecord: vi.fn().mockRejectedValue(new Error("connection refused")),
}));

const { resolveSessionSafely } = await import("@/server/auth/session");

describe("认证 fail-closed", () => {
  it("数据库异常时解析会话返回 null，不默认放行", async () => {
    await expect(resolveSessionSafely("any-token")).resolves.toBeNull();
  });
});
