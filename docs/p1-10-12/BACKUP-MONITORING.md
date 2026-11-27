# 备份、恢复与轻量监控

## 备份

`scripts/backup.sh` 支持：

```bash
./scripts/backup.sh            # predeploy（部署前）
./scripts/backup.sh --daily    # 每日
./scripts/backup.sh --weekly   # 每周
```

脚本与 `deploy.sh` 共用 `ENV_FILE` / `STATE_DIR` / `COMPOSE_FILE` 覆盖；默认分别为 `.env` / `state` / `compose.prod.yaml`。

产物目录 `backups/<UTC 时间戳>/`：

- `db.dump`：`pg_dump -Fc`，600
- `db.restore-list.txt`：容器内 `pg_restore -l` 解析结果；正常库要求含 `TABLE DATA`，空库需确认业务表计数为 0
- `config.tar.gz`：`ENV_FILE`、Caddyfile、compose、release/state/images/history、`STATE_DIR/manifests`
- `SHA256SUMS`：自校验
- 可选 `volumes.tar.gz`

状态：

- `backups/status.json` 记录 `lastAttemptAt/Kind/Path`、`lastSuccessAt/Path`、`lastFailureAt`、`lastError`。
- 失败写 `backups/failures/<stamp>.log`。
- 目录 700，文件 600；不打印凭据内容。

保留：

- 每日保留 7 份时间戳目录。
- 周日 daily 用硬链接生成 `weekly/<stamp>`，保留 4 份。
- 清理只匹配 `YYYYMMDDTHHMMSSZ` 目录，不碰 `weekly/`、`drill/`。

## 恢复

`scripts/restore.sh <dir> --yes-confirm`：

1. 校验 `SHA256SUMS` 中的 `db.dump`。
2. 读取 compose 的 `POSTGRES_DB`（支持 `ENV_FILE` / `STATE_DIR` / `COMPOSE_FILE` 覆盖）。
3. 库名不含 `test`/`drill` 时，必须显式 `RESTORE_ALLOW_PRODUCTION=1`。
4. 仍要求 `--yes-confirm`。
5. `pg_restore --clean --if-exists`。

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
| `backup` | `status.json` 最近成功 < 36h 且没有更新的失败 |
| `docker_log_rotation` | compose 含 `max-size: "10m"`、`max-file: "3"` |
| `journal_disk` | journal 占用 < 1 GiB；无法解析时跳过不判失败 |

结果写 `state/monitor-status.json`，任一失败 exit 1。日志只输出摘要，不打印连接串。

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
