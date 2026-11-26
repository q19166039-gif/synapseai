# 备份与恢复

## 策略

- 数据库：`pg_dump -Fc`（自定义格式，便于选择性恢复），每次部署前强制备份一次
- 持久资源：compose 卷数据（postgres / caddy）
- 保留：最近 7 个每日备份 + 4 个每周；至少 1 份异地加密副本
- 备份产物必须非空并记录 `sha256sum`；恢复前必须取得明确确认

## 脚本（服务器 `/opt/synapseai/scripts`）

| 脚本 | 用途 |
|---|---|
| `backup.sh` | 导出数据库 + 打包卷数据，输出到 `backups/` |
| `restore.sh` | 从备份恢复（必须带 `--yes-confirm`，仅用于灾难恢复） |
| `deploy.sh` | 部署前自动调用 `backup.sh`；迁移与启动分离 |
| `rollback.sh` | 仅切换镜像，不做任何数据库恢复 |
| `db-restore-drill.sh` | **演练脚本**：在独立测试库完成 dump → restore → 比对 → 约束校验 |

## 恢复演练（P1-03）

```bash
# 服务器（compose 模式，利用 postgres 容器自带的 pg_dump/pg_restore）
./scripts/db-restore-drill.sh --source synapseai_drill_src --target synapseai_drill_tgt --mode compose

# CI / 任意可直连环境（container 模式，用 postgres:17-alpine 保证客户端版本一致）
PGHOST=127.0.0.1 PGUSER=... PGPASSWORD=... \
  ./scripts/db-restore-drill.sh --source synapseai_drill_src --target synapseai_drill_tgt --mode container
```

演练内容：

1. 在源库写入样本数据（幂等）
2. `pg_dump -Fc` 备份并记录 sha256
3. 恢复到独立的 `*drill*` / `*test*` 库（脚本强制校验库名，**禁止对正式库执行恢复**）
4. 比对 7 张表行数、`users.email` / `posts.slug` / `post_tags` / `published_at` 集合哈希
5. 在恢复库上验证唯一约束（重复 slug 被拒）与外键保护（被引用分类不可删）

结果在 CI 的 `restore-drill` job 中留档（备份文件作为 artifact 保存 14 天）。

## 禁止

- 在正式库上做恢复演练
- 用 `restore.sh --clean` 覆盖正式数据来“验证备份可用”
- 回滚时自动执行 `pg_restore`（结构回退必须人工评审）

## 旧站备份（历史）

旧博客（已停用）备份：`backup-20261124/old-blog-full-*.tar.gz(.enc)`，解密口令单独存放于 `secrets-local/`，已验证“解密 + 解包”成功。
