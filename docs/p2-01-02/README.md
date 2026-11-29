# P2-01～P2-02 课程基础与后台管理

> **2026-11-29 最终状态**：PR #17 已合并，main CI 与 ARM64 镜像发布成功，大阪生产已完成 `0003_courses` 迁移和正式部署，验收结论 `PASS`。完整证据见 [P2-01-02-PRODUCTION-ACCEPTANCE.md](./P2-01-02-PRODUCTION-ACCEPTANCE.md)。

本目录同时保留第二阶段第一批施工批次的工程记录和最终生产验收记录。施工阶段曾按“只创建独立 PR、不合并、不部署”执行；合并与部署是在 ChatGPT 第二轮 PASS 后另行授权的动作。

- 施工日期：2026-11-29（北京时间）
- 分支：`feat/p2-01-02-course-foundation`
- 基线：`2b7c31ca4ae66e3e1231ef7522aa99eb32309358`（GitHub `main`，第一阶段 P1-FINAL 合并提交）
- 本批次范围：课程基础数据模型、后台课程管理、章节编辑器
- 本批次不做：交互式习题、自动评分、错题本、学习进度、学习统计、AI 出题/发布 API、公众注册、多人协作、附件系统、公开课程学习页
- 生产影响：施工阶段无；2026-11-29 第二轮 PASS 后，PR #17 合并、main 发布并部署大阪生产，详见生产验收报告

## 1. 基线核验

开工前已核对：

| 项目 | 结果 |
|---|---|
| `git fetch origin` 后 `origin/main` | `2b7c31ca4ae66e3e1231ef7522aa99eb32309358` |
| 第一阶段最终合并 | PR #16，提交 `2b7c31c` |
| 分支来源 | 从 `origin/main` 创建，跟踪 `origin/main`，未从落后的旧本地 `main` 创建 |
| 旧本地 `main` | `635125669ab91ef684f7503a3746f222b97b091b`，落后 9 个提交，未使用 |
| 第一阶段归档 | `docs/p1-final/`、`docs/p1-10-12/`、`docs/PHASE1_ACCEPTANCE.md` 均存在；未发现单独命名的 `P1-FINAL` 归档文件，以 `main` 上的 P1-FINAL 合并提交为准 |

`docs/PHASE1_ACCEPTANCE.md` 仍有少量未勾选项，属于第一阶段文档陈旧差异；本批次未修改该文件，避免把文档整理混入课程功能 PR。

## 2. 数据模型

新增三个实体，不修改任何 P1 表：

| 实体 | 作用 | 关键字段与约束 |
|---|---|---|
| `Course` | 课程 | `slug` 全局唯一；`status`；`difficulty`；`sortOrder`；整数 `version`；`publishedAt` |
| `CourseSection` | 课程分组 | `courseId`；`(courseId, id)` 复合唯一；`(courseId, sortOrder)` 唯一；整数 `version` |
| `Lesson` | 课程章节 | 同时保存 `courseId` 与 `sectionId`；`(courseId, sectionId)` 复合外键指向 `course_sections(courseId, id)`；`(courseId, slug)` 唯一；`(sectionId, sortOrder)` 唯一；`content`、`learningObjectives`、`estimatedMinutes`、`status`、`version`、`publishedAt` |

`CourseStatus = DRAFT | PUBLISHED | ARCHIVED`，课程与章节共用。章节独立于 `Post`，但复用现有 Markdown 渲染、安全清洗、Shiki、KaTeX 与 Mermaid 管线，没有第二套渲染实现。

```mermaid
erDiagram
    COURSE ||--o{ COURSE_SECTION : contains
    COURSE ||--o{ LESSON : owns
    COURSE_SECTION ||--o{ LESSON : groups

    COURSE {
        uuid id PK
        varchar slug UK
        varchar title
        text description
        enum status
        int sort_order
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
```

数据库级 CHECK：

- `slug` 格式 `^[a-z0-9]+(?:-[a-z0-9]+)*$`
- 排序位置与版本为正数/非负
- 预计学习时间 1–600 分钟
- `status = PUBLISHED` 时 `published_at` 必须非空
- 所有外键 `ON DELETE RESTRICT`；本轮没有课程/分组/章节硬删除入口

## 3. 课程状态机

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> PUBLISHED: 显式发布 + 发布检查
    PUBLISHED --> ARCHIVED: 显式归档
    ARCHIVED --> DRAFT: 恢复为草稿
    ARCHIVED --> PUBLISHED: 显式发布 + 重新检查
