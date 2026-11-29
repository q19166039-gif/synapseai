# P2-03～P2-04 公开学习中心与习题系统

本目录是 SynapseAI 2.0 第二阶段第二批的工程记录。本批次交付 **P2-03 公开学习中心/课程阅读** 与 **P2-04 习题管理/匿名即时答题**，只创建独立功能 PR，**不合并、不部署**。生产环境保持 `964bbce` 基线，等待 ChatGPT 对 GitHub 源码独立审查。

- 施工日期：2026-11-29（北京时间）
- 审查整改：基于 `611c22da2e985fd61001688839f5b7181ef15e85`，仅整改 E01 选项 ID 稳定与 E02 章节关联并发控制，不增加无关功能
- 分支：`feat/p2-03-04-learning-and-exercises`
- 正式基线：`964bbce9aacff1267053fbcf2943c9d388830099`
- PR：<https://github.com/q19166039-gif/synapseai/pull/19>
- 本批次不做：持久化学习进度、历史成绩、错题本、学习统计、AI 主观评分、公众注册、第三方登录、支付、排行榜、向量搜索、新基础设施；不提前开发 P2-05～06
- 生产影响：无。未应用 0004、未部署、未重启生产服务、未修改 Tunnel/Caddy/sing-box/宿主机网络/防火墙

## 1. 基线核验与范围

开工前已核对：

| 项目 | 结果 |
|---|---|
| `origin/main` / 本地 `main` | `964bbce9aacff1267053fbcf2943c9d388830099` |
| 分支来源 | 从 `origin/main` 创建，HEAD 初始与 `964bbce` 一致 |
| PR #17 | 已合并，merge commit `964bbce` |
| PR #18 | OPEN，head `6f1163057ded75754645d7a38f5ed54015b7b386`，10 个文件全部在 `docs/p2-01-02/`，属于纯文档/截图变更，未混入本功能分支 |
| 功能分支 | 未合并、未部署；一个批次只建一个功能 PR |

本批次交付两个完整子系统：

1. **公开学习中心**：`/learn`、`/learn/[courseSlug]`、`/learn/[courseSlug]/[lessonSlug]`，提供课程列表、课程介绍、难度、分组/章节数量、预计时间、顺序目录、章节阅读与练习。
2. **习题系统**：独立习题/选项/章节关联模型，后台习题管理，公开章节练习与受限服务端判题。

课程结构仍然是公开目录的唯一数据源；没有保存冗余课程目录 JSON，也没有单独的第二套主题系统。

## 2. 数据模型与 ER

新增三个实体，不修改任何 P1 表：

| 实体 | 作用 | 关键字段与约束 |
|---|---|---|
| `Exercise` | 独立习题 | `type`；`prompt`；`explanation`；秘密 `answerData`；`status`；整数 `version`；`publishedAt`；审计时间 |
| `ExerciseChoice` | 选择题选项 | `exerciseId` → `exercises` `CASCADE`；`content`；`isCorrect`；`(exerciseId, sortOrder)` 唯一 |
| `LessonExercise` | 章节与习题关联 | `courseId`、`lessonId`、`exerciseId`；`sortOrder`；`(lessonId, exerciseId)` 唯一；`(lessonId, sortOrder)` 唯一 |

为保障章节关联不能跨课程，`lessons` 增加 `@@unique([courseId, id])`，`LessonExercise` 使用复合外键：

```text
lesson_exercises (course_id, lesson_id)
  → lessons (course_id, id)
```

`LessonExercise.courseId` 作为冗余字段保留，目的不是替代 `lessonId`，而是让数据库直接约束“章节必须属于关联声明的课程”。同一道习题可复用于多个章节；移除关联只删除 `lesson_exercises` 行，不删除习题本身。

