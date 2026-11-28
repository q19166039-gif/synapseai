# 第一轮独立源码审查整改说明（R01–R04 + CSP）

审查基线：`04ad1ba56e1c988df0925d4ba9142c58648eb7c6`（PR #15，OPEN，未合并）。
本轮所有改动在 `feat/p1-10-12-foundation-finalization` 上完成，**不合并、不部署、不安装生产 timer**。

## R01 回滚发布审计链与多状态文件事务

| 审查意见 | 整改 |
|---|---|
| 回滚必须关联目标版本真实清单、CI run、commit、app/migrator digest | `rollback.sh` 优先 `--manifest`，否则读 `previous.manifestPath`；生产无清单拒绝；目标通过 `verify_release_manifest` + `verify_manifest_ci_run` |
| 成功后同步当前清单及 release 状态 | 回滚成功通过事务写 manifestPath/SHA、真实 `ciRunUrl`、`operation=rollback` |
| 不得以 `manual-rollback` 替代真实 CI 来源 | 已删除回退到任意成功 run / manual 标记的逻辑 |
| 回滚操作类型可单独记录 | `release.current.operation=rollback`，`previous` 保留回滚前版本 |
| 验证正常部署、重复部署、回滚、失败、dry-run 一致性 | 本地隔离 compose 全部执行，四状态文件 SHA256 对比/一致性校验通过 |
| 多文件更新中断恢复，不能只靠单文件 rename | `state-commit.json` 意图 + prepare/complete；`recover.sh` 重放；`deploy.sh`/`rollback.sh` 入口拦截残留意图；`verify_state_consistency` 校验 release/images/deploy-state/manifest |

证据：

- 首次部署：`/tmp/p110-final/deploy1.log`
- 第二版部署：`/tmp/p110-final/deploy2.log`
- 同版重复部署：`/tmp/p110-final/deploy-repeat.log`
- 回滚 dry-run：`/tmp/p110-final/rollback-dry.log`
- 回滚：`/tmp/p110-final/rollback.log`
- 清单不匹配失败：`/tmp/p110-final/deploy-fail.log`
- prepare 后中断 + recover：`/tmp/p110-final/interrupt-prepare.log`、`/tmp/p110-final/recover-interrupt.log`
- 残留意图 dry-run 拒绝：`/tmp/p110-final/dryrun-pending.log`
- 残留意图正常部署自动补完：`/tmp/p110-final/deploy-autocomplete.log`

## R02 备份并发与保留

| 审查意见 | 整改 |
|---|---|
| daily/predeploy 统一备份锁 | `BACKUP_LOCK` + `flock -w`，锁文件所有者/权限校验 |
| 避免同秒目录冲突 | 锁内分配时间戳，冲突追加 `-01`/`-02` |
| 未完成备份使用临时目录，校验成功才提交 | `.tmp-<stamp>.XXXXXX` → 自校验 → `mv`；提交后校验失败删除正式目录 |
| 轮转只处理完成且有效备份 | 要求 `db.dump`、`SHA256SUMS` 且 `sha256sum -c` 通过 |
| 失败备份不得挤掉最后有效备份 | 失败目录不进入轮转；`lastSuccess` 保留 |
| 验证并发、失败、磁盘不足、保留周期 | 并发同秒、`dump`/`config`/`before-commit` 注入、`ulimit -f` 写盘失败、`KEEP_DAILY` 轮转 |

证据：`/tmp/p110-r02/concurrent-{1,2}.log`、`fail-*.log`、`retention.log`、`diskfull/out.log`、`backup-final-success.log`、`backup-final-fail.log`。

## R03 恢复安全

| 审查意见 | 整改 |
|---|---|
| `pg_restore` 单事务 + 遇错终止 | `--single-transaction --exit-on-error --clean --if-exists` |
| 中途失败不留部分恢复 | 目标视图依赖冲突导致失败后，posts/audit_logs/视图均保持原状 |
| 不仅靠库名 test/drill 判断隔离 | 显式 `--target-class`，默认 `production`；`DEPLOY_ENV=production` 禁止声明 `isolated` |
| 正式恢复前明确目标身份、授权、恢复前备份 | `--target` 必须等于容器实际 `POSTGRES_DB`；`RESTORE_AUTHORIZED=1` + `--yes-confirm`；production 另需 `RESTORE_ALLOW_PRODUCTION=1` + 已校验 `RESTORE_PRE_BACKUP` |
| 不在生产执行破坏性测试 | 只在本地独立容器执行；生产未执行恢复 |

证据：`/tmp/p110-r03/restore-fail-mid.log`、三 guard 拒绝日志、`DEPLOY_ENV=production + isolated` 拒绝输出。

## R04 失败状态与监控

| 审查意见 | 整改 |
|---|---|
| 所有失败退出路径记录失败状态 | EXIT trap 统一写 `status.json` 与 `failures/*.log`；备份开始写 `inProgress` 心跳，SIGKILL/磁盘写满导致 failure 无法落盘时监控仍可识别残留尝试 |
| 区分最近尝试与最近成功 | `lastAttemptAt/Path` 与 `lastSuccessAt/Path` 分离 |
| 失败不覆盖最后有效备份引用 | 失败只更新 attempt/failure 字段 |
| 监控能发现失败或有效备份过期 | 检查残留 `inProgress` 超时、`lastSuccessPath` 存在、dump/SHA 完整、`sha256sum -c`、最近失败晚于成功、成功超 36h |
| 补充失败注入测试 | `BACKUP_FAIL_INJECT` 三阶段 + 写盘失败 |

证据：`/tmp/p110-r03/monitor.log`、`monitor-fail.log`、`monitor-fail2.log`、`/tmp/p110-r02/backup-heartbeat-{success,fail}.log`、`/tmp/p110-r02/monitor-heartbeat-{fail,stale,stale2}.log`。

## CSP 正式执行模式真实浏览器兼容性

- 新增 `playwright.csp.config.ts`，Chromium / Firefox / WebKit 各 3 个用例，只跑正式 `Content-Security-Policy`（非 Report-Only）。
- 结果 **9/9 通过，零 `securitypolicyviolation`**，证据 `/tmp/p110-csp-matrix.log`。
- 发现并修复：原策略无条件发 `upgrade-insecure-requests`，WebKit 在本地 HTTP 下把 `_next/static` 升级为 HTTPS 导致 JS 全失败。现按 `APP_ORIGIN` / 请求协议决定是否发送；补 HTTP 单测。
- CI e2e job 已加 Firefox/WebKit 安装与矩阵步骤；GitHub Actions 计费恢复前无法验证该步骤实际执行。

## 范围与未完成

- 未修改已验收编辑器、导航守卫、文章发布状态机。
- 未新增数据库表或基础设施；未改生产认证限流策略。
- 未合并、未部署、未安装生产 timer；生产无 CSP、`/rss.xml` 仍 404（部署后才生效）。
- GitHub Actions 计费阻塞由用户另行处理；恢复后对最终 HEAD 跑完整 CI（ARM64、真实 Caddy、部署/回滚演练）。
- 本地演练使用 `DEPLOY_TEST_MODE=1`，跳过真实 GitHub artifact 网络校验；生产审计仍强制真实 CI artifact。
