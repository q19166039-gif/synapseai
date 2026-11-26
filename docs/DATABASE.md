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

## 角色与权限（R08 收敛版）

| 账户 | 权限 | 使用位置 |
|---|---|---|
| `synapseai`（超级用户） | 初始化数据库、执行 `roles.sql` | 仅运维一次性操作 |
| `synapseai_migrator` | `CONNECT/CREATE/TEMPORARY` on database、`USAGE/CREATE` on schema public、DDL | 仅 `migrator` 镜像执行迁移 |
| `synapseai_app` | 逐表 `SELECT/INSERT/UPDATE/DELETE`（users/sessions/posts/categories/tags/post_tags）；`audit_logs` 仅 `SELECT/INSERT`；`_prisma_migrations` 无任何权限 | 应用容器 `DATABASE_URL` |

要点：

- 先 `REVOKE ALL ON ALL TABLES/SEQUENCES/FUNCTIONS IN SCHEMA public`，再逐表 `GRANT`（PG 权限可叠加，不先收权等于没改）
- `audit_logs` 显式 `REVOKE UPDATE, DELETE, TRUNCATE`：审计只能追加
- `_prisma_migrations` 显式 `REVOKE ALL`：应用账户不能篡改迁移记录
- 取消 `ALTER DEFAULT PRIVILEGES`：未来新建表不会自动获得应用权限（新增业务表必须显式授权，fail-closed）
- migrator 需要 `CREATE on database`：Prisma 迁移首句 `CREATE SCHEMA IF NOT EXISTS "public"` 会校验数据库级 CREATE 权限（经验证 42501）
- 初始化：`./scripts/db-bootstrap-roles.sh`（幂等，可重复执行；迁移前建角色，迁移后补逐表授权）
- 口令传递：`db-bootstrap-roles.sh` 把 `\set` 与 SQL 写入 600 临时文件后经 stdin 送入容器内 psql，口令不出现在宿主机进程参数/日志/trace

CI 验证（`db-roles` job）：新建库 → 超级用户初始化角色 → migrator `migrate deploy` → app 真实 Prisma CRUD → 校验表所有者、审计只追加、迁移表无权限、无 DDL、重复迁移幂等、migrator 可 `ALTER` 既有表。

## 访问层（R16 公开/后台分离）

- `src/server/db/client.ts`：Prisma 单例 + `PrismaPg` adapter，懒初始化；连接带 `statement_timeout`/`query_timeout`（5000ms，服务端与驱动双侧超时）
- `src/server/db/posts.ts`：
  - `getPublicPostBySlug`：只查 `PUBLISHED` 且已到发布时间，字段仅 `author.name`（不返回 email/role）
  - `getAdminPostBySlug`：后台用，返回作者 `id/name/email/role`
  - 没有 `includeDrafts` 这类可由公开请求控制的开关
  - `publishPost` 状态机：`DRAFT→PUBLISHED` 写 `publishedAt`；`PUBLISHED` 重复发布幂等（不重置时间）；`ARCHIVED→PUBLISHED` 保留首发时间；其他状态抛 `PostTransitionError`
  - `archivePost` 只允许 `PUBLISHED→ARCHIVED`
  - 分页排序 `isPinned DESC, publishedAt DESC, id ASC`（唯一字段兜底），count 与 findMany 在同一 `RepeatableRead` 事务内
- `src/server/db/health.ts`：`SELECT 1` + `to_regclass` 统计（7 张业务表是否齐全、`_prisma_migrations` 是否存在），`schemaReady` 为假时 readyz 返回 503。这里必须用 `to_regclass`（catalog 解析）而不是 `information_schema.tables`：后者按当前账户权限过滤，应用账户对 `_prisma_migrations` 无任何权限（R08 故意如此），用 `information_schema` 会让生产环境 readyz 永久 503
- `src/server/db/errors.ts`：Prisma 错误码 → 稳定语义错误，不透出 SQL
- `src/lib/validation.ts`：zod 输入校验（slug、分页、状态、UUID）

## 索引

`users(status)`、`sessions(user_id)`、`sessions(expires)`、`posts(slug)` 唯一、`posts(status, published_at DESC)`、`posts(author_id)`、`posts(category_id)`、`categories(sort_order)`、`post_tags(tag_id)`、`audit_logs(actor_id, created_at DESC)`、`audit_logs(resource_type, resource_id)`、`audit_logs(created_at DESC)`。

## 测试

- 集成测试：`tests/integration/db.test.ts`（真实 PostgreSQL，覆盖迁移、约束、事务、分页、持久化、公开/后台分离、发布状态机、错误凭据 readyz）
- 权限验证：`prisma/roles-check.ts`（应用账户真实 Prisma CRUD + 审计不可改删 + 迁移表无权限 + 无 DDL）
- ARM64 运行检查：`prisma/arm64-check.mjs`（pg 驱动层）+ `prisma/arm64-prisma-check.ts`（Prisma Client + 业务访问层，构建期 esbuild 打包为纯 JS，在真实 arm64 容器执行；tsx 无法在 arm64 容器运行）
- 备份恢复演练：`scripts/db-restore-drill.sh`（独立库，禁止碰正式库）
