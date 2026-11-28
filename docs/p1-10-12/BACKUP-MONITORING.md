# 备份、恢复与轻量监控

## 备份

`scripts/backup.sh` 支持：

```bash
./scripts/backup.sh            # predeploy（部署前）
./scripts/backup.sh --daily    # 每日
./scripts/backup.sh --weekly   # 每周
```

脚本与 `deploy.sh` 共用 `ENV_FILE` / `STATE_DIR` / `COMPOSE_FILE`；默认分别为 `.env` / `state` / `compose.prod.yaml`。

### 并发与提交

- daily / weekly / predeploy 共用 `BACKUP_LOCK`，默认 `backups/.backup.lock`。
- `flock -w ${BACKUP_LOCK_TIMEOUT:-300}` 等待；锁必须是普通文件、所有者当前 uid、权限 600。
- 拿到锁后才分配时间戳；同秒冲突追加 `-01` / `-02`，轮转正则接受该后缀。
- 先写 `backups/.tmp-<stamp>.XXXXXX`，完成 dump、配置归档和 `SHA256SUMS` 自校验后，才 `mv` 为正式 `<stamp>/`。
- 任何失败 trap 删除临时目录，不创建半成品正式备份；提交后校验失败也会删除该正式目录，避免留下无效备份。

产物：

- `db.dump`：`pg_dump -Fc`，600
- `db.restore-list.txt`：容器内 `pg_restore -l` 解析结果；正常库要求含 `TABLE DATA`，空库需确认业务表计数为 0
- `config.tar.gz`：`ENV_FILE`、Caddyfile、compose、release/state/images/history、`STATE_DIR/manifests`
- `SHA256SUMS`：自校验
- 可选 `volumes.tar.gz`

### 状态

`backups/status.json` 区分：

- `lastAttemptAt` / `lastAttemptKind` / `lastAttemptPath`：最近一次尝试（无论成功失败）
- `lastAttemptStatus` / `inProgress`：`running` / `success` / `failure`，进程被 SIGKILL 或磁盘写满导致 failure 无法落盘时用于识别残留尝试
- `lastSuccessAt` / `lastSuccessPath`：最近一次成功
- `lastFailureAt` / `lastError`：最近一次失败

备份开始即写 `running` 心跳；成功/失败会清除。失败不会覆盖 `lastSuccessAt` / `lastSuccessPath`。失败日志写入 `backups/failures/<stamp>-<pid>.log`。目录 700，文件 600；不打印凭据内容。

**状态所有权（R06）**：只有成功取得 `BACKUP_LOCK` 并开始当前备份的进程可以更新共享 `status.json`。未取得锁的进程（包括锁等待超时）只写自己的 `failures/unknown-<pid>.log`，不会把持锁进程刚写的 `inProgress=true` 改成失败。实现上以 `LOCK_HELD=1` 作为更新共享状态的前置条件。

### 保留

- 每日保留 `BACKUP_KEEP_DAILY`（默认 7）份。
- 只有包含 `db.dump`、`SHA256SUMS` 且 `sha256sum -c` 通过的目录才参与轮转；未完成/损坏目录跳过。
- 失败备份不参与轮转，不会挤掉最后有效备份。
- 周日 daily 用硬链接生成 `weekly/<stamp>`，保留 `BACKUP_KEEP_WEEKLY`（默认 4）份。
- 清理只匹配 `YYYYMMDDTHHMMSSZ(-NN)` 目录，不碰 `weekly/`、`drill/`。

### 故障注入

```bash
BACKUP_FAIL_INJECT=dump|config|before-commit ./scripts/backup.sh --daily
```

分别模拟 dump 后、配置归档后、提交前失败，用于验证失败状态、临时目录清理和保留策略。

## 恢复

```bash
RESTORE_AUTHORIZED=1 DEPLOY_ENV=test \
  ./scripts/restore.sh <backup-dir> --yes-confirm \
  --target <实际 POSTGRES_DB> --target-class isolated
```

门禁：

1. `RESTORE_AUTHORIZED=1` + `--yes-confirm` + 显式 `--target`。
2. 读取 compose 容器实际 `POSTGRES_DB`，必须与 `--target` 完全一致。
3. 隔离不能只靠 `DEPLOY_ENV=test` 或 `--target-class isolated` 声明。脚本读取实际 Compose 项目、postgres 容器标签、`com.docker.compose.project.working_dir` 与 `/var/lib/postgresql/data` 的命名卷，要求：
   - 项目、容器、工作目录均不等于生产身份 `synapseai` / `synapseai-postgres-1` / `/opt/synapseai`；
   - 持久卷必须是命名卷，卷名不等于 `synapseai_pgdata`，且卷的 `com.docker.compose.project` 标签与容器项目一致；
   - 目标库不等于生产库名 `synapseai`。
4. 任一条件无法满足时，`isolated` 自动回落为 `production` 门禁；`DEPLOY_ENV=production` 也不采纳 `isolated`。本地演练仍需显式 `DEPLOY_ENV=test`。
5. production 额外要求 `RESTORE_ALLOW_PRODUCTION=1` 和 `RESTORE_PRE_BACKUP`。恢复前备份必须：
   - `SHA256SUMS` 全部通过；
   - `pg_dump` 自定义归档头 `dbname` 等于实际 `--target`；
   - `config.tar.gz` 中 `ENV_FILE` 的 `POSTGRES_DB` 等于实际 `--target`；
   - `SHA256SUMS` 修改时间不超过 `RESTORE_PRE_BACKUP_MAX_AGE_HOURS`（默认 24h），且不能是未来时间。
