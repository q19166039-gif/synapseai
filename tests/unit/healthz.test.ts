import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/healthz/route";

describe("GET /api/healthz", () => {
  it("返回 200 与 ok 状态", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as { status: string; service: string; uptimeSec: number };
    expect(body.status).toBe("ok");
    expect(body.service).toBe("synapseai");
    expect(typeof body.uptimeSec).toBe("number");
  });
});
