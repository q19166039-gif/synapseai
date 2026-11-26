import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * 集成测试配置（P1-03）
 * 与单元测试分离：只跑 tests/integration，需要真实 PostgreSQL（CI 中由 service 容器提供）
 */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
