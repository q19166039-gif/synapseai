# 架构说明

## 分层

```
Cloudflare（公网 HTTPS / 隧道）
        │  tunnel → 127.0.0.1:8000
        ▼
Caddy（容器 caddy，仅 HTTP 回源，auto_https off）
        │  http://app:3000
        ▼
Next.js（容器 app，standalone 输出，非 root，未发布宿主机端口）
        │  postgres:5432（容器网络内）
        ▼
PostgreSQL 17（容器 postgres，数据卷 pgdata，未发布宿主机端口）
```

## 模块边界

| 域 | 职责 |
|---|---|
| `app/` | 页面、路由、Server Actions/Route Handlers，只做编排与渲染 |
| `components/` | 展示组件与交互控件，不含复杂业务逻辑 |
| `lib/` | 纯函数：CSP、RSS、Markdown、SEO、校验 |
| `server/` | 认证、会话、限流、审计、数据库访问、课程服务 |
| `server/courses/` | 课程数据访问、状态机、乐观锁、排序、审计、公开查询 |
| `server/db/` | Prisma 查询与公开可见性过滤 |
| `prisma/` | schema、迁移、seed、ARM64 检查 |
| `scripts/` | 部署、回滚、备份、恢复、监控、Caddy 测试 |

规则：UI 不承担复杂业务逻辑；所有外部输入服务端校验；后台写操作必须会话 + CSRF + 同源；公开读取只查 PUBLISHED 且已到发布时间。

## 课程模块（P2-01/02）

课程功能是单体应用内的独立业务模块，不引入微服务、Redis、消息队列或独立课程服务器。

```text
admin 页面 / 后台 Server Action
        │  requireAdminPage / requireAdminAction + CSRF + 同源
        ▼
server/courses/actions.ts  ← 参数校验、错误映射、重定向
        ▼
server/courses/service.ts  ← 事务、状态机、乐观锁、排序、审计
        ▼
Prisma（courses / course_sections / lessons）+ PostgreSQL
```

- 数据模型：`Course` 1:N `CourseSection` 1:N `Lesson`；`CourseSection` 有 `(courseId, id)` 复合唯一，`Lesson` 以 `(courseId, sectionId)` 复合外键指向 `course_sections(courseId, id)`，数据库层保证分组属于同一课程。
- 状态：课程与章节共用 `CourseStatus = DRAFT | PUBLISHED | ARCHIVED`；`PUBLISHED` 课程必须至少保留一个 `PUBLISHED` 章节；归档课程不会级联修改章节状态，公开查询同时检查两级状态。
- 冻结：课程与章节首次发布后以 `publishedAt` 冻结 slug；归档、恢复草稿、重新发布均不能绕过。
- 并发：所有课程/分组/章节写事务按 `courses → course_sections → lessons` 固定顺序加锁；课程发布、最后章节归档、新增与排序共享课程级父锁。正式更新使用 `id + expectedVersion` 原子更新；排序事务使用 `FOR UPDATE` + 临时位置交换 + 唯一约束。
- 复用：章节内容复用现有 Markdown 安全渲染、Shiki、KaTeX、Mermaid 与编辑器组件，没有第二套渲染管线。
- 公开查询：`getPublicCourseBySlug` / `getPublicLessonBySlug` 已实现且只返回已发布内容；**本批次没有新增公开课程/章节页面路由**，公开学习页留给后续批次。
- 权限：应用账户仅获得课程三表 DML；`audit_logs` 仍只读/插入；迁移表无权限；健康检查按十张业务表判断 schema 就绪。

详细设计、状态机、ER 与测试证据见 `docs/p2-01-02/README.md`。

## 运行形态

- 应用：`node server.js`（Next standalone），监听 `0.0.0.0:3000`
- 健康检查：`GET /api/healthz`（存活），`GET /api/readyz`（真实查询 + schema 就绪，仅容器内直连）
- 公网：Cloudflare Tunnel → Caddy `:8000` → app:3000
- 镜像：`ghcr.io/q19166039-gif/synapseai:<commit-sha>`，架构 `linux/arm64`
- 发布审计：CI artifact `release-manifest-<commit>` + `state/manifests/`，详见 `docs/p1-10-12/RELEASE-AUDIT.md`