```mermaid
erDiagram
    COURSE ||--o{ COURSE_SECTION : contains
    COURSE ||--o{ LESSON : owns
    COURSE_SECTION ||--o{ LESSON : groups
    LESSON ||--o{ LESSON_EXERCISE : has
    EXERCISE ||--o{ LESSON_EXERCISE : reused_in
    EXERCISE ||--o{ EXERCISE_CHOICE : has

    COURSE {
        uuid id PK
        varchar slug UK
        varchar title
        enum status
        int version
        timestamptz published_at
    }
    COURSE_SECTION {
        uuid id PK
        uuid course_id FK
        varchar title
        int sort_order
        int version
    }
    LESSON {
        uuid id PK
        uuid course_id FK
        uuid section_id FK
        varchar slug
        text content
        int estimated_minutes
        enum status
        int sort_order
        int version
        timestamptz published_at
    }
    EXERCISE {
        uuid id PK
        enum type
        text prompt
        text explanation
        jsonb answer_data
        enum status
        int version
        timestamptz published_at
    }
    EXERCISE_CHOICE {
        uuid id PK
        uuid exercise_id FK
        text content
        boolean is_correct
        int sort_order
    }
    LESSON_EXERCISE {
        uuid id PK
        uuid course_id FK
        uuid lesson_id FK
        uuid exercise_id FK
        int sort_order
    }
```

字段语义：

- 选择题正确答案保存在 `ExerciseChoice.isCorrect`；`answerData` 为空。
- 判断题 `answerData = {"kind":"boolean","value":true|false}`。
- 填空题 `answerData = {"kind":"fill","answers":["规范化答案", ...]}`；服务端做 NFKC、trim、连续空格折叠与小写规范化。
- `answerData` 只由后台读取，不出现在公开查询或公开判题响应。
- 本轮不创建 `Attempt`、`Answer`、`WrongAnswer`、`Progress` 等历史学习记录表。

数据库级约束：

- `Exercise.version >= 1`；`publishedAt` 非空当且仅当状态为 `PUBLISHED`（由 CHECK 强制）。
- 选择题 `(exercise_id, sort_order)` 唯一；章节关联 `(lesson_id, exercise_id)` 与 `(lesson_id, sort_order)` 唯一。
- `lesson_exercises` 的 `(course_id, lesson_id)` 复合外键拒绝跨课程关联；`exercise_id` 外键为 `RESTRICT`，删除习题前必须先移除关联。
- `lessons_course_id_id_key` 是复合外键的候选键；现有 `id` 主键仍全局唯一，变更不产生数据冲突。

## 3. 迁移、权限与健康检查

- 迁移：`prisma/migrations/0004_exercises/migration.sql`
- 只新增 `ExerciseType`、`ExerciseStatus` 两个枚举、三张表、`lessons_course_id_id_key`、索引与复合外键。
- 未修改 `0001_init`、`0002_auth`、`0003_courses`；未触碰既有文章/课程数据。
- 已在隔离库 `synapseai_test` 与独立集成库 `synapseai_integration_test` 应用；生产库未应用。

应用账户最小权限：

| 对象 | 应用账户权限 |
|---|---|
| 13 张业务表（users/sessions/posts/categories/tags/post_tags/audit_logs/courses/course_sections/lessons/exercises/exercise_choices/lesson_exercises） | 逐表 `SELECT/INSERT/UPDATE/DELETE` |
| `audit_logs` | 仅 `SELECT/INSERT`，不可 `UPDATE/DELETE/TRUNCATE` |
| `_prisma_migrations` | 无任何权限 |
| public schema | 无 DDL 权限 |

`src/server/db/health.ts` 业务表从 10 张更新为 13 张，`schemaReady` 要求 `present=13`；`tests/integration/db.test.ts` 同步 13 张。`prisma/arm64-check.mjs` 更新为 14 张核心表（含 `login_attempts`），并新增课程/章节/习题/复合外键的真实写入验证。

迁移兼容性：已用基线应用 `964bbce` 对应用了 `0001～0004` 的新 schema 启动验证，`/api/healthz`、`/api/readyz` 均返回 200，`schemaReady=true`，首页 200。证明旧应用不会被新增表破坏；正式生产部署前仍需按发布流程备份并验证。

## 4. 公开学习中心 P2-03

新增页面：

- `/learn`：公开课程列表，显示难度、分组数、已发布章节数、预计总时长。
- `/learn/[courseSlug]`：课程介绍、统计、顺序目录、从第一节开始。
- `/learn/[courseSlug]/[lessonSlug]`：章节阅读，桌面三栏（课程目录 / 正文 / 页内 TOC），移动端折叠目录；学习目标、预计分钟、Markdown、KaTeX、Mermaid、代码高亮、上下节导航、章节练习。

