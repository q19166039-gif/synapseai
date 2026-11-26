# 数据库说明（P1-03）

PostgreSQL 17 + Prisma 7（Rust-free Client + `@prisma/adapter-pg`）。

## 七张表

| 表 | 主键 | 关键约束 | 说明 |
|---|---|---|---|
| `users` | `id` uuid | `email` 唯一 + `lower(email)` 唯一索引、`role`/`status` 枚举、时间字段 | 用户；`password_hash` 只存哈希，可为空（示例账号无登录能力） |
| `sessions` | `id` uuid | `session_token` 唯一、`user_id` → users `CASCADE`、`expires > created_at` | 数据库会话；令牌只存不可逆值，`revoked_at` 支持撤销 |
| `posts` | `id` uuid | `slug` 唯一 + 格式 CHECK、`status` ↔ `published_at` CHECK、作者/分类外键 | Markdown 原文存 `content`（TEXT），不存可执行组件 |
| `categories` | `id` uuid | `slug` 唯一 + 格式 CHECK | 分类；被文章引用时删除被 RESTRICT 拒绝 |
| `tags` | `id` uuid | `slug` 唯一 + 格式 CHECK | 标签 |
| `post_tags` | `(post_id, tag_id)` 联合主键 | 文章 `CASCADE`、标签 `RESTRICT`、`tag_id` 索引 | 多对多关联，联合主键天然拒绝重复 |
| `audit_logs` | `id` uuid | `actor_id` → users `SET NULL`、`metadata` JSONB | 操作者、动作、资源标识、脱敏元数据；不记录密码/令牌/完整请求 |

### ER 关系

```
users ──1:N── sessions        (CASCADE)
users ──1:N── posts           (RESTRICT：有文章的用户不能删除)
users ──1:N── audit_logs      (SET NULL：用户删除后保留日志)
categories ──1:N── posts      (RESTRICT：被引用分类不能删除)
posts ──1:N── post_tags       (CASCADE：文章删除时清理关联)
tags  ──1:N── post_tags       (RESTRICT：被引用标签不能删除)
```

### 外键与删除策略

| 场景 | 行为 | 理由 |
|---|---|---|
| 删除用户（有文章） | 拒绝（RESTRICT） | 防止文章失去作者归属 |
| 删除用户（有会话） | 级联删除会话 | 会话随账户失效 |
| 删除用户（有审计日志） | 置空 actor_id，保留 actor_email | 审计不可丢 |
| 删除分类（有文章） | 拒绝（RESTRICT） | 不允许静默丢文章 |
| 删除文章 | 级联清理 post_tags | 关联无独立价值 |
| 删除标签（被引用） | 拒绝（RESTRICT） | 避免文章标签悬空 |

### 状态与时间约束

- `status ∈ {DRAFT, PUBLISHED, ARCHIVED}`
- `CHECK (status <> 'PUBLISHED' OR published_at IS NOT NULL)`：已发布必有发布时间
- `CHECK (published_at IS NULL OR published_at <= now() + 10min)`：拒绝明显未来的发布时间
- `slug` 统一 `^[a-z0-9]+(?:-[a-z0-9]+)*$`，发布后不得修改（由内容写接口策略 + 唯一索引保证）
- 全部时间列 `timestamptz(3)`，应用侧统一 UTC

## 迁移

- 首个迁移：`prisma/migrations/0001_init/migration.sql`（Prisma `migrate diff` 生成 + 人工追加 CHECK 约束）
- 开发环境：`pnpm db:migrate`（`prisma migrate dev`）
- 生产环境：只执行经审查的 `prisma migrate deploy`，由一次性 `migrator` 镜像承担，与应用启动完全分离
- 禁止：正式环境 `migrate reset` / `db push --force` / 删除数据卷
- 部署前必须备份；`rollback.sh` 在 schema 不兼容时拒绝回滚

## 角色与权限

| 账户 | 权限 | 使用位置 |
|---|---|---|
| `synapseai`（超级用户） | 初始化数据库、执行 `roles.sql` | 仅运维一次性操作 |
| `synapseai_migrator` | `CREATE` on schema public、DDL | 仅 `migrator` 镜像执行迁移 |
| `synapseai_app` | 仅 `SELECT/INSERT/UPDATE/DELETE` 业务表 | 应用容器 `DATABASE_URL` |

初始化：`./scripts/db-bootstrap-roles.sh`（幂等）。`public` schema 的 `CREATE` 已从 `PUBLIC` 收回；`roles.sql` 末尾会输出两个角色用于核对。

## 访问层

- `src/server/db/client.ts`：Prisma 单例 + `PrismaPg` adapter，懒初始化
- `src/server/db/posts.ts`：分页查询、事务写入（文章 + 标签关联）
- `src/server/db/errors.ts`：Prisma 错误码 → 稳定语义错误，不透出 SQL
- `src/lib/validation.ts`：zod 输入校验（slug、分页、状态、UUID）
- 页面组件不直接调用 Prisma；所有查询在 `src/server/db/*` 内完成

## 索引

`users(status)`、`sessions(user_id)`、`sessions(expires)`、`posts(slug)` 唯一、`posts(status, published_at DESC)`、`posts(author_id)`、`posts(category_id)`、`categories(sort_order)`、`post_tags(tag_id)`、`audit_logs(actor_id, created_at DESC)`、`audit_logs(resource_type, resource_id)`、`audit_logs(created_at DESC)`。

## 测试

- 集成测试：`tests/integration/db.test.ts`（真实 PostgreSQL，覆盖迁移、约束、事务、分页、持久化、错误凭据 readyz）
- ARM64 运行检查：`prisma/arm64-check.mjs`（纯 JS + pg，无平台相关二进制，在真实 arm64 容器内执行）
- 备份恢复演练：`scripts/db-restore-drill.sh`（独立库，禁止碰正式库）
