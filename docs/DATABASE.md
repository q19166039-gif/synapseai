# 数据库说明（P1-03 / P2-03）

PostgreSQL 17 + Prisma 7（Rust-free Client + `@prisma/adapter-pg`）。

## 十三张业务表

| 表 | 主键 | 关键约束 | 说明 |
|---|---|---|---|
| `users` | `id` uuid | `email` 唯一 + `lower(email)` 唯一索引、`role`/`status` 枚举、时间字段 | 用户；`password_hash` 只存哈希，可为空（示例账号无登录能力） |
| `sessions` | `id` uuid | `session_token` 唯一、`user_id` → users `CASCADE`、`expires > created_at` | 数据库会话；令牌只存不可逆值，`revoked_at` 支持撤销 |
| `posts` | `id` uuid | `slug` 唯一 + 格式 CHECK、`status` ↔ `published_at` CHECK、作者/分类外键 | Markdown 原文存 `content`（TEXT），不存可执行组件 |
| `categories` | `id` uuid | `slug` 唯一 + 格式 CHECK | 分类；被文章引用时删除被 RESTRICT 拒绝 |
| `tags` | `id` uuid | `slug` 唯一 + 格式 CHECK | 标签 |
| `post_tags` | `(post_id, tag_id)` 联合主键 | 文章 `CASCADE`、标签 `RESTRICT`、`tag_id` 索引 | 多对多关联，联合主键天然拒绝重复 |
| `audit_logs` | `id` uuid | `actor_id` → users `SET NULL`、`metadata` JSONB | 操作者、动作、资源标识、脱敏元数据；不记录密码/令牌/完整请求 |
| `courses` | `id` uuid | `slug` 全局唯一、`status` 枚举、`version` 乐观锁、`sort_order` 非负 | 课程；`published_at` 首次发布后保持稳定 |
| `course_sections` | `id` uuid | `course_id` → courses `RESTRICT`、`(course_id, id)` 复合唯一、`(course_id, sort_order)` 唯一、`version` | 课程分组；复合唯一键同时作为章节复合外键的引用目标 |
| `lessons` | `id` uuid | `course_id` → courses、`(course_id, section_id)` → `course_sections(course_id, id)` 复合外键、`(course_id, slug)` 唯一、`(section_id, sort_order)` 唯一、`(course_id, id)` 唯一、`version` | 课程章节；复合外键保证分组属于同一课程，`(course_id, id)` 同时作为习题关联的引用目标 |
| `exercises` | `id` uuid | `status` / `type` 枚举、整数 `version >= 1`、`status = PUBLISHED` 时 `published_at` 非空 | 独立习题；题干、解析、秘密 `answerData` 与审计字段；不把题目嵌入 Markdown |
| `exercise_choices` | `id` uuid | `exercise_id` → exercises `CASCADE`、`(exercise_id, sort_order)` 唯一、`sort_order` 非负 | 选择题选项；`is_correct` 只允许后台/判题事务读取 |
| `lesson_exercises` | `id` uuid | `(course_id, lesson_id)` → lessons `RESTRICT`、`exercise_id` → exercises `RESTRICT`、`(lesson_id, exercise_id)` 唯一、`(lesson_id, sort_order)` 唯一 | 章节与习题关联；复合外键拒绝跨课程；移除只删关联行，不删可复用习题 |

### ER 关系

