# 备份与恢复

## 策略

- 数据库：`pg_dump -Fc`（自定义格式），每次部署前强制备份，另有每日/每周定时备份。
- 配置与发布状态：`.env`、Caddyfile、compose、`state/release.json`、`state/deploy-state.json`、`state/images.env`、`state/deploy-history.log`、`state/manifests`。
- 保留：最近 7 个每日备份 + 4 个周日硬链接快照；异地加密副本尚未开通。
- 备份产物必须含 `SHA256SUMS` 并通过自校验；写入 `backups/status.json`；失败写 `backups/failures/<stamp>.log`。
- 恢复前必须显式 `--yes-confirm`；非 test/drill 库还必须显式 `RESTORE_ALLOW_PRODUCTION=1`。

## 脚本（服务器 `/opt/synapseai/scripts`）

| 脚本 | 用途 |
|---|---|
| `backup.sh [--daily|--weekly]` | dump + 目录解析 + 配置归档 + 校验 + 状态 |
| `restore.sh <dir> --yes-confirm` | 校验和与生产库保护后恢复 |
| `deploy.sh` | 部署前自动调用 `backup.sh`；迁移与启动分离 |
| `rollback.sh` | 仅切换镜像，不做任何数据库恢复 |
| `db-restore-drill.sh` | 独立测试库 dump → restore → 行数/字段哈希比对 → 约束校验 |
| `monitor.sh` | 备份新鲜度、健康、RSS、磁盘、内存、日志轮转等 10 项检查 |

## 恢复演练

```bash
# 服务器（compose 模式）
./scripts/db-restore-drill.sh --source synapseai_drill_src --target synapseai_drill_tgt --mode compose

# 任意可直连环境（direct 模式）
PGHOST=127.0.0.1 PGPORT=5433 PGUSER=... PGPASSWORD=... \
  ./scripts/db-restore-drill.sh --source synapseai_test --target synapseai_drill_tgt --mode direct
```

演练内容：

1. 源库写入幂等样本：管理员、作者、分类、标签、文章、关联、审计。
2. `pg_dump -Fc` 并记录 sha256。
3. 恢复到独立 `*drill*` / `*test*` 库；脚本强制库名，禁止源目标同名。
4. 比对 7 张表行数，以及 `users.email`、管理员 role/status、`posts.slug`、正文/分类、分类字段、标签字段、`post_tags`、`published_at`、审计内容哈希。
5. 验证恢复库唯一约束与外键保护仍生效。

P1-10～P1-12 实测：源 `synapseai_test` → `synapseai_drill_tgt`，users=8、sessions=1、posts=153、categories=7、tags=8、post_tags=37、audit_logs=1011，全部一致；约束生效。

## 定时器与监控

| 单元 | 频率 |
|---|---|
| `synapseai-backup.timer` | 每天 03:20 UTC（北京时间 11:20） |
| `synapseai-monitor.timer` | 每 5 分钟 |

监控结果写 `state/monitor-status.json`；备份状态过期（默认 36h）或最近失败会判失败。生产部署前 `/rss.xml` 尚不存在，`public_rss` 会失败，属于预期。

## 禁止

- 在正式库上做恢复演练
- 用 `restore.sh --clean` 覆盖正式数据来“验证备份可用”
- 回滚时自动执行 `pg_restore`（结构回退必须人工评审）

## 旧站备份（历史）

旧博客（已停用）备份：`backup-20261124/old-blog-full-*.tar.gz(.enc)`，解密口令单独存放于 `secrets-local/`，已验证“解密 + 解包”成功。