公开服务位于 `src/server/learning/service.ts`：

- `listPublicCourses()`：只返回 `Course.status=PUBLISHED` 且至少有一个 `Lesson.status=PUBLISHED` 的课程；只统计已发布章节，隐藏空分组。
- `getPublicLessonPage()`：聚合公开课程目录与当前章节，计算前后章节；当前章节不在公开目录则返回 `null`（页面 404）。
- `listPublicCourseSitemap()`：sitemap 只包含公开课程与公开章节。

`getPublicCourseBySlug` 同步收紧：只返回至少含一个已发布章节的分组，并增加 `sectionCount`、`lessonCount`、`estimatedMinutes`、`updatedAt`，避免通过空分组标题/摘要泄漏草稿结构。

`src/app/sitemap.ts` 加入 `/learn`、公开课程页、公开章节页。公开学习页面全部 `dynamic = "force-dynamic"`，公开判题接口 `no-store`，不把草稿内容放进静态缓存。

### 实际截图

学习中心（桌面浅色）：

![公开学习中心](./screenshots/learn-center-light.png)

课程介绍与目录（桌面浅色）：

![公开课程详情](./screenshots/learn-course-light.png)

章节阅读（桌面浅色，含公式、Mermaid、代码与练习）：

![章节阅读浅色](./screenshots/learn-lesson-light.png)

章节阅读（桌面深色）：

![章节阅读深色](./screenshots/learn-lesson-dark.png)

章节阅读（移动端，折叠目录）：

![章节阅读移动端](./screenshots/learn-lesson-mobile.png)

章节练习与即时判题区域（浅色）：

![章节练习](./screenshots/learn-exercises-light.png)

截图由 Playwright 在真实运行的 P2 代码与隔离 PostgreSQL 测试库上生成；课程、章节、习题均为 `seed-e2e` 样本，不使用生产数据。

## 5. 公开访问与权限边界

公开学习内容必须同时满足：

1. `Course.status = PUBLISHED`
2. `Lesson.status = PUBLISHED`

草稿、归档课程和章节一律不公开。任何一级不满足都按 404 处理，不返回“存在但未发布”的差异信息。

| 入口 | 访问控制 | 数据约束 |
|---|---|---|
| `GET /learn` | 无需登录 | 课程 `PUBLISHED` + 至少一个章节 `PUBLISHED`；只返回公开字段 |
| `GET /learn/[courseSlug]` | 无需登录 | 课程 `PUBLISHED`；只保留含公开章节的分组 |
| `GET /learn/[courseSlug]/[lessonSlug]` | 无需登录 | 课程与章节均 `PUBLISHED`；当前章节必须在公开目录中，否则 404 |
| `GET /sitemap.xml` | 无需登录 | 只展开公开课程/公开章节；草稿/归档不入 sitemap |
| `POST /api/exercises/[id]/check` | 无需登录 | 习题 `PUBLISHED`，且关联章节与课程均 `PUBLISHED`；只返回本次判题结果 |
| `/admin/exercises/**` | `requireAdminPage()` | 后台会话；页面只渲染后台数据 |
| 后台习题 Server Actions | `requireAdminAction()` + CSRF + Origin/Sec-Fetch-Site | 创建/更新/发布/归档/恢复/关联/排序/移除 |
| 公开页面缓存 | `force-dynamic` | 归档后下一次请求立即 404，不使用旧静态结果 |
| 公开判题响应 | `cache-control: no-store` | 不缓存答案/解析/判题结果 |

公开查询使用显式 `select`，不返回：

- 正确答案 / `isCorrect`
- `answerData`
- 隐藏解析 / `explanation`
- 评分规则秘密字段
- 后台审计信息、管理员身份、草稿结构

### 后台习题界面截图

习题列表（桌面浅色，筛选已发布多选题）：

![后台习题列表](./screenshots/admin-exercises-list-light.png)

习题编辑（桌面浅色，选项与正确答案、生命周期、章节关联）：

![后台习题编辑](./screenshots/admin-exercise-editor-light.png)

后台预览（显示正确选项与解析，仅后台可见）：

