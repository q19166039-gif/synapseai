import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  headers: {} as Record<string, string | undefined>,
}));

vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => state.headers[name.toLowerCase()] ?? null,
  }),
  cookies: async () => ({
    get: () => undefined,
    set: () => undefined,
  }),
}));

import { assertSameOrigin } from "@/server/auth/csrf";

describe("CSRF Origin 缺失策略（A09）", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("APP_ORIGIN", "http://127.0.0.1:3000");
    state.headers = {};
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("缺少 Origin 时即使 Sec-Fetch-Site 为 none 也拒绝", async () => {
    state.headers["sec-fetch-site"] = "none";
    await expect(assertSameOrigin()).rejects.toMatchObject({ code: "BAD_ORIGIN", status: 403 });
  });

  it("完整同源 Origin 通过", async () => {
    state.headers.origin = "http://127.0.0.1:3000";
    state.headers["sec-fetch-site"] = "same-origin";
    await expect(assertSameOrigin()).resolves.toBeUndefined();
  });

  it("跨站 Origin、畸形 Origin、转发头不一致均拒绝", async () => {
    state.headers.origin = "https://evil.example";
    await expect(assertSameOrigin()).rejects.toMatchObject({ code: "BAD_ORIGIN" });

    state.headers.origin = "null";
    await expect(assertSameOrigin()).rejects.toMatchObject({ code: "BAD_ORIGIN" });

    state.headers.origin = "http://127.0.0.1:3000";
    state.headers["x-forwarded-host"] = "evil.example";
    await expect(assertSameOrigin()).rejects.toMatchObject({ code: "BAD_ORIGIN" });
  });
});