```
users ──1:N── sessions        (CASCADE)
users ──1:N── posts           (RESTRICT：有文章的用户不能删除)
users ──1:N── audit_logs      (SET NULL：用户删除后保留日志)
categories ──1:N── posts      (RESTRICT：被引用分类不能删除)
posts ──1:N── post_tags       (CASCADE：文章删除时清理关联)
tags  ──1:N── post_tags       (RESTRICT：被引用标签不能删除)
courses ──1:N── course_sections (RESTRICT：课程删除前必须先处理分组)
courses ──1:N── lessons       (RESTRICT：章节同时保留 course_id，用于课程内 slug 唯一)
course_sections ──1:N── lessons (RESTRICT：复合外键 (course_id, section_id) → course_sections(course_id, id)，分组必须属于同一课程)
lessons ──1:N── lesson_exercises (RESTRICT：复合外键 (course_id, lesson_id) → lessons(course_id, id)，章节必须属于声明课程)
exercises ──1:N── exercise_choices (CASCADE：删除习题时清理选项)
exercises ──1:N── lesson_exercises (RESTRICT：删除习题前必须先移除章节关联)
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

### 课程状态与版本

- 课程与章节共用 `CourseStatus ∈ {DRAFT, PUBLISHED, ARCHIVED}`
- 课程：`DRAFT→PUBLISHED`（需至少 1 个分组、1 个 `PUBLISHED` 章节）、`PUBLISHED→ARCHIVED`、`ARCHIVED→DRAFT/PUBLISHED`；归档不影响章节自身状态，但公开查询会同时隐藏整个课程。
- 已发布课程归档最后一个已发布章节会被服务层拒绝；必须先归档课程，或先发布其他章节。
- 章节：`DRAFT→PUBLISHED`、`PUBLISHED→ARCHIVED`、`ARCHIVED→DRAFT/PUBLISHED`；归档/恢复/重新发布只改状态，不写入正文或元数据（首次发布草稿允许同时保存当前正文）；已发布章节禁止自动保存。
- 课程与章节首次发布后冻结 slug；判断依据是持久化的 `published_at`，不是当前 `status`，归档或恢复草稿不会解锁。
- 所有章节/分组/课程写事务按固定顺序加锁：`courses → course_sections → lessons`；课程发布、最后章节归档、排序、新增共享课程级父锁。
- `version` 为整数乐观锁，所有正式更新使用 `id + expectedVersion` 原子更新；成功后 `version + 1`。
- `(course_id, sort_order)`、`(section_id, sort_order)` 唯一约束防止并发排序产生重复位置；服务层交换位置时使用临时位置。

### 习题状态与版本

- `ExerciseStatus ∈ {DRAFT, PUBLISHED, ARCHIVED}`；`ExerciseType ∈ {SINGLE_CHOICE, MULTIPLE_CHOICE, TRUE_FALSE, FILL_BLANK}`。
- 状态机：`DRAFT→PUBLISHED`（显式发布并在事务内按题型校验）、`PUBLISHED→ARCHIVED`、`ARCHIVED→DRAFT`；恢复后必须重新发布才公开。
- 发布校验：单选题恰好一个正确选项；多选题至少两个正确选项且全对才得分；判断题必须有合法布尔答案；填空题至少一个规范化答案。
- 选择题正确答案存 `exercise_choices.is_correct`；判断题/填空题答案存 `exercises.answer_data`（JSONB）。`answer_data` 不出现在公开查询。
- 选择题更新按“完整选项列表”行级同步，不做全量删除重建：已有且保留的选项保留原 UUID；新增选项分配新 UUID；未出现在提交列表的已有选项视为显式删除。任何传入的已有 ID 必须属于当前习题，跨题 ID 被拒绝。
- 选项内容、正确标记与顺序在同一个习题事务内更新；提交数组顺序是唯一排序来源。因 `(exercise_id, sort_order)` 为即时唯一约束，保留项先移到临时排序区间，再删除、写回最终顺序。
- 已发布习题禁止 `autosave`，必须显式保存；已归档习题只读；已发布习题不能改变题型。
- `version` 为整数乐观锁；正式更新使用 `id + expectedVersion`，成功后 `version + 1`。选项行级同步在习题行 `FOR UPDATE` 之后执行。
- 章节关联由 `(course_id, lesson_id)` 复合外键保证同课程，同一习题可复用到多个章节；删除关联只删 `lesson_exercises`。
- 章节关联新增/移除/排序统一按 `lesson → exercise → lesson_exercise` 顺序加锁，章节行锁把同一章节内的关联变更串行化，避免并发新增产生重复 `sort_order` 或交叉死锁；保留现有唯一约束、复合外键和审计事务。
- 本轮不建 `Attempt/Answer/WrongAnswer/Progress`；即时判题不写长期答题历史。

## 迁移

- 首个迁移：`prisma/migrations/0001_init/migration.sql`（Prisma `migrate diff` 生成 + 人工追加 CHECK 约束）
- 课程迁移：`prisma/migrations/0003_courses/migration.sql`（独立向前迁移，只新增课程三表与 `CourseStatus`，不修改 P1 表；C01 整改在本 PR 内增加 `course_sections_course_id_id_key` 与 `lessons_course_section_fkey`，未改写历史迁移）；已应用到隔离测试库 `synapseai_test` 与独立集成库 `synapseai_integration_test`，生产库未应用
- 习题迁移：`prisma/migrations/0004_exercises/migration.sql`（独立向前迁移，只新增习题/选项/章节关联三表、枚举、`lessons_course_id_id_key` 与复合外键；未修改 0001～0003，未触碰文章/课程数据）；已应用到隔离测试库与集成库，生产库未应用
- 开发环境：`pnpm db:migrate`（`prisma migrate dev`）
- 生产环境：只执行经审查的 `prisma migrate deploy`，由一次性 `migrator` 镜像承担，与应用启动完全分离
- 禁止：正式环境 `migrate reset` / `db push --force` / 删除数据卷
- 部署前必须备份；`rollback.sh` 在 schema 不兼容时拒绝回滚

## 角色与权限（R08 收敛版）

| 账户 | 权限 | 使用位置 |
|---|---|---|
| `synapseai`（超级用户） | 初始化数据库、执行 `roles.sql` | 仅运维一次性操作 |
| `synapseai_migrator` | `CONNECT/CREATE/TEMPORARY` on database、`USAGE/CREATE` on schema public、DDL | 仅 `migrator` 镜像执行迁移 |
| `synapseai_app` | 逐表 `SELECT/INSERT/UPDATE/DELETE`（users/sessions/posts/categories/tags/post_tags/courses/course_sections/lessons/exercises/exercise_choices/lesson_exercises）；`audit_logs` 仅 `SELECT/INSERT`；`_prisma_migrations` 无任何权限 | 应用容器 `DATABASE_URL` |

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
- `src/server/db/health.ts`：`SELECT 1` + `to_regclass` 统计（13 张业务表是否齐全、`_prisma_migrations` 是否存在），`schemaReady` 为假时 readyz 返回 503。这里必须用 `to_regclass`（catalog 解析）而不是 `information_schema.tables`：后者按当前账户权限过滤，应用账户对 `_prisma_migrations` 无任何权限（R08 故意如此），用 `information_schema` 会让生产环境 readyz 永久 503
- `src/server/db/errors.ts`：Prisma 错误码 → 稳定语义错误，不透出 SQL
- `src/server/courses/service.ts`：后台课程 CRUD/状态机/排序/乐观锁/审计；公开查询 `getPublicCourseBySlug` 与 `getPublicLessonBySlug` 同时校验课程和章节状态，后台查询与公开查询分离
- `src/server/learning/service.ts`：公开学习中心列表、章节阅读聚合、前后章节与 sitemap；只返回已发布课程/章节
- `src/server/exercises/service.ts`：习题后台读写、发布校验、状态机、版本锁、章节关联、公开题面隔离与匿名判题
- `src/app/api/exercises/[exerciseId]/check/route.ts`：匿名判题 API，同源/JSON/2 KB/三层限流；只返回本次结果
- `src/lib/validation.ts`：zod 输入校验（slug、分页、状态、UUID）

## 索引

`users(status)`、`sessions(user_id)`、`sessions(expires)`、`posts(slug)` 唯一、`posts(status, published_at DESC)`、`posts(author_id)`、`posts(category_id)`、`categories(sort_order)`、`post_tags(tag_id)`、`audit_logs(actor_id, created_at DESC)`、`audit_logs(resource_type, resource_id)`、`audit_logs(created_at DESC)`、`courses(status, sort_order)`、`courses(updated_at)`、`course_sections(course_id, sort_order)` 唯一、`lessons(course_id, slug)` 唯一、`lessons(section_id, sort_order)` 唯一、`lessons(course_id, status)`、`lessons(section_id, status, sort_order)`、`lessons(course_id, id)` 唯一、`exercises(status, type, updated_at)`、`exercise_choices(exercise_id, sort_order)` 唯一、`exercise_choices(exercise_id)`、`lesson_exercises(lesson_id, exercise_id)` 唯一、`lesson_exercises(lesson_id, sort_order)` 唯一、`lesson_exercises(exercise_id)`、`lesson_exercises(course_id, lesson_id)`。

## 测试

- 集成测试：`tests/integration/db.test.ts`（真实 PostgreSQL，覆盖迁移、约束、事务、分页、持久化、公开/后台分离、发布状态机、错误凭据 readyz）
- 课程集成测试：`tests/integration/courses.test.ts`（课程/分组/章节 CRUD、状态机、乐观锁、并发排序约束、公开查询隔离、审计；C01 复合外键、C02 发布不变量并发、C03 状态转换、C04 并发新增/排序）
- 习题集成测试：`tests/integration/exercises.test.ts`（习题/选项/关联 CRUD、选项 UUID 稳定与跨题拒绝、关联并发锁、发布校验、状态机、版本锁、已发布 autosave 拒绝、跨课程复合外键、公开字段隔离、匿名判题、sitemap 一致）
- 权限验证：`prisma/roles-check.ts`（应用账户真实 Prisma CRUD + 跨课程复合外键拒绝 + 审计不可改删 + 迁移表无权限 + 无 DDL）
- ARM64 运行检查：`prisma/arm64-check.mjs`（pg 驱动层）+ `prisma/arm64-prisma-check.ts`（Prisma Client + 业务访问层，构建期 esbuild 打包为纯 JS，在真实 arm64 容器执行；tsx 无法在 arm64 容器运行）
- 备份恢复演练：`scripts/db-restore-drill.sh`（独立库，禁止碰正式库）
