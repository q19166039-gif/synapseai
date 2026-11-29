import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  JUDGE_EXERCISE_MAX,
  JUDGE_SOURCE_MAX,
  consumeJudgeBudget,
  resetJudgeBudgetForTests,
} from "@/server/exercises/rate-limit";

const headers = (name: string) => {
  if (name === "x-synapseai-proxy-secret") return "test-proxy-secret";
  if (name === "cf-connecting-ip") return "203.0.113.9";
  return null;
};

beforeEach(() => {
  resetJudgeBudgetForTests();
});

afterEach(() => {
  delete process.env.TRUST_PROXY_HEADERS;
  delete process.env.SYNAPSE_PROXY_SECRET;
  delete process.env.APP_ORIGIN;
});

describe("匿名判题限流", () => {
  it("单题预算 20 次/分钟，超过返回 retry-after", () => {
    const exerciseId = "00000000-0000-4000-8000-000000000001";
    for (let index = 0; index < JUDGE_EXERCISE_MAX; index += 1) {
      expect(consumeJudgeBudget(exerciseId, () => null).ok).toBe(true);
    }
    const blocked = consumeJudgeBudget(exerciseId, () => null);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(60);
  });

  it("可信来源预算 40 次/分钟，独立于单题预算", () => {
    process.env.TRUST_PROXY_HEADERS = "1";
    process.env.SYNAPSE_PROXY_SECRET = "test-proxy-secret";
    for (let index = 0; index < JUDGE_SOURCE_MAX; index += 1) {
      expect(consumeJudgeBudget(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, headers).ok).toBe(true);
    }
    const blocked = consumeJudgeBudget("00000000-0000-4000-8000-000000000099", headers);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(60);
  });

  it("无受信代理头时不按伪造 IP 限流", () => {
    const spoofed = () => {
      return "x-synapseai-proxy-secret";
    };
    for (let index = 0; index < JUDGE_SOURCE_MAX + 5; index += 1) {
      expect(consumeJudgeBudget(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, spoofed).ok).toBe(true);
    }
  });
});
