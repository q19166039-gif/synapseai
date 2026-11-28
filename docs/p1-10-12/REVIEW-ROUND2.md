# 第二轮独立源码审查整改说明（R05–R07）

审查基线：`d426a07a5e0dfd394f9d6d48375fa7f6699c3a7b`（PR #15，OPEN，未合并）。
本轮只处理 R05、R06、R07；未重新设计发布事务系统、未扩大备份系统功能、未引入新基础设施，未改编辑器、导航守卫、文章发布状态机。

## R05：recover dry-run 不得重放正式发布事务

### 改动

`scripts/recover.sh` 在取得部署锁后、调用 `recover_pending_release_transaction prepare` 之前增加 dry-run 拦截：

- 存在 `state/state-commit.json` 时，`--dry-run` 直接退出 1，提示先执行正式 `./scripts/recover.sh`；
- 不存在残留意图时，dry-run 仍只做 schema 兼容性检查，不写任何正式状态；
- 正式 recover 路径保持原语义：先 `prepare`，启动目标应用并通过健康检查后再 `complete`。

### 回归

测试 state 使用 `/tmp/p110-final/state`，事务意图用当前版本 `1a6289ea...` 生成后仅执行 `prepare-only`。

| 场景 | 结果 | 证据 |
|---|---|---|
| 无残留事务 + dry-run | 退出 0；release/images/deploy-state/当前与归档 manifest 前后 SHA256 全部一致 | `/tmp/p110-r05/recover-dry-no-txn.log`、`/tmp/p110-r05/hashes-none-before.txt` |
| 有残留事务 + dry-run | 退出 1；未执行 prepare；上述文件 + `state-commit.json` 前后 SHA256 全部一致，意图仍在 | `/tmp/p110-r05/recover-dry-txn.log`、`/tmp/p110-r05/hashes-txn-before.txt` |
| 残留事务 + 正式 recover | 退出 0；补完事务并清除意图 | `/tmp/p110-r05/recover-real-cleanup.log` |

## R06：备份共享状态只能由持锁进程更新

### 改动

`scripts/backup.sh` 增加 `LOCK_HELD`：

- `flock` 成功后才置 `LOCK_HELD=1`；
- `write_status` 只有 `LOCK_HELD=1` 才写共享 `status.json`；
- 锁等待超时等未持锁失败路径仍写自己的 `failures/unknown-<pid>.log`，但不清除、不覆盖持锁进程的 `inProgress`。

### 回归

用真实 backup.sh 作为 A，通过 PATH 注入一个“sleep 8 秒后失败”的假 docker，使 A 在取得锁、写入 `inProgress=true` 后长时间停留；B 用同一 `BACKUP_ROOT`、`BACKUP_LOCK_TIMEOUT=1` 启动。

| 检查点 | 结果 | 证据 |
|---|---|---|
| A 写开始状态后 | `inProgress=true`，`lastAttemptStatus=running` | `/tmp/p110-r06/backup-A.log` |
| B 等待 1s 超时 | 退出 1，写独立失败日志 `unknown-<pid>.log` | `/tmp/p110-r06/backup-B.log` |
| B 结束后 | `status.json` SHA256 与 B 启动前完全一致，`inProgress=true` 未被清除 | `/tmp/p110-r06/status-before-B.sha` |
| A 最终失败 | A 仍持锁，正常写 `lastAttemptStatus=failure`、`inProgress=false` | `/tmp/p110-r06/backups/status.json` |

另执行一次真实成功备份，确认持锁路径仍能写 `running → success`、`inProgress=false`：`/tmp/p110-r07/prebackup-create.log`。

## R07：恢复目标真实身份与生产门禁绑定

### 改动

`scripts/restore.sh` 不再只依赖 `DEPLOY_ENV=test` / `--target-class isolated` 声明。恢复前读取：

- Compose 项目标签 `com.docker.compose.project`；
- postgres 容器标签 `com.docker.compose.service`、容器名、`com.docker.compose.project.working_dir`；
- `/var/lib/postgresql/data` 的挂载类型、卷名，以及卷的 Compose 项目标签；
- 容器实际 `POSTGRES_DB`。

隔离证明要求项目、容器、工作目录、目标库名、持久卷均不等于生产身份（`synapseai` / `synapseai-postgres-1` / `/opt/synapseai` / `synapseai_pgdata` / `synapseai`），且持久卷为同一 Compose 项目的命名卷。任一条件缺失或无法读取时，`isolated` 自动回落 `production` 门禁；`DEPLOY_ENV=production` 不采纳 `isolated`。

生产恢复前备份在原 SHA256 校验之外增加：

1. `pg_dump` 自定义归档头中的 `dbname` 必须等于实际 `--target`；
2. `config.tar.gz` 中 `ENV_FILE` 的 `POSTGRES_DB` 必须等于实际 `--target`；
3. `SHA256SUMS` 的修改时间不得超过 `RESTORE_PRE_BACKUP_MAX_AGE_HOURS`（默认 24h），且不能是未来时间。