```

规则：

- 课程发布要求至少 1 个课程分组 + 至少 1 个 `PUBLISHED` 章节。
- `PUBLISHED` 课程不能归档最后一个已发布章节；必须先归档课程，或先发布其他章节。课程归档后允许归档最后章节。
- 章节发布要求标题与正文非空；已发布章节显式保存时也必须保留非空正文；首次 `publishedAt` 写入后不重置。
- 章节归档/恢复/重新发布只改状态，不写入正文、标题、摘要、学习目标或预计时间；首次发布草稿允许同时保存当前正文。
- 课程与章节首次发布后冻结 slug，以 `publishedAt` 为持久化事实，不随当前状态解锁。
- 课程归档不改变章节自身状态；公开查询必须同时命中“课程 PUBLISHED + 章节 PUBLISHED”，因此归档课程的全部章节立即不可公开访问。
- 课程恢复为草稿后，原本已发布的章节仍保持 `PUBLISHED`，但不会因为课程恢复而自动公开；课程再次发布后才会重新对外可见。
- 草稿章节不会因为课程发布而自动公开。
- 已发布章节禁止自动保存，必须显式保存；归档章节只读，需先恢复为草稿。

## 4. 模块结构

```text
src/
├── app/admin/courses/
│   ├── page.tsx                          # 课程列表：统计、搜索、筛选、分页
│   ├── new/page.tsx                      # 新建课程
│   ├── [id]/page.tsx                     # 课程详情、结构树、分组/章节排序
│   └── [id]/lessons/[lessonId]/page.tsx  # 章节编辑器
├── components/admin/
│   ├── course-ui.tsx                     # 课程状态/难度徽章、结果提示
│   └── lesson-editor.tsx                 # 章节编辑器交互
├── lib/course-query.ts                   # 后台列表查询参数解析
└── server/courses/
    ├── schemas.ts                        # Zod 输入校验
    ├── service.ts                        # 数据访问、状态机、排序、乐观锁、审计
    └── actions.ts                        # Server Actions：权限、CSRF、错误映射