![后台习题预览](./screenshots/admin-exercise-preview-light.png)

习题详情（桌面深色，生命周期与章节关联）：

![后台习题详情深色](./screenshots/admin-exercise-detail-dark.png)

习题列表（移动端）：

![后台习题列表移动端](./screenshots/admin-exercises-mobile.png)

## 6. 习题类型、生命周期与判题契约

### 题型

| 类型 | 发布校验 | 判题输入 | 判定规则 |
|---|---|---|---|
| `SINGLE_CHOICE` | 至少 2 个选项、题干非空、恰好 1 个正确 | `choiceId` | 所选选项 `isCorrect=true` |
| `MULTIPLE_CHOICE` | 至少 2 个选项、题干非空、至少 2 个正确 | `choiceIds` | 去重后与正确集合完全相等；全对才得分，无部分分 |
| `TRUE_FALSE` | 题干非空、`answerData.kind=boolean`、无选择题选项 | `boolean` | 提交值与标准布尔值一致 |
| `FILL_BLANK` | 题干非空、至少 1 个规范化答案、无选择题选项 | `text` | NFKC + trim + 连续空格折叠 + 小写后命中任一可接受答案 |

为后续场景分析题预留扩展接口，但本轮不实现 AI 主观评分，也不建立评分模型。

### 生命周期

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> PUBLISHED: 显式发布 + 按题型校验
    PUBLISHED --> ARCHIVED: 显式归档
    ARCHIVED --> DRAFT: 恢复为草稿
```

规则：

- 只有草稿可以发布；发布前在事务内按题型重新校验，不能绕过服务层直接改状态。
- 只有已发布习题可以归档；归档后公开页面与判题接口不再返回该题。
- 只有已归档习题可以恢复为草稿；恢复后必须重新发布才会公开。
- 已发布习题禁止 `autosave`，必须显式 `save`；已归档习题只读。
- 已发布习题不能改变题型，避免破坏未来历史答题兼容性。
- 所有正式更新使用整数 `version` 乐观锁，`id + expectedVersion` 原子更新；成功后 `version + 1`。
- 已发布后修改题干、选项、正确答案或解析，必须走显式更新流程并生成审计；不会因自动保存直接改变公开内容。
- 本轮没有完整历史版本表；保留 `version` 与题型锁定作为未来兼容接口。

### 选项行级同步（E01）

选择题选项不采用每次更新全量 `deleteMany + createMany`，而是按提交的完整选项列表做行级同步：

- 已存在且未被删除的选项保留原 UUID，只更新内容、正确标记与排序。
- 新增选项不带 `id`，由数据库分配新 UUID；新选项不会复用旧 UUID。
- 已有选项未出现在本次完整选项列表时，视为显式删除；只删除这些行。
- 所有传入的已有 ID 必须属于当前习题；跨题 ID、重复 ID 在服务层校验并整笔事务回滚。
- 选项内容、正确标记、排序在同一个习题事务内更新；提交数组顺序是唯一排序来源。
- `(exercise_id, sort_order)` 是即时唯一约束，因此保留项先移到当前最大排序之后的临时区间，再删除、写回最终顺序。
- 已发布习题仍只能显式保存；已发布自动保存继续拒绝；整笔更新仍受习题整数 `version` 乐观锁保护。

后台编辑器的 `choicesJson` 会回传已有选项 `id`，E2E 同时断言保存前后 ID 不变；真实 PostgreSQL 集成测试覆盖改文字、改正确答案、调顺序、删除、新增和跨题拒绝。

### 判题接口

请求：

```http
POST /api/exercises/{exerciseId}/check
Content-Type: application/json
Origin: https://blog.synapseai.dpdns.org

