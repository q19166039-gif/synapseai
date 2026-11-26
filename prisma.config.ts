// Prisma ORM v7 配置（Rust-free Client + driver adapter + CLI 配置）
// v7 起连接串不再写在 schema.prisma 的 datasource 中，统一在此声明。
//
// 注意：`prisma generate` 需要在没有真实数据库凭据的构建环境中运行（Docker 构建、
// CI 静态检查），因此这里对缺失 DATABASE_URL 的情况给出明确的占位串，并标注清楚。
// 任何真正连接数据库的命令（migrate deploy / migrate status / seed）都会在连接阶段
// 因占位串失败，不会静默操作错误目标库。
import "dotenv/config";
import { defineConfig, env } from "prisma/config";

const BUILD_PLACEHOLDER_URL =
  "postgresql://synapseai:generate-only@127.0.0.1:5432/synapseai";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // 迁移使用具备 DDL 权限的迁移账户；应用运行时使用独立的读写账户
    url: process.env.DATABASE_URL ?? BUILD_PLACEHOLDER_URL,
    ...(process.env.SHADOW_DATABASE_URL
      ? { shadowDatabaseUrl: env("SHADOW_DATABASE_URL") }
      : {}),
  },
});
