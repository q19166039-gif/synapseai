-- P1-04 认证最小增量迁移
-- 1) sessions.last_used_at：数据库会话的空闲超时（24h）依据
-- 2) login_attempts：登录失败限流（只保存账户标识的 sha256 摘要，不保存邮箱明文）
ALTER TABLE "sessions" ADD COLUMN "last_used_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE "login_attempts" (
    "id" UUID NOT NULL,
    "key_hash" VARCHAR(64) NOT NULL,
    "failure_count" INTEGER NOT NULL DEFAULT 0,
    "window_start" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blocked_until" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "login_attempts_key_hash_key" ON "login_attempts"("key_hash");
CREATE INDEX "login_attempts_blocked_until_idx" ON "login_attempts"("blocked_until");
