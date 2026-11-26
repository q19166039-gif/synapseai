import { beforeEach, describe, expect, it, vi } from "vitest";

const checkDatabaseMock = vi.fn();

vi.mock("@/server/db/health", () => ({
  checkDatabase: (...args: unknown[]) => checkDatabaseMock(...args),
}));

const { GET } = await import("@/app/api/readyz/route");

describe("GET /api/readyz", () => {
  beforeEach(() => {
    checkDatabaseMock.mockReset();
  });

  it("数据库查询成功返回 200 且不缓存", async () => {
    checkDatabaseMock.mockResolvedValue({ ok: true, latencyMs: 7 });

    const res = await GET();
    const body = (await res.json()) as { status: string; database: { ok: boolean } };

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(body.status).toBe("ready");
    expect(body.database.ok).toBe(true);
  });

  it("连接/认证/查询失败时返回 503", async () => {
    checkDatabaseMock.mockResolvedValue({ ok: false, latencyMs: 3100 });

    const res = await GET();
    const body = (await res.json()) as { status: string; database: { ok: boolean } };

    expect(res.status).toBe(503);
    expect(body.status).toBe("degraded");
    expect(body.database.ok).toBe(false);
  });

  it("响应体不泄露连接串、SQL 或异常堆栈", async () => {
    checkDatabaseMock.mockResolvedValue({ ok: false, latencyMs: 12 });

    const res = await GET();
    const text = JSON.stringify(await res.json());

    expect(text).not.toContain("postgresql://");
    expect(text).not.toContain("SELECT");
    expect(text).not.toContain("stack");
  });
});