{
  "courseSlug": "software-architecture",
  "lessonSlug": "lesson-one",
  "choiceId": "…"        // 单选
  // 多选：choiceIds: ["…", "…"]
  // 判断：boolean: true
  // 填空：text: "服务端"
}
```

响应（成功）：

```json
{
  "ok": true,
  "correct": true,
  "explanationHtml": "<p>…</p>",
  "submittedAt": "2026-11-29T15:00:00.000Z",
  "version": 1
}
```

约束：

- 只接受 `POST`；路径 UUID 必须合法。
- 必须同源：与后台共用 `assertSameOrigin()`，要求 `Origin`；`Sec-Fetch-Site` 若存在必须合法。
- 必须 `application/json`；请求体实际与声明长度均限制 2 KB。
- 先消费全局/来源预算，再解析 body，再消费单题预算；429 返回 `retry-after: 60`。
- 返回 `400 INVALID_INPUT` / `404 NOT_FOUND` / `415 CONTENT_TYPE` / `413 PAYLOAD_TOO_LARGE` / `429 RATE_LIMITED` / `500 INTERNAL`。
- 不返回正确答案；只返回本次是否正确、解析 HTML、版本与时间。
- 前端不在打包 JSON、HTML、RSC Payload 或客户端初始状态中预置答案；提交通过服务端校验产生结果。

### 限流边界

| 层级 | 预算 | 说明 |
|---|---|---|
| 全局进程 | 600 次/分钟 | 防止单实例被打满 |
| 可信来源 | 40 次/分钟 | 仅 `TRUST_PROXY_HEADERS=1` + Caddy 共享密钥 + `CF-Connecting-IP` 成立时启用 |
| 单题 | 20 次/分钟 | 按习题 UUID 哈希，限制反复枚举同一题 |

内存桶有界清理；重启后预算重置。单实例部署不引入 Redis 或分布式限流。

**明确边界**：匿名即时判题无法从根本上阻止用户通过反复试答推断答案。本阶段目标是避免直接泄漏完整答案和无节制批量枚举，不承诺绝对防作弊。

## 7. 后台习题管理与前端答题

### 后台

- 侧边栏新增“习题管理”。
- 列表：统计卡、题干搜索、状态/题型筛选、分页、桌面表格与移动卡片；显示章节关联数量。
- 新建/编辑：题型、Markdown 题干、解析、选择题选项增删/上下移/正确标记、判断题布尔答案、填空题多答案；已发布题型锁定；已归档只读；显式保存携带 `version`；没有 autosave 入口。
- 预览：显示正确选项、布尔答案、填空答案与解析；明确标记“仅后台可见”。
- 生命周期：草稿发布、已发布归档、归档恢复为草稿。
- 章节关联：按课程分组选择章节；新增/移除/上下移；服务层校验章节属于课程，数据库复合外键兜底；显示当前章节关联习题数量。
- 移除关联只删 `lesson_exercises`，不误删其他章节复用的习题。
- 所有后台操作复用 `requireAdminAction`、`assertCsrf(formData)` 与审计；审计 metadata 不含答案。

### 章节关联并发控制（E02）

章节关联的新增、移除、上下移统一采用章节级行锁，不引入 Redis、队列或新的锁服务：

- 统一锁顺序：`lesson → exercise → lesson_exercise`；所有涉及章节与习题双实体的操作按同一顺序加锁。
- 新增/移除/排序先锁章节行，把同一章节内的关联变更串行化；涉及习题实体时再锁习题行，最后锁关联行。
- 新增在章节锁内读取当前最大 `sort_order`，避免两个并发新增算出相同位置；同一习题重复新增在锁内返回业务 `CONFLICT`，不暴露数据库唯一冲突。
- 排序在章节锁内完成临时位置交换，保留 `(lesson_id, sort_order)` 唯一约束；移除只删 `lesson_exercises`，不误删可复用习题。
- 真实 PostgreSQL 集成测试覆盖两个并发新增、两个并发排序、新增与排序交错，断言没有重复排序、丢失关联或未处理数据库冲突。

### 公开答题

`src/components/public/exercise-player.tsx` 支持四类题型：

- 清晰展示题型、题干与选项。
- 键盘操作、移动端触控与无障碍语义（`fieldset`/`legend`、`aria-live` 结果区）。
- 提交前保留当前选择；提交后显示本次正确/错误与解析；可重新作答。
- 刷新不会产生虚假历史成绩；未登录访客可阅读已发布课程并练习。
- 当前仅即时判题反馈，不宣称学习进度已保存。

## 8. 安全与滥用测试结果

| 项目 | 结果 |
|---|---|
| 公开 HTML/RSC 不出现 `isCorrect` / 标准答案 / 隐藏解析 | 通过；E2E 断言公开页面不包含解析字符串与 `isCorrect` |
| 公开题面接口显式字段隔离 | 通过；集成测试断言返回字段不含 `answerData`、`explanation`、`isCorrect` |
| 非法 JSON / 非法 UUID / 非 JSON Content-Type | 通过；分别 400/400/415 |
| 超过 2 KB 请求体 | 通过；413 |
| 单题高频请求 | 通过；第 21 次触发 429，带 `retry-after` |
| 恶意 Markdown（`<script>`、`onerror`、`javascript:`） | 通过；公开页面不执行、不输出危险脚本；题干以安全渲染管线处理 |
| 跨课程章节/习题关联 | 通过；服务层拒绝，数据库复合外键 `P2003` 兜底 |
| 跨题选项 ID 注入 | 通过；服务层拒绝，整笔习题更新回滚，版本与题干保持不变 |
| 章节关联并发 | 通过；真实 PostgreSQL 并发新增/排序/交错测试，无重复排序、丢失关联或未处理唯一冲突 |
| 审计只追加 | 通过；应用账户 UPDATE/DELETE/TRUNCATE 被拒绝 |
| 迁移表不可读、无 DDL | 通过；应用账户权限检查 11/11 |
| 未登录匿名答题 | 通过；E2E 不登录完成四类答题与重答 |
| 刷新/重复提交 | 通过；本轮无历史表，不产生虚假成绩 |

## 9. 真实 PostgreSQL 与回归结果

以下为 2026-11-29 本地隔离环境实际执行结果：

| 项目 | 结果 | 说明 |
|---|---|---|
| `eslint .` | **通过** | 最终全仓 ESLint 0 退出 |
| `tsc --noEmit` | **通过** | TypeScript strict |
| `next build` | **通过** | standalone；路由包含 `/learn` 三页、`/admin/exercises` 四页、判题 API |
| 单元测试 | **117/117 通过** | 15 个文件；含习题 schema 4 项、限流 3 项 |
| 真实 PostgreSQL 集成测试 | **98/98 通过** | 6 个文件；既有 76 项 + 习题 22 项（含 E01 选项 ID 3 项、E02 并发锁 4 项） |
| 应用账户权限检查 | **11/11 通过** | 习题/选项/关联 CRUD、跨课程拒绝、审计只追加、迁移表无权限、无 DDL |
| 完整 Playwright | **64/64 通过** | 含公开学习 5 项、后台习题 2 项、文章/认证/课程/CSP/Mermaid 全回归 |
| CSP 三浏览器 | **9/9 通过** | Chromium/Firefox/WebKit |
| Mermaid 三浏览器 | **18/18 通过** | Chromium/Firefox/WebKit |
| ARM64 验证 | **本地 SQL 13/13 + CI 容器通过** | 本地 `arm64-check.mjs` 覆盖 14 张核心表、课程/习题写入、跨课程复合外键；CI `arm64-runtime` 构建并运行 linux/arm64 应用/迁移/Prisma 镜像通过 |
| 旧应用 + 新 schema | **通过** | 基线 `964bbce` 应用在 0001～0004 schema 上 healthz/readyz 200、`schemaReady=true`、首页 200 |
| 完整 GitHub CI | **以 PR #19 最终整改 HEAD 的 checks 为准** | 按本轮要求只对最终 HEAD 跑一次；本地回归结果见上表，CI run 与 job 结果回填到 PR 正文 |

测试库：

- 集成：`synapseai_integration_test`（超级用户 `synapseai / final-postgres-password`，应用账户 `synapseai_app / local-app-2026`）
- E2E：`synapseai_test`，应用 0001～0004，`admin-cli init admin@e2e.local` 后 `seed-e2e`
- E2E 进程必须同时设置 `DATABASE_URL`、`SYNAPSE_TEST_MODE=1`、`COOKIE_SECURE=0`，否则后台/认证用例会失败

回归范围：

- 第一阶段文章公开阅读、后台文章编辑、认证/CSRF/Cookie、CSP、Mermaid、搜索、SEO 全部保留。
- P2-01～02 课程后台列表/结构/章节编辑器/发布状态机完整回归。
- 本批次未修改文章编辑器、生产数据库、生产容器、Tunnel、Caddy、sing-box 或运维 timer。

## 10. 已知非阻断风险与下一批准备

1. **匿名判题只能降低滥用，不能绝对防作弊**：反复试答仍可能推断答案；P2-05～06 若引入登录/学习记录，可增加按用户、按课程预算与审计。
2. **限流为单实例内存实现**：重启清零、多实例不共享；当前单实例部署可接受，未来横向扩展需外部限流。
3. **无历史答题数据**：本轮不建 `Attempt/Answer/WrongAnswer/Progress`，所以刷新不产生成绩；P2-05～06 需要单独迁移与幂等设计。
4. **无完整题目版本快照**：已发布题型锁定、答案修改走显式流程，`version` 保留扩展接口；若未来需要历史答题兼容，必须补题目版本快照，而不只依赖当前 `version`。
5. **后台列表题干是纯文本摘要**：Markdown/HTML 源码可能在后台列表可见，但已转义、不执行；公开页面仍走安全渲染。此项不影响公开安全，可在后续后台体验优化中处理。
6. **公开目录无分页**：当前课程数量少，列表一次加载；若课程规模增长，需要分页或按难度/标签筛选。
7. **填空题规范化是有限规则**：NFKC + trim + 空格折叠 + 小写；不做同义词、繁简或语义匹配。
8. **测试环境依赖本地隔离数据库**：仓库 `.env` 仍可能指向失效地址；测试统一使用 `172.22.0.2:5432` 隔离库，不能把本地 `.env` 直接用于生产迁移。
9. **截图数据为 E2E 种子**：课程名含“学习中心样本”，不是生产内容；截图仅作功能证据。
10. **ARM64 容器验证由 CI 执行**：本地只验证 `arm64-check.mjs` 的 SQL 行为；真实 `linux/arm64` 应用/迁移/Prisma 镜像由 `arm64-runtime` job 构建运行，结果看 PR checks。

下一批 P2-05～06 准备事项：

- 设计 `Attempt/Answer` 的归属、幂等键、重放与保留周期；明确匿名/登录两种判题路径。
- 设计 `Progress/WrongAnswer` 的课程/章节维度与隐私边界，不把匿名答题默认写入长期历史。
- 评估题目版本快照与历史答题兼容，避免已发布题目改答案后旧记录失真。
- 继续复用现有 Markdown 安全渲染、认证/CSRF/审计与最小权限模型，不新增第二套基础设施。

## 11. 审查入口

建议按以下顺序审查：

1. `prisma/schema.prisma` 与 `prisma/migrations/0004_exercises/migration.sql`：三表、复合外键、唯一索引、CHECK、未改写历史迁移。
2. `src/server/exercises/service.ts`：发布校验、状态机、版本锁、选项 UUID 行级同步与跨题拒绝、章节关联统一锁顺序、已发布/归档写保护、公开字段隔离、判题。
3. `src/app/api/exercises/[exerciseId]/check/route.ts` 与 `src/server/exercises/rate-limit.ts`：同源、Content-Type、2 KB、三层限流、错误码。
4. `src/server/learning/service.ts` 与 `src/server/courses/service.ts`：公开双重过滤、空分组隐藏、前后章节、sitemap。
5. `src/components/public/exercise-player.tsx` 与 `src/components/admin/exercise-editor.tsx`：不预置答案、显式保存、已发布/归档保护、键盘/移动端。
6. `tests/integration/exercises.test.ts`、`e2e/learn.spec.ts`、`e2e/admin-exercises.spec.ts`：答案泄漏、滥用、状态机、跨课程与回归覆盖。
7. `scripts/postgres/roles.sql`、`src/server/db/health.ts`、`prisma/arm64-check.mjs`：13 张业务表权限、健康检查、ARM64 验证。

## 12. PR 与交付状态

- PR：<https://github.com/q19166039-gif/synapseai/pull/19>
- 工程代码提交：`988abbbff9fb7c110c2e348e4161fb8ac6927bef`
- 最终 HEAD 与完整 CI：以 PR #19 当前 `headRefOid` 和 checks 为准；文档提交后会在同一 PR 重跑 pipeline
- 交付状态：**未合并、未部署，等待 ChatGPT 实际 GitHub 源码独立审查**