```

分层约束：

- 页面只做鉴权、参数解析与渲染，不直接拼 SQL 或做状态流转。
- `service.ts` 是唯一课程写入口；所有正式更新在事务内完成并写审计。
- `actions.ts` 统一执行 `requireAdminAction()`、`assertCsrf()`、错误码映射；表单动作重定向，章节编辑器 JSON 动作返回 `{ok,id,status,version,updatedAt}`。
- 后台查询与公开查询分离；公开查询不返回草稿、归档内容、管理员信息或审计记录。
- 本轮没有新增公开课程/章节页面路由，但公开查询服务已就绪，供下一批次直接复用。

## 5. 服务接口

### 后台读取

| 接口 | 说明 |
|---|---|
| `getAdminCourseStats()` | 课程总数、已发布、草稿、归档、分组数、章节数，全部来自真实数据库 |
| `listAdminCourses(input)` | 标题/slug/摘要搜索、状态筛选、分页、真实分组/章节计数 |
| `getAdminCourseDetail(id)` | 课程基本信息与按 `sortOrder` 排列的分组/章节树 |
| `getAdminLessonDetail(courseId, lessonId)` | 章节详情；再次校验章节属于该课程与分组 |
| `getCoursePublishReadiness(courseId)` | 发布前检查：分组数、已发布章节数、总章节数、`ready` |

### 后台写入

| 接口 | 说明 |
|---|---|
| `createCourse(input, actor)` | 创建草稿 + 审计 |
| `updateCourse(input, actor)` | `id + expectedVersion` 原子更新；已发布课程禁止改 slug |
| `transitionCourse(input, actor)` | 发布/归档/恢复状态机；发布前重新校验条件 |
| `saveSection(input, actor)` | 创建或更新分组；更新使用乐观锁 |
| `moveSectionUp/Down(input, actor)` | 事务内 `FOR UPDATE` 锁行，临时位置交换，唯一约束兜底 |
| `createLesson(input, actor)` | 校验分组属于课程；自动追加稳定排序位置 |
| `saveLesson(input, actor)` | 创建/自动保存/显式保存/发布/归档/恢复；校验课程、分组、章节三方归属 |
| `moveLessonUp/Down(input, actor)` | 同分组内事务排序，校验 `sectionId` 属于 `courseId` |
| `getCoursePublishReadiness(courseId)` | 课程详情页展示真实发布条件 |

### 公开读取（本批次只提供服务，不开放页面）

| 接口 | 说明 |
|---|---|
| `getPublicCourseBySlug(slug)` | 仅课程 `PUBLISHED`；只返回已发布章节的目录元数据 |
| `getPublicLessonBySlug(courseSlug, lessonSlug)` | 同时校验课程与章节 `PUBLISHED`，不能通过章节 slug/ID 绕过上级课程状态 |

## 6. 并发、完整性与安全

- 所有课程/分组/章节写事务按固定顺序加锁：`courses → course_sections → lessons`；课程发布、章节最后归档、新增与排序共享课程级父锁，避免发布检查与归档竞争。
- 所有正式更新使用 `updateMany({ where: { id, expectedVersion } })`；`count !== 1` 抛 `CONFLICT`，不覆盖他人修改。
- 成功后 `version + 1`；章节编辑器收到新版本，冲突时保留本地正文并提示刷新或复制。
- 排序在事务中执行，先 `SELECT ... FOR UPDATE` 锁定同课程/同分组的行，再将当前行移到临时 `maxSort + 1`，最后交换到目标位置；`(course_id, sort_order)` 与 `(section_id, sort_order)` 唯一约束防止重复位置。
- 所有写入前验证父子归属：课程存在、分组属于课程、章节属于课程且 `sectionId` 匹配；不信任客户端传入的 `courseId/sectionId/lessonId`。
- 每个后台页面独立 `requireAdminPage()`；每个 Server Action 独立 `requireAdminAction()`；所有修改执行 CSRF 双提交 Cookie + Origin/Sec-Fetch-Site 校验。
- 审计覆盖：课程创建/更新/发布/归档/恢复，分组创建/更新/移动，章节创建/保存/发布/归档/恢复/移动；草稿自动保存不写正式审计，避免高频噪声。
- 不新增学习者账户、公众注册、附件或多人协作；不修改 Cloudflare Tunnel、sing-box、宿主机网络或现有运维 timer。

## 7. 数据库迁移与权限

- 迁移文件：`prisma/migrations/0003_courses/migration.sql`
- 只新增 `CourseStatus` 枚举与 `courses`、`course_sections`、`lessons` 三表，不修改 `0001_init`、`0002_auth` 或任何 P1 表。
- 已在隔离库 `synapseai_test` 与独立集成库 `synapseai_integration_test` 应用；生产库未应用。
- 应用账户新增课程三表 `SELECT/INSERT/UPDATE/DELETE`；`audit_logs` 仍仅 `SELECT/INSERT`；`_prisma_migrations` 无任何权限；无 public schema `CREATE`。
- 健康检查业务表从 7 张更新为 10 张（新增课程三表），`tests/integration/db.test.ts` 的表清单同步更新。
- 应用账户真实 PostgreSQL 权限验证：`prisma/roles-check.ts` 10/10 通过，包含课程/分组/章节 CRUD、应用账户直接跨课程写入被复合外键拒绝、审计不可 UPDATE/DELETE/TRUNCATE。

## 8. 后台界面

课程列表（桌面浅色，真实数据库统计）：

![课程列表](./screenshots/courses-list-desktop-light.png)

课程结构管理（桌面浅色，左树右详情）：

![课程结构](./screenshots/course-structure-desktop-light.png)

课程结构管理（移动端）：

![课程结构移动端](./screenshots/course-structure-mobile-light.png)

章节编辑器（桌面浅色，Markdown 分栏预览、学习目标、预计时间）：

![章节编辑器](./screenshots/lesson-editor-desktop-light.png)

已发布章节（显式保存、禁止自动保存提示）：

![已发布章节](./screenshots/lesson-editor-published-light.png)

章节编辑器移动端预览：

![章节编辑器移动端](./screenshots/lesson-editor-mobile-preview.png)

截图由课程 E2E 在真实运行中的 P2 代码上生成；课程数量、标题、进度均为隔离测试库真实数据，不使用生产数据。概念图中的“学习进度 6/12”“课后练习”属于下一阶段，不在本批次实现。

## 9. 本批次验证结果

以下为 2026-11-29 在本地隔离环境实际执行的结果：

| 项目 | 结果 | 说明 |
|---|---|---|
| `tsc --noEmit` | **通过** | TypeScript strict |
| `eslint .` | **通过** | 无告警输出 |
| 单元测试 | **110/110 通过** | `vitest`，含课程校验 5 项 |
| 真实 PostgreSQL 集成测试 | **76/76 通过** | 独立库 `synapseai_integration_test`；含 C01 复合外键、C02 发布不变量并发、C03 状态转换、C04 并发新增/排序 |
| 课程 E2E | **2/2 通过** | 创建课程/分组/章节/发布/归档/恢复、移动端预览、已发布章节禁 autosave、最后章节归档保护 |
| 全量 Playwright E2E | **57/57 通过** | 含文章、认证、CSP、Mermaid、课程与第一阶段全部回归 |
| 应用账户权限检查 | **10/10 通过** | 真实 PostgreSQL，应用账户连接；含跨课程复合外键拒绝 |
| `next build` | **通过** | standalone 构建；仅既有 workspace root / 多 lockfile 警告 |
| 完整 GitHub CI | **12 个执行 job 全部成功，1 个发布 job skipped** | 整改代码提交 `c6d4c59` 的 run [46267815277](https://github.com/q19166039-gif/synapseai/actions/runs/46267815277)；最终 HEAD 的文档提交会由 PR checks 再跑同一 pipeline，以 PR 最新 checks 为准 |

认证 E2E 曾在全量运行中偶发 CSRF 校验失败：用例每次清空全部 Cookie 后重新打开登录页，整套运行时登录页重建 CSRF Cookie 与隐藏字段偶发错位。已把该用例改为只清除会话 Cookie、保留 CSRF 双提交 Cookie；单独 `auth.spec.ts` 12/12，全量 57/57 通过。该修改只影响测试隔离，不改变生产 CSRF 实现。

## 10. 第一阶段回归与生产影响

- 全量 E2E 57/57 覆盖第一阶段认证、文章管理、公开站点、CSP、Mermaid 可读性、搜索与 SEO。
- 独立集成库 67/67 覆盖 P1 数据约束、事务、公开/后台分离与发布状态机。
- 未修改生产数据库、生产容器、Cloudflare Tunnel、Caddy、sing-box、宿主机网络或运维 timer。
- 未合并 PR、未部署、未启动 P2-03。

## 11. 剩余风险与技术债

1. **公开课程学习页未实现**：本批次只完成后台管理与公开查询服务；概念图中的课程目录/学习进度/课后练习属于后续批次。当前没有 `/courses/[slug]` 公开路由，不能把公开查询服务误认为已完成学习页。
2. **课程/章节共用一个 `CourseStatus`**：当前状态集合完全一致；若未来章节需要独立状态（如 `SCHEDULED`），应拆为 `LessonStatus`，避免迁移时耦合。
3. **跨父子一致性已由数据库复合外键保证**：`CourseSection` 的 `(course_id, id)` 复合唯一与 `Lesson` 的 `(course_id, section_id)` 复合外键已落地；应用账户直接跨课程写入返回 `P2003`。
4. **课程 `sortOrder` 无全局唯一约束**：课程列表按 `sortOrder` 排序，但当前没有课程拖拽排序入口；分组/章节位置有唯一约束。新增课程排序功能前应补充唯一性与并发策略。
5. **公开章节路由尚未上线**：章节 slug 已按 `publishedAt` 冻结，但 `/courses/[slug]/lessons/[lessonSlug]` 仍属于后续批次；当前只提供公开查询服务。
6. **排序仅上移/下移**：按方案优先可靠实现，未引入拖拽排序与复杂客户端状态。
7. **无硬删除**：课程、分组、章节均通过归档/恢复管理生命周期；外键 `RESTRICT`。若未来需要清理测试数据，只能通过受控脚本，不开放后台删除。
8. **测试环境差异**：仓库 `.env` 仍指向失效的 `127.0.0.1:5433`；本批次测试使用 `172.22.0.2:5432` 的隔离库。不要把本地 `.env` 直接用于迁移或生产。

## 12. 独立审查入口

建议按以下顺序审查：

1. `prisma/schema.prisma` 与 `prisma/migrations/0003_courses/migration.sql`：字段、唯一约束、CHECK、外键、无 P1 表修改。
2. `src/server/courses/service.ts`：状态机、发布条件、乐观锁、排序事务、跨课程归属校验、公开查询双重过滤。
3. `src/server/courses/actions.ts`：每个动作的 `requireAdminAction + assertCsrf`、错误映射、重定向与 JSON 返回。
4. `src/app/admin/courses/[id]/lessons/[lessonId]/page.tsx` 与 `src/components/admin/lesson-editor.tsx`：编辑器复用、已发布章节显式保存、归档只读、冲突与本地草稿保护。
5. `tests/integration/courses.test.ts`、`tests/unit/course-schemas.test.ts`、`e2e/admin-courses.spec.ts`：覆盖范围与测试数据隔离。
6. `scripts/postgres/roles.sql`、`prisma/roles-check.ts`、`src/server/db/health.ts`：迁移权限与十表健康检查。
7. `docs/DATABASE.md` 与 `docs/ARCHITECTURE.md`：ER、状态机、权限、模块边界是否与实现一致。

## 13. 第一轮审查整改（C01～C04）

本轮只处理审查意见 C01～C04，未开发公开课程页、习题、学习进度、错题本、统计或 AI API，未修改文章编辑器、生产数据库/容器/网络，未启动 P2-03。

### C01 数据库父子归属约束

- `CourseSection` 增加 `@@unique([courseId, id])`，迁移中对应 `course_sections_course_id_id_key`。
- `Lesson.section` 改为复合关系 `(courseId, sectionId) → course_sections(courseId, id)`；迁移中旧 `lessons_section_id_fkey` 替换为 `lessons_course_section_fkey`，保留 `lessons_course_id_fkey` 与 `ON DELETE RESTRICT`。
- 0003 尚未部署生产，因此在本 PR 内修正；`0001_init`、`0002_auth` 未改写。
- `prisma validate`、`prisma generate` 通过；应用账户直接跨课程写入由 `roles-check.ts` 验证被数据库拒绝（`P2003`）。

### C02 发布不变量与父级锁

- `PUBLISHED` 课程必须至少保留一个 `PUBLISHED` 章节；归档最后一个已发布章节会被拒绝，必须先归档课程。
- 课程发布、章节发布/归档/恢复统一先锁课程，固定顺序 `课程 → 分组`，避免发布检查与最后章节归档并发竞争。
- 课程 `ARCHIVED→PUBLISHED` 会重新检查分组数与已发布章节数，不能绕过空课程。
- 真实 PostgreSQL 并发测试覆盖：课程发布 vs 最后章节归档、两个已发布章节同时归档、课程归档后归档最后章节、课程重新发布重新校验。

### C03 状态转换与 slug 冻结

- 所有最终为 `PUBLISHED` 的章节写入（含显式更新）都校验非空标题与正文。
- 章节归档、恢复草稿、直接重新发布只更新状态与版本，不写入正文、标题、摘要、学习目标、预计时间；首次发布草稿允许同时保存正文。
- 课程与章节以 `publishedAt` 冻结 slug；归档、恢复、重新发布均不能绕过。
- 章节编辑器新增“恢复并发布”，归档/恢复按钮在有未保存更改时禁用；页面提示与 `publishedAt` 冻结状态同步。
- 已发布章节仍禁止 autosave。

### C04 新增与排序锁策略

- 分组新增/排序、章节新增/排序均先锁所属课程，再锁所属分组，和 C02 使用一致锁顺序。
- `createLesson` 与 `saveLesson` 新建分支共用 `createLessonRecord` 的排序分配与审计逻辑，不再保留两套实现。
- 保留数据库 `(course_id, sort_order)`、`(section_id, sort_order)` 唯一约束；排序使用 `FOR UPDATE` + 临时位置 + 唯一约束兜底。
- 真实 PostgreSQL 测试覆盖并发新增分组/章节、并发排序、新增与排序交错；允许明确业务冲突，不产生重复位置或数据丢失。

## 14. PR 与 CI

- PR：<https://github.com/q19166039-gif/synapseai/pull/17>
- 整改代码提交 CI：run [46267815277](https://github.com/q19166039-gif/synapseai/actions/runs/46267815277)，12 个执行 job 全部成功，发布 job 按 PR 阶段跳过
- 整改 HEAD：`c6d4c59f30bcded93815ed858279e7fab17e3e2c`；本文档提交后的最终 HEAD 以 PR checks 为准
- 交付状态：**已合并、已部署**

## 15. 合并与生产验收

2026-11-29 ChatGPT 第二轮定向源码审查结论 `PASS` 后，本批次进入正式合并与生产部署：

| 项目 | 结果 |
|---|---|
| 批准 HEAD | `2aef10f1b5ae8d48852d05912218f84001231301` |
| PR #17 | `MERGED`，合并提交 `964bbce9aacff1267053fbcf2943c9d388830099` |
| main CI | run [46270682694](https://github.com/q19166039-gif/synapseai/actions/runs/46270682694)，全部 Job 成功 |
| 生产 app | `sha256:829b49cbd255171eb30b33f5e244350d599857ec7d191728e94dc78b18c94b05` |
| 生产 migrator | `sha256:5a458d8994120d67a1da506c44fea7e08b826e1e3153637bc91ddd825051bbcc` |
| `0003_courses` | `2026-11-29T14:17:04Z` 应用 |
| 验收结论 | `PASS` |

生产课程后台截图见 `production-screenshots/`；完整发布审计链、迁移/权限、健康、备份、回滚 dry-run、隔离测试和剩余风险见：

- [P2-01-02-PRODUCTION-ACCEPTANCE.md](./P2-01-02-PRODUCTION-ACCEPTANCE.md)

</content>
