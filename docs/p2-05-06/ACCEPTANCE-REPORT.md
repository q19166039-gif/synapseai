# P2-05～P2-06 个人学习闭环与课程导入验收报告

- 审查基线：`8dcaf108c5d532c71f6f1f900cf7d4541b7b2bff`
- 分支：`feat/p2-05-06-learning-progress`
- PR：[#20](https://github.com/q19166039-gif/synapseai/pull/20)
- 日期：2026-11-30
- 状态：L01～L04 定向收尾整改完成，等待 ChatGPT 快速复核；PR 保持 OPEN/MERGEABLE，未合并、未部署

## 1. 交付范围

本轮只实现个人学习闭环与课程导入能力，没有开发 AI 内容生成、AI 主观题评分、公众注册、排行榜或高级统计。

已实现：

- 单用户学习模式：复用现有用户、登录、会话与 CSRF。
- 登录用户章节进度：`未开始 / 学习中 / 已完成`。
- 显式“标记本章完成”，阅读不等于完成。
- 不可变答题记录：题干、选项、当次版本、提交答案、标准答案、判题结果、解析、时间与幂等键快照。
- 题面版本校验：旧版本提交返回 `409 VERSION_CONFLICT`，不按新答案错误判定旧题面。
- 幂等键与并发重复提交保护。
- 个人错题本：课程/章节筛选、当次错误快照、累计错误次数、待复习/已订正、归档题保留但禁止重练。
- 个人学习中心 `/learn/me`：继续学习、已学习课程、完成进度、累计答题、首次正确率、重复练习正确率、待复习/已订正、最近记录。
- 可重复执行、可校验的课程导入 CLI：默认 dry-run，显式 `--apply` 才写库；默认创建草稿。
- 0005 向前迁移与数据库角色权限门禁。
- `roles.sql` 目标版本哈希与生产副本一致性门禁。

## 2. 数据模型

迁移：`prisma/migrations/0005_learning_progress/migration.sql`

| 表 | 用途 | 关键约束 |
|---|---|---|
| `learning_progress` | 章节学习状态 | 唯一 `(user_id, lesson_id)`；仅 `IN_PROGRESS/COMPLETED`；`COMPLETED` 必须有 `completed_at` |
| `exercise_attempts` | 不可变答题记录 | 唯一 `(user_id, idempotency_key)`；仅追加；版本必须为正 |
| `wrong_answers` | 错题聚合与订正状态 | 唯一 `(user_id, course_id, lesson_id, exercise_id)`；错误次数必须为正；已订正必须有 `corrected_at`；`last_attempt` 必须是同一用户、课程、章节、习题的答题记录 |

答题记录增加复合唯一键 `(user_id, course_id, lesson_id, exercise_id, id)`，供 `wrong_answers.last_attempt` 做复合归属校验。答题记录同时保存：

- 用户、课程、章节、习题 ID
- `exercise_version`
- 题干与选项快照
- 用户提交答案
- 当次标准答案与解析快照
- 判题结果、提交时间
- 幂等键与请求摘要

历史快照在事务内与判题使用同一习题版本生成；管理员后续改题不会重写既有记录。

0005 已在临时 PostgreSQL 上执行：

- `0001`～`0005` 全部成功应用；
- `prisma migrate diff --from-config-datasource --to-schema` 返回 `-- This is an empty migration.`；
- 复合 FK 使用 PostgreSQL `ON DELETE SET NULL ("last_attempt_id")`，只清空最后答题引用，不把用户/课程/章节/习题归属列置空；
- 基线应用 `8dcaf10` 在新 schema 上通过学习闭环 E2E 4/4，证明旧应用路径仍兼容。

## 3. 学习与答题行为

### 匿名

- 可阅读已发布课程与章节。
- 可即时答题并查看解析。
- 不写 `exercise_attempts`、`wrong_answers` 或 `learning_progress`。

### 登录用户

- 阅读章节只写 `IN_PROGRESS + lastViewedAt`。
- 点击“标记本章完成”才写 `COMPLETED`。
- 重复完成保留第一次 `completedAt`。
- 答题由服务端判题并原子写入答题记录与错题状态。
- 相同幂等键重试返回同一记录；同键不同答案被拒绝。
- 答对只把错题标记为 `CORRECTED`，不删除历史错误记录，也不覆盖“当次错误答案”。

### 课程进度

- 只统计当前已发布章节。
- 课程新增已发布章节后，完成比例按新分母重算。
- 已完成章节的历史记录保留。

## 4. 权限边界

### 用户数据

- 学习记录、答题记录、错题均以当前登录用户 ID 为归属。
- 查询与写入服务均只接受当前会话用户 ID，不信任客户端提交的用户 ID、分数或正确率。
- 个人学习页面要求登录，但不要求 ADMIN 角色。
- 登录后跳转只允许站内 `/learn`、`/learn/*`、`/admin*`，其他目标回落 `/admin`。

### 页面缓存

- `/learn/me`、`/learn/me/wrong-answers` 使用 `force-dynamic` 与 `noindex`。
- 中间件继续对 HTML 页面下发 `Cache-Control: no-store`。
- 浏览器验收确认个人学习页面响应头包含 `no-store`。

### 数据库角色

`scripts/postgres/roles.sql`：

| 表 | `synapseai_app` 权限 |
|---|---|
| `learning_progress` | `SELECT, INSERT, UPDATE`，禁止 `DELETE` |
| `wrong_answers` | `SELECT, INSERT, UPDATE`，禁止 `DELETE` |
| `exercise_attempts` | `SELECT, INSERT`，禁止 `UPDATE/DELETE` |
| 既有业务表 | 权限不扩大 |
| `audit_logs` | 仅 `SELECT, INSERT` |

`scripts/assert-db-roles.sh` 在迁移与补授权之后、应用启动之前强制断言上述边界；失败即部署失败。

`scripts/deploy.sh` 在生产部署前：

1. 静态检查 `roles.sql` 已包含三张新表；
2. 用发布清单中的 `rolesSqlSha256` 与部署副本逐字节比较；
3. 迁移后重新执行幂等授权；
4. 调用权限断言脚本，失败不宣告部署成功。

## 5. 课程导入格式

完整说明见 `docs/p2-05-06/COURSE-IMPORT-FORMAT.md`。

命令：

```bash
corepack pnpm course:import --manifest path/to/course.json
corepack pnpm course:import --manifest path/to/course.json --apply
```

默认 dry-run；只有 `--apply` 写库。导入默认创建 `DRAFT` 课程、章节与习题，不自动发布。

课程包指纹 `packageHash` 覆盖规范化清单（含内容 ID 派生字段与规范化 `contentFile`）及全部 Markdown 正文；正文按相对路径排序后纳入 SHA-256。重复导入状态：

- `duplicate`：结构 ID 与数据库内容完全一致，零写入。
- `content-changed`：结构一致但正文/答案等数据库内容不同，零写入、不覆盖。
- `INCONSISTENT`：分组、章节、关联、习题或选项 ID 集合有缺失/多出，拒绝导入。

正文路径除拒绝 `..`、绝对路径和反斜杠外，还会比较内容根目录与文件的 `realpath`，符号链接逃逸直接报 `INVALID_CONTENT`。

隔离样例：`tests/fixtures/course-import/sample-v1/course.json`

- 2 分组、3 章节、4 习题、6 选项、4 关联
- 覆盖单选、判断、多选、填空
- 样例只用于测试，未导入生产

## 6. 测试结果

| 项目 | 结果 | 说明 |
|---|---|---|
| `typecheck` | 通过 | `tsc --noEmit` |
| `lint` | 通过 | `eslint .` |
| 单元测试 | **140/140** | 新增包指纹正文变化、符号链接逃逸 |
| 真实 PostgreSQL 集成测试 | **120/120** | 含 L01 并发 3 项、L02 并发 1 项、L03 3 项、L04 复合归属 1 项 |
| `build` | 通过 | production build |
| Playwright 全量 E2E | **68/68** | Chromium + 真实 PostgreSQL |
| 基线应用兼容 | 通过 | `8dcaf10` 学习闭环 E2E 4/4 |
| 0005 迁移/schema | 通过 | 全新库应用 0001～0005，migrate diff 为空迁移 |
| 数据库角色门禁 | 通过 | migrator 迁移、app CRUD、越权拒绝 16/16 |
| 导入 CLI dry-run | 通过 | 样例统计、`packageHash` 与零写入 |

新增集成覆盖：

- 匿名答题不写记录
- 登录答题快照与错题
- 相同幂等键重放与不同答案冲突
- 并发重复请求只产生一条记录
- 跨用户学习数据隔离
- 改题后历史快照不变
- 旧题面版本冲突
- 归档题目历史保留、禁止提交
- 错题订正与历史保留
- 阅读/完成状态与课程进度重算
- 个人中心首次/重复正确率
- 导入 dry-run、重复导入、slug 冲突、失败回滚
- 导入正文变化、题目答案变化、结构增删、符号链接逃逸
- 同一错题聚合不同幂等键并发、正确/错误并发
- 并发完成章节首次 `completedAt` 不变
- 错题 `lastAttempt` 跨用户/跨章节/跨习题被复合外键拒绝

## 7. 学习流程截图

- 登录答题已保存：`docs/p2-05-06/screenshots/lesson-answer-saved-light.png`
- 显式完成章节：`docs/p2-05-06/screenshots/lesson-completed-light.png`
- 个人学习中心：`docs/p2-05-06/screenshots/learn-me-light.png`
- 错题本待复习：`docs/p2-05-06/screenshots/wrong-answers-pending-light.png`
- 错题本已订正：`docs/p2-05-06/screenshots/wrong-answers-corrected-light.png`

## 8. 停止条件

- 只创建一个功能 PR。
- 等待 ChatGPT 审查，不自行合并、不部署。
- 不启动下一批。
- 正式教材由 ChatGPT 单独整理和审核。
- 测试样例禁止导入生产。
- 不修改 Cloudflare、Tunnel、Caddy、sing-box 或宿主机网络。

## 9. L01～L04 收尾整改证据

### L01 错题聚合并发一致性

- `src/server/learning/attempts.ts` 在同一数据库事务内，对 `${userId}:${courseId}:${lessonId}:${exerciseId}` 取 `pg_advisory_xact_lock(hashtextextended(..., 0))`，不同幂等键的同一错题请求串行执行。
- 时间戳在取得串行锁后生成，`lastAttemptAt` 与处理顺序一致。
- 答题记录、错误次数、`lastAttemptId`、`PENDING/CORRECTED` 在同一事务内原子更新。
- 错误提交 upsert 增加 `wrongCount`；正确提交只把已有错题标记 `CORRECTED`，保留最后一次错误快照。
- 幂等重放在进入事务前返回，不重复累计错误次数；未引入 Redis 或新基础设施。
- 真实 PostgreSQL 覆盖：相同幂等键错误并发、不同幂等键错误并发、正确/错误并发。

### L02 首次完成时间

- `completeLesson` 改为单条 `INSERT ... ON CONFLICT (user_id, lesson_id) DO UPDATE SET completed_at = COALESCE(learning_progress.completed_at, EXCLUDED.completed_at)`。
- 并发完成只保留第一次 `completedAt`，后续请求仅更新 `lastViewedAt`。
- 真实 PostgreSQL 6 路并发完成章节回归：所有返回同一 `completedAt`，延迟后再次完成仍不覆盖。

### L03 课程导入内容校验

- 包指纹 `packageHash` 覆盖规范化清单与全部 Markdown 正文；正文按路径排序后纳入 SHA-256。
- 状态明确区分 `duplicate`、`content-changed`、`INCONSISTENT`；所有已存在课程路径零写入，不覆盖后台编辑。
- 结构校验比较 ID 集合，而不是只比较数量。
- 正文 `realpath` 校验拒绝符号链接逃逸内容根目录。
- 覆盖：相同教材包重复导入零写入、正文变化识别、题目答案变化识别、结构增删识别、slug 冲突拒绝、失败回滚、符号链接拒绝。
- 未开发课程同步或自动更新系统。

### L04 错题历史归属约束

- `exercise_attempts` 增加复合唯一键 `(user_id, course_id, lesson_id, exercise_id, id)`。
- `wrong_answers.last_attempt` 改为同字段复合外键，指向同一用户、课程、章节、习题的答题记录。
- 0005 使用 `ON DELETE SET NULL ("last_attempt_id")`，历史快照不可变，现有最小权限不变。
- 真实 PostgreSQL 验证跨用户、跨章节、跨习题关联均被 `P2003` 拒绝。
- 0001～0004 未修改；因 0005 尚未生产应用，本轮仅修订 0005 与 Prisma schema。

## 10. 最终门禁与交付状态

- 功能分支：`feat/p2-05-06-learning-progress`
- 功能 PR：https://github.com/q19166039-gif/synapseai/pull/20
- 审查基线：`8dcaf108c5d532c71f6f1f900cf7d4541b7b2bff`
- 本轮只提交一轮整改；最终 HEAD、完整 CI 运行与四项证据以 PR #20 最新提交和 Actions 页面为准
- 0005 在全新 PostgreSQL 库应用成功，`prisma migrate diff` 输出空迁移
- `roles.sql` 已通过新建库 → migrator 迁移 → 幂等补授权 → app 真实 CRUD/越权门禁；`rolesSqlSha256=d0c9cfee1e3ccbfed7d3a71f749769c70d98dcb7e9c2cef13cf327dd508cf7aa`
- E2E 首次 CI 失败原因：测试夹具用应用账户删除学习表，被 `roles.sql` 正确拒绝；已改为测试夹具用独立管理员连接清理，应用运行时仍保持最小权限
- PR 保持 OPEN/MERGEABLE；未合并、未部署、未启动 P2-07