保留 `RESTORE_AUTHORIZED=1`、`--yes-confirm`、显式 `--target`、`--single-transaction --exit-on-error --clean --if-exists`。

### 回归

隔离目标：`p110-r03-postgres-1`，project `p110-r03`，volume `p110-r03_pgdata`，DB `synapseai_restore_test`。

| 场景 | 结果 | 证据 |
|---|---|---|
| 隔离目标 dry-run | 通过，打印真实 project/container/volume/workdir/db | `/tmp/p110-r07/isolated-dry2.log` |
| 隔离目标完整恢复 | 通过；恢复后 posts=2、audit_logs=1 | `/tmp/p110-r07/isolated-restore-success.log` |
| 仅 `DEPLOY_ENV=test`，目标库为 `synapseai` | 回落 production 门禁并拒绝 | `/tmp/p110-r07/env-test-fake-isolated.log` |
| 假 Docker 返回生产项目/容器/卷（含 `synapseai_pgdata`） | 即使声明 isolated 也回落 production 并拒绝 | `/tmp/p110-r07/fake-production-identity2.log` |
| 无 `RESTORE_AUTHORIZED=1` | 拒绝 | `/tmp/p110-r07/no-auth.log` |
| `--target` 与实际 `POSTGRES_DB` 不一致 | 拒绝 | `/tmp/p110-r07/target-mismatch.log` |
| `DEPLOY_ENV=production` + isolated | 回落 production，无生产授权即拒绝 | `/tmp/p110-r07/prod-env-isolated.log` |
| production 门禁 + 同目标且新鲜的恢复前备份 | dry-run 通过 | `/tmp/p110-r07/prod-gate-match-dump.log` |
| 恢复前备份 dump 源库不一致 | 拒绝 | `/tmp/p110-r07/prod-gate-mismatch-dump.log` |
| 恢复前备份过旧 48h | 拒绝，超过 24h | `/tmp/p110-r07/prod-gate-stale2.log` |
| production 门禁缺少 `RESTORE_ALLOW_PRODUCTION=1` | 拒绝 | `/tmp/p110-r07/prod-no-allow.log` |

所有实际破坏性恢复只发生在 `p110-r03` 隔离容器；生产未执行恢复、未执行破坏性测试。

## 本地回归

| 项目 | 结果 | 证据 |
|---|---|---|
| `bash -n scripts/{recover,backup,restore}.sh` | 通过 | 本地执行 |
| `pnpm lint` | 通过 | `/tmp/p110-review-round2-lint.log` |
| `pnpm typecheck` | 通过 | `/tmp/p110-review-round2-typecheck.log` |
| Vitest 单元测试 | **99/99 通过**（11 文件） | `/tmp/p110-review-round2-unit.log` |
| 真实 PostgreSQL 集成测试 | **60/60 通过** | `/tmp/p110-review-round2-integration.log` |
| shellcheck | 未执行：当前环境未安装，不把未执行项目写成通过 | — |
| 全量 E2E / CSP 矩阵 | 本地未重跑；最终代码提交 CI run `46108703266` 的 Playwright E2E 与 CSP enforce 三浏览器矩阵步骤通过 | `https://github.com/q19166039-gif/synapseai/actions/runs/46108703266` |
| 最终代码提交完整 CI | **12 个执行 job 全部成功**，1 个发布 job skipped（共 13 个） | run `46108703266` |

## GitHub Actions 与证据边界

推送整改提交后 GitHub Actions 计费/额度已恢复，最终代码提交 `e135ed01fa8c78772d25c7e5f23a99823bb5a5da` 的完整 CI 自动执行并通过：

- Run：[`46108703266`](https://github.com/q19166039-gif/synapseai/actions/runs/46108703266)
- 12 个执行 job 全部成功、`Publish ARM64 Image` 按工作流条件 skipped（不是失败；共 13 个 job）；覆盖：
  - ARM64 真实容器构建、迁移、Prisma 业务访问、管理员 CLI、readyz 与 Markdown 安全输出；
  - 真实 Caddy 容器与 Caddyfile 校验；
  - 首次/重复部署、dry-run 不改状态、recover、错误镜像拒绝、回滚 dry-run、迁移失败拒绝上线；
  - 真实 PostgreSQL 认证/集成、备份恢复演练、E2E 全量与 CSP enforce 三浏览器矩阵；
  - Secret Scan、Dependency Audit、Lint/Typecheck/Unit/Build。
- R05/R06/R07 的专项证据仍来自本地 shell/容器回归；CI 覆盖了同一代码树上的部署/回滚、备份恢复与 E2E，但 R05–R07 的细粒度状态哈希、A/B 锁竞争、假生产身份拒绝等证据以本报告引用的本地日志为准。
- 本报告在其后以 docs-only 提交记录 CI 结果，不改变代码树；未合并、未部署、未安装生产 timer；生产仍无 CSP、`/rss.xml` 仍 404。