6. `pg_restore --single-transaction --exit-on-error --clean --if-exists`；任何 SQL 失败整体回滚。
7. 恢复前校验待恢复备份 `SHA256SUMS` 全部文件。

`pg_restore --clean` 会删除目标库对象，必须确认目标身份后再执行。生产环境不在本批次执行任何破坏性恢复测试。

## 恢复演练

`scripts/db-restore-drill.sh` 支持 `compose` / `direct` / `container`：

- 源库写入幂等样本：管理员、作者、分类、标签、文章、关联、审计。
- dump 到 `backups/drill/` 并记录 sha256。
- 恢复到独立 `*drill*` / `*test*` 库，禁止源目标同名。
- 比对 7 张表行数与字段哈希：`users.email`、管理员 role/status、`posts.slug`、正文/分类、分类字段、标签字段、`post_tags`、`published_at`、审计日志内容。
- 在恢复库验证唯一 slug 与外键保护仍生效。

本批次实测（direct 模式，本地 PostgreSQL 17）：

- 源 `synapseai_test` → 目标 `synapseai_drill_tgt`。
- users=8、sessions=1、posts=153、categories=7、tags=8、post_tags=37、audit_logs=1011，全部一致。
- 唯一约束和外键保护均生效。

## 恢复安全回归（2026-11-28）

独立容器 `p110-r03-postgres-1`，目标库 `synapseai_restore_test`，样本 posts=2、audit_logs=1：

- 无 `RESTORE_AUTHORIZED=1`：拒绝。
- `--target` 与实际 `POSTGRES_DB` 不一致：拒绝。
- 默认 `production` / 未提供生产授权与恢复前备份：拒绝。
- `DEPLOY_ENV=production` 声明 `isolated`：拒绝。
- `DEPLOY_ENV=test` + 物理隔离证明通过：正常恢复，恢复后 `posts=2`、`audit_logs=1`。
- 仅 `DEPLOY_ENV=test` + 目标库名 `synapseai`：回落 production 门禁并拒绝。
- 假 Docker 身份返回生产项目/容器/卷：即使 `DEPLOY_ENV=test` 且声明 `isolated`，仍回落 production 并拒绝。
- production 恢复前备份同目标且新鲜：通过 dry-run；源库不一致、过旧 48h、缺少生产授权：分别拒绝。
- 制造目标视图依赖冲突后恢复失败：`posts=2`、`audit_logs=1`、视图仍存在，证明单事务未留下部分恢复状态（第一轮证据，本轮恢复脚本未改 SQL 事务部分）。

## 轻量监控

`scripts/monitor.sh` 不引入 Prometheus，只依赖 docker/systemd/curl/df/proc：

| 检查 | 通过条件 |
|---|---|
| `app_health` | `http://127.0.0.1:8000/api/healthz` 200 且正文 `status=ok` |
| `database_readiness` | 容器内 `/api/readyz` 正文 `status=ready` 且 `database.ok=true` |
| `cloudflared` | systemd active，记录 `NRestarts` |
| `public_https` | 公网首页 200 且正文含 `SynapseAI` |
| `public_rss` | 公网 `/rss.xml` 200 且 `<rss version="2.0">` |
| `disk` | 根盘使用率 < 85% |
| `memory` | 已用 < 90% |
| `backup` | 无残留 `inProgress`（或尝试未超过 `BACKUP_ATTEMPT_MAX_AGE_HOURS`，默认 2h）；`lastSuccessPath` 存在、`db.dump`/`SHA256SUMS` 完整、`sha256sum -c` 通过、最近成功 < 36h 且没有更新的失败 |
| `docker_log_rotation` | compose 含 `max-size: "10m"`、`max-file: "3"` |
| `journal_disk` | journal 占用 < 1 GiB；无法解析时跳过不判失败 |

结果写 `${MONITOR_STATUS_FILE:-state/monitor-status.json}`，任一失败 exit 1。日志只输出摘要，不打印连接串。

本地回归：

- 正常状态：`backup OK last success 0.0h ago`。
- 注入失败后：`backup FAIL last failure ...`，监控能发现最近备份失败。
- 删除最后有效备份或破坏 `SHA256SUMS`：监控报路径缺失/校验失败。
- 残留 `inProgress` 心跳超过 1h（演练把上限调为 1h）：监控报 `last attempt still running/stale`。

注意：本批次部署前生产 `/rss.xml` 仍 404，监控会在部署前报 `public_rss` 失败；这是预期状态，不是监控误报。

## systemd 定时器

| 单元 | 频率 | 说明 |
|---|---|---|
| `synapseai-backup.timer` | 每天 03:20 UTC（北京时间 11:20） | 调 `backup.sh --daily` |
| `synapseai-monitor.timer` | 每 5 分钟 | 调 `monitor.sh` |

安装前需确认：

- `WorkingDirectory=/opt/synapseai`
- `User=ubuntu`
- 脚本可执行、`.env` 600
- 不在本批次自动安装；部署窗口再 `systemctl enable --now`

## 未做

- 异地加密备份未开通，未使用任何外部付费存储。
- 外部告警/通知未配置，未提交凭据。
- 监控未在真实生产安装；部署前 `public_rss` 会失败。
- 备份 timer 未在服务器实际运行。
- 本批次未在生产数据库执行破坏性恢复测试。
