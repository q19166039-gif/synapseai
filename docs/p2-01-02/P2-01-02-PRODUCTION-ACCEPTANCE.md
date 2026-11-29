# SynapseAI 2.0 · P2-01～P2-02 正式生产验收报告

- **结论**：`PASS`
- **验收时间**：2026-11-29 22:24–22:50（北京时间，UTC+8）
- **生产域名**：`https://blog.synapseai.dpdns.org`
- **生产服务器**：大阪 `oracle-129`，`129.225.142.141`，Ubuntu `aarch64`
- **本批次范围**：课程基础数据模型、后台课程管理、分组/章节编辑器
- **范围外**：公开课程学习页、习题、学习进度、学习统计、AI API、P2-03

---

## 1. 合并门禁与 main 发布

### 1.1 PR #17

| 项目 | 值 |
|---|---|
| PR | [q19166039-gif/synapseai#17](https://github.com/q19166039-gif/synapseai/pull/17) |
| 批准 HEAD | `2aef10f1b5ae8d48852d05912218f84001231301` |
| 合并前 headRefOid | `2aef10f1b5ae8d48852d05912218f84001231301`（一致） |
| 合并时间 | `2026-11-29T14:03:02Z` |
| 合并提交 | `964bbce9aacff1267053fbcf2943c9d388830099` |
| 状态 | `MERGED`，merge commit 为 `Merge pull request #17` |

PR 阶段最终 CI：[run 46268621204](https://github.com/q19166039-gif/synapseai/actions/runs/46268621204)，12 个执行 Job 全部成功，`Publish ARM64 Image` 按 PR 阶段设计 skipped。

### 1.2 main CI 与镜像发布

| 项目 | 值 |
|---|---|
| main commit | `964bbce9aacff1267053fbcf2943c9d388830099` |
| main CI | [run 46270682694](https://github.com/q19166039-gif/synapseai/actions/runs/46270682694) |
| CI 结论 | `success`，12 个执行 Job + `Publish ARM64 Image` 全部成功 |
| Release manifest artifact | `release-manifest-964bbce9aacff1267053fbcf2943c9d388830099` |
| artifact 原始 SHA256 | `ae0bae7bdfa718dcd2690dfb94a2d8ff9fff9133bbd3862d37cefa9c104a1ead` |

发布 manifest 内容：

```json
{
  "commit": "964bbce9aacff1267053fbcf2943c9d388830099",
  "appImage": "ghcr.io/q19166039-gif/synapseai:964bbce9aacff1267053fbcf2943c9d388830099",
  "appDigest": "sha256:829b49cbd255171eb30b33f5e244350d599857ec7d191728e94dc78b18c94b05",
  "migrateImage": "ghcr.io/q19166039-gif/synapseai:964bbce9aacff1267053fbcf2943c9d388830099-migrate",
  "migrateDigest": "sha256:5a458d8994120d67a1da506c44fea7e08b826e1e3153637bc91ddd825051bbcc",
  "ciRunUrl": "https://github.com/q19166039-gif/synapseai/actions/runs/46270682694"
}
```

生产归档 manifest：

- 路径：`/opt/synapseai/state/manifests/release-manifest-964bbce9aacff1267053fbcf2943c9d388830099.json`
- SHA256：`68be5ceef04f7f6e8a96b1a36498215485ec4d86fcb8e126a95e2e982ea31b97`
- 差异说明：部署脚本对键顺序做了规范化；`commit`、`appDigest`、`migrateDigest`、`ciRunUrl` 与 artifact 完全一致。

### 1.3 正式镜像

| 镜像 | 完整 digest | 架构 | revision label |
|---|---|---|---|
| app | `sha256:829b49cbd255171eb30b33f5e244350d599857ec7d191728e94dc78b18c94b05` | `linux/arm64` | `964bbce9aacff1267053fbcf2943c9d388830099` |
| migrator | `sha256:5a458d8994120d67a1da506c44fea7e08b826e1e3153637bc91ddd825051bbcc` | `linux/arm64` | `964bbce9aacff1267053fbcf2943c9d388830099` |

运行容器实际镜像 ID 与目标 app digest 一致；未使用 `latest`、可变 tag、`DEPLOY_TEST_MODE` 或其他 CI 镜像。

---

## 2. 部署前基线与备份

### 2.1 部署前正式基线

| 项目 | 值 |
|---|---|
| 上一版本 commit | `2b7c31ca4ae66e3e1231ef7522aa99eb32309358`（P1-FINAL） |
| app digest | `sha256:93ed850f1e6b76e182472f860bde973411771931f0533225db8a6f2a98fa07fb` |
| migrate digest | `sha256:02c348470535d51096acb90ffce015d4f250cf48d84b52bacf536ebeff7a7f37` |
| 部署前状态 | `SUCCESS / completed`，旧容器 healthy |

### 2.2 部署前备份

| 项目 | 值 |
|---|---|
| 备份目录 | `/opt/synapseai/backups/20261129T141652Z` |
| 类型 | `predeploy` |
| 完成时间 | `2026-11-29T14:16:53Z` |
| `status.json` | `lastAttemptStatus=success`，`lastError=null` |
| `SHA256SUMS` | `config.list.txt`、`config.tar.gz`、`db.dump`、`db.restore-list.txt`、`volumes.tar.gz` 全部 `OK` |
| 数据库备份可解析性 | `pg_restore --list` 成功，79 行对象目录 |
| 配置/卷 | `gzip -t` 通过 |

部署脚本强制生产备份，`--skip-backup` 未使用。

---

## 3. 0003_courses 迁移

### 3.1 迁移执行

| 项目 | 值 |
|---|---|
| 执行方式 | 正式 migrator 镜像内 `prisma migrate deploy` |
| 迁移开始 | `2026-11-29T14:16:52Z` |
| 0003 完成时间 | `2026-11-29T14:17:04Z` |
| `applied_steps_count` | `1` |
| 历史迁移 | `0001_init`、`0002_auth` 未重放、未修改 |

迁移校验和与仓库文件逐项一致：

| 迁移 | 仓库 SHA256 | 生产记录 SHA256 |
|---|---|---|
| `0001_init` | `632372055ed79e2d06f8e24682d6b41f980570ba10273aba6ce7066637c39279` | 同左 |
| `0002_auth` | `2e226bfda69d27559ae681b4bf64ba9f573a6c7d30b837f09df2877a8510e177` | 同左 |
| `0003_courses` | `3d0fbd6c61d0feebf5f7a32d5ef37b5880a304addeb74bfb4c6c3274a2b44807` | 同左 |

### 3.2 表与约束

生产新增表：

- `courses`
- `course_sections`
- `lessons`

约束核对：

```text
course_sections_course_id_id_key
  UNIQUE (course_id, id)

lessons_course_section_fkey
  FOREIGN KEY (course_id, section_id)
  REFERENCES course_sections(course_id, id)
  ON UPDATE CASCADE ON DELETE RESTRICT

lessons_course_id_fkey
  FOREIGN KEY (course_id) REFERENCES courses(id)
  ON UPDATE CASCADE ON DELETE RESTRICT
```

`course_sections_course_id_sort_order_key`、`lessons_section_id_sort_order_key` 均存在。

### 3.3 权限边界

| 对象 | `synapseai_app` 权限 |
|---|---|
| `courses` | `SELECT, INSERT, UPDATE, DELETE` |
| `course_sections` | `SELECT, INSERT, UPDATE, DELETE` |
| `lessons` | `SELECT, INSERT, UPDATE, DELETE` |
| `audit_logs` | 仅 `SELECT, INSERT`；`UPDATE`、`DELETE`、`TRUNCATE` 均拒绝 |
| `_prisma_migrations` | 无任何权限（`SELECT` 为 false） |
| `public` schema | `USAGE=true`，`CREATE=false` |
| 课程三表 `TRUNCATE` | false |

课程三表所有者为 `synapseai_migrator`。未使用 `db push`、`reset` 或生产数据清理。

### 3.4 生产数据

```text
courses=0, course_sections=0, lessons=0, posts=1
```

未向生产库注入任何测试课程、分组或章节。后台课程列表为空是预期状态。

---

## 4. 正式部署

| 项目 | 值 |
|---|---|
| 部署入口 | `/opt/synapseai/scripts/deploy.sh` + 完整 manifest |
| 部署开始 | `2026-11-29T14:16:52Z` |
| 迁移阶段 | `14:16:53Z` |
| 启动应用 | `14:17:04Z` |
| 验收通过 | `2026-11-29T14:17:12Z` |
| deploy-state | `SUCCESS / completed / migration=applied`，`appIsTarget=true` |
| 发布事务残留 | 无 `state-commit.json` |
| 部署锁 | `lslocks` 无 SynapseAI 锁；无 deploy/rollback/recover 进程 |

`deploy-history.log` 记录：

```text
2026-11-29T14:16:52Z PENDING validate 开始校验镜像与门禁
2026-11-29T14:16:53Z MIGRATING migrating 执行数据库迁移：sha256:5a458d89...
2026-11-29T14:17:04Z STARTING starting 启动应用容器：sha256:829b49cb...
2026-11-29T14:17:11Z VERIFYING verifying 等待 healthz 与 readyz
2026-11-29T14:17:12Z SUCCESS completed 部署成功
```

---

## 5. 生产功能与安全验收

### 5.1 容器与服务

| 检查 | 结果 |
|---|---|
| app 容器 | `healthy`，连续健康检查 ExitCode 0 |
| PostgreSQL | `pg_isready` 接受连接，容器 `healthy` |
| Caddy | 运行中；`caddy validate` 返回 `Valid configuration` |
| app 内部 `/api/healthz` | `200`，`status=ok` |
| app 内部 `/api/readyz` | `200`，`database.ok=true`、`schemaReady=true`、`latencyMs=3` |
| Caddy 内部 `/api/healthz` | `200` |
| Caddy 内部 `/api/readyz` | `404`（按设计屏蔽） |
| 公网 `/api/healthz`、`/api/readyz`、`/healthz`、`/readyz` | 全部 `404` |
| 公网首页 | `200`，标题 `SynapseAI 2.0` |
| CSP | `Content-Security-Policy` enforce；无 report-only |
| HSTS / nosniff | 存在 |
| RSS | `200`，合法 RSS |
| 静态 CSS | `200` |

### 5.2 后台验收

使用正式管理员 `admin@synapseai.dpdns.org` 从公网 HTTPS 验收，密码仅从服务器 600 文件读取，未写入仓库或日志。

| 检查 | 结果 |
|---|---|
| 未登录 `/admin` | `307 → /login?next=/admin` |
| 管理员登录 | 成功进入 `/admin` |
| 管理员退出 | 成功返回 `/login` |
| 文章管理 | `/admin/posts` 200；文章编辑页 200 |
| 课程管理 | `/admin/courses` 200，显示“课程管理”与真实统计 |
| 课程创建入口 | `/admin/courses/new` 200 |
| 课程空状态 | 显示 0 门课程，人数/分组/章节为 0 |
| Markdown 实时预览 | 正常 |
| KaTeX | 浅色 2 个公式节点；深色 2 个 |
| Mermaid | 浅色 SVG 1 个；深色 SVG 1 个；主题切换后重新渲染 |
| 深色主题 | `html.dark`，课程页与编辑器截图正常 |

生产截图：

- `production-screenshots/course-admin-light.png`
- `production-screenshots/course-admin-dark.png`
- `production-screenshots/course-new-light.png`
- `production-screenshots/admin-dashboard-light.png`
- `production-screenshots/posts-admin-light.png`
- `production-screenshots/post-editor-render-light.png`
- `production-screenshots/post-editor-render-dark.png`

![生产后台课程管理（浅色）](./production-screenshots/course-admin-light.png)

![生产后台课程管理（深色）](./production-screenshots/course-admin-dark.png)

![生产后台新建课程](./production-screenshots/course-new-light.png)

![生产后台仪表盘](./production-screenshots/admin-dashboard-light.png)

![生产 Markdown / KaTeX / Mermaid 预览（浅色）](./production-screenshots/post-editor-render-light.png)

![生产 Markdown / KaTeX / Mermaid 预览（深色）](./production-screenshots/post-editor-render-dark.png)

### 5.3 网络与外部路径

- 验收期间从 Kali 侧访问公网存在间歇性高延迟/超时（个别请求 15 秒无响应），但同时间段生产容器、Caddy、app 无 5xx，服务器监控 `public_https` 为 `200`。
- 该现象判定为非阻断外部链路/Cloudflare 边缘波动，已列入剩余风险，不修改 Tunnel 或网络配置。
- Cloudflare 自动注入的 `email-decode.min.js` 被 CSP `script-src 'self' ... 'strict-dynamic'` 阻止，属预期安全行为；不影响页面功能。

---

## 6. 隔离环境课程生命周期测试

测试库：`synapseai_integration_test`（真实 PostgreSQL，独立于生产）。

| 项目 | 结果 |
|---|---|
| 完整集成测试 | **76/76 通过**（5 个文件） |
| 课程测试 | **16/16 通过** |
| 应用账户权限检查 | **10/10 通过** |

课程测试覆盖：

- 创建课程、分组、章节与真实统计
- 课程/章节 slug 唯一性
- 课程状态机与重新发布校验
- 已发布课程归档最后章节 `CONFLICT`
- 课程归档后归档最后章节
- 乐观锁与版本冲突
- 并发新增分组/章节
- 并发排序、新增与排序交错
- 跨课程非法写入：数据库复合外键 `P2003`，服务层 `NOT_FOUND`
- 公开查询隔离与审计

权限检查覆盖：

- 业务表 CRUD 与事务
- 跨课程章节关联被数据库拒绝 `P2003`
- `audit_logs` 可追加、不可 UPDATE/DELETE/TRUNCATE
- `_prisma_migrations` 不可读
- 无 DDL 权限

生产库未执行这些写入测试。

---

## 7. 运维、备份与回滚

### 7.1 监控

`synapseai-monitor.service` 最近一次 `2026-11-29T14:40:14Z`：**10 项全部通过**，`status=ok`，`failures=[]`。

包含：`app_health`、`database_readiness`、`cloudflared`、`public_https`、`public_rss`、磁盘 23%、内存 8%、备份、Docker 日志轮转、journal 496.1M。

### 7.2 Timer

| Timer | 状态 | 最近/下次 |
|---|---|---|
| `synapseai-backup.timer` | active | 最近 `2026-11-29T03:20:58Z`，下次 `2026-11-30T03:24:13Z` |
| `synapseai-monitor.timer` | active | 每 5 分钟，最近 `2026-11-29T14:40:13Z` |

### 7.3 备份保留

- 部署前备份：`20261129T141652Z`，SHA256 全通过，`pg_restore --list` 可解析
- 最近每日备份：`20261129T032058Z`
- 周备份：`backups/weekly/20261129T050102Z`，SHA256 全通过，`pg_restore --list` 可解析
- 旧版本 app/migrator 镜像均保留，可被 `rollback.sh` 引用

### 7.4 回滚 dry-run

命令：

```bash
cd /opt/synapseai && ./scripts/rollback.sh --dry-run
```

结果：

- `ci-run-ok`
- `manifest-artifact-ok`
- 目标 P1-FINAL manifest 校验通过
- 目标版本 migrator `migrate status` schema 兼容检查通过
- 输出 `dry-run：校验通过，未做任何变更`
- 未执行真实回滚，未改数据库结构或数据

---

## 8. 发布审计链

```text
批准 HEAD 2aef10f
  → PR #17 MERGED
  → merge commit 964bbce
  → main CI 46270682694（全绿）
  → release-manifest-964bbce...（app/migrate digest）
  → app digest sha256:829b49cb...
  → migrate digest sha256:5a458d89...
  → 0003_courses applied（checksum 3d0fbd6c...）
  → deploy-state SUCCESS（appIsTarget=true）
  → app 容器运行镜像 ID = 目标 digest
  → 回滚 previous = P1-FINAL 2b7c31ca...
```

生产状态文件：

- `state/release.json`：current 为 964bbce；previous 为 2b7c31ca
- `state/images.env`：当前 app/migrate 完整 digest
- `state/deploy-state.json`：`SUCCESS / completed / migration=applied`
- `state/deploy-history.log`：完整阶段记录
- `state/manifests/release-manifest-964bbce9...json`：SHA256 `68be5cee...`

---

## 9. 剩余非阻断风险

1. **公网外部链路间歇延迟**：验收期间从 Kali 侧观察到偶发 15 秒超时；服务器侧 `public_https`、Caddy、app 与监控均正常，未发现应用 5xx。建议继续由 5 分钟监控观察，不调整 Tunnel/网络。
2. **Cloudflare 注入脚本被 CSP 阻止**：`email-decode.min.js` 被 `strict-dynamic` CSP 拒绝，控制台出现告警；不影响功能与安全边界。
3. **公开课程页未上线**：本批次仅完成数据模型与后台管理，公开学习页、习题、进度、统计留待后续批次。
4. **生产课程数据为空**：未注入测试课程；后台空状态为本批次预期结果。
5. **单管理员角色**：仍无 MFA、细粒度 RBAC，属既有系统边界。

---

## 10. 最新生产基线

| 项目 | 值 |
|---|---|
| 生产 commit | `964bbce9aacff1267053fbcf2943c9d388830099` |
| app digest | `sha256:829b49cbd255171eb30b33f5e244350d599857ec7d191728e94dc78b18c94b05` |
| migrator digest | `sha256:5a458d8994120d67a1da506c44fea7e08b826e1e3153637bc91ddd825051bbcc` |
| main CI | `https://github.com/q19166039-gif/synapseai/actions/runs/46270682694` |
| 部署时间 | `2026-11-29T14:17:12Z` |
| 迁移 | `0003_courses` 已应用 |
| 回滚基线 | `2b7c31ca...` / app `93ed850f...` / migrate `02c34847...` |
| 结论 | `PASS / FROZEN`（等待 ChatGPT 确认） |

本轮未修改生产数据库结构以外的业务数据、未修改 Tunnel、sing-box、网络、防火墙或宿主机配置，未重启宿主机，未执行真实回滚，未启动 P2-03。
</content>
