# 发布审计链与多状态文件事务

## 目标

一次生产发布/回滚必须能回答：

- 应用的 app 与 migrator 分别是哪两个 digest？
- 对应哪个 commit？
- 哪个 CI run 真正生成了这两个 digest 的发布清单？
- 该 run 是否针对 `main`、是否成功、artifact 是否与本地清单一致？
- 回滚目标的清单、CI run、commit 与 digest 是否真实可追溯，而不是 `manual-rollback`？
- 多个正式状态文件更新中断后，能否识别并恢复到一致状态？

## 发布清单

`release-manifest.json` 至少包含：

```json
{
  "commit": "<full sha>",
  "appDigest": "sha256:...",
  "migrateDigest": "sha256:...",
  "ciRunUrl": "https://github.com/q19166039-gif/synapseai/actions/runs/<id>"
}
```

校验分两层：

1. **本地清单语义校验**（`verify_release_manifest`）
   - 四个字段齐全；digest 为 `sha256:` 开头；commit 为 40 位十六进制。
   - `ciRunUrl` 必须是本仓库的 `actions/runs/<数字>`。
   - 生产模式必须有 `ciRunUrl`；测试模式可跳过网络校验，但仍校验本地 digest/commit 对应关系。
2. **CI run 真实性校验**（`verify_manifest_ci_run`，生产强制）
   - 查询 run 元数据：`name=pipeline`、`head_sha=commit`、`head_branch=main`、`event` 为 `push` 或 `workflow_dispatch`、`conclusion=success`。
   - 下载该 run 的 `release-manifest-<commit>` artifact，解压 `release-manifest.json`。
   - 与本地清单做语义比对，防止拿同 commit 的其他成功 CI 替代。

`deploy.sh` 成功后写入的 `release.json` 使用清单自带的 `ciRunUrl`，不回退到“同 commit 任意成功 run”。

## 多文件发布状态事务（R01）

单个文件的 `os.replace` 是原子的，但“清单 + images.env + release.json + deploy-state.json”四个文件不是内核级事务。实现方式：

1. `begin_release_transaction` 生成 `state/state-commit.json` 意图：
   - 目标 operation、app/migrate ref 与 digest、commit、CI URL；
   - 规范化后的 manifest 全文与 SHA256；
   - 即将写入的 `images.env`、`release.json`、`deploy-state.json` 全部内容；
   - `previous` 版本（来自当前 `release.json` 的 current）。
2. `apply_release_transaction --prepare-only` 依次原子写清单、`images.env`、`release.json`，但保留意图，不写最终部署状态。
3. 应用启动并通过 `healthz` / `readyz` / 运行镜像 ID 校验后，`apply_release_transaction --complete`：
   - 再次确认运行镜像等于目标 digest；
   - 写 `deploy-state.json`；
   - 执行 `verify_state_consistency`；
   - 校验通过后删除意图。
4. 任一步中断，意图保留。正式 `recover.sh` 先重放 prepare，再用 `images.env` 的目标版本启动应用，验证通过后补完 complete。
   - `recover.sh --dry-run` 在 prepare **之前**检测意图：存在 `state-commit.json` 时直接拒绝，要求先执行正式 recover；
   - dry-run 测试对 release、images.env、deploy-state、当前/归档 manifest、事务意图做前后 SHA256 对比，确认零重放、零状态修改。
5. `deploy.sh` / `rollback.sh` 入口检测到残留意图时：
   - dry-run 直接拒绝，保证不改正式状态；
   - 非 dry-run 仅在运行镜像已等于目标时自动幂等补完；否则拒绝并提示先执行 `recover.sh`，不允许在旧事务上叠加新事务。

一致性校验覆盖：

- `release.current` 的 image、digest、migrateImage、migrateDigest、commit 与 `images.env`；
- `deploy-state.target` 的 app/migrate ref 与 digest、commit；
- `SUCCESS` 时 `running.appIsTarget=true` 且 `migration.status=applied`；
- 归档 manifest 的 SHA256、commit、appDigest、migrateDigest、ciRunUrl 与 `release.current`。

## 回滚审计（R01）

`rollback.sh` 不再用任意成功 CI run 或 `manual-rollback` 替代目标版本来源：

1. 优先显式 `--manifest`；否则读取当前 `release.json` 的 `previous.manifestPath`。
2. 目标必须通过 `verify_release_manifest`；生产还要通过 `verify_manifest_ci_run`（真实 run + artifact 比对）。
3. 生产非 test-mode 没有可用清单时直接拒绝。
4. 成功后通过同一状态事务写入：
   - `operation=rollback`；
   - 目标版本的 manifestPath / manifestSha256；
   - 目标清单的真实 `ciRunUrl`；
   - `current` 为目标版本，`previous` 为回滚前版本。
5. 回滚只切换应用镜像，不自动回退数据库结构；迁移已前进时需前向修复或人工评审。

## 部署锁

`acquire_lock` 规则：

- 锁路径默认 `/var/lock/synapseai-deploy.lock`，CI/演练可覆盖。
- 必须是普通文件，不能是符号链接；所有者必须是当前 uid。
- 历史权限漂移由所有者收紧到 600；允许 600/660，其他模式自动收紧。
- 使用 `exec 9>>` 打开，不截断文件；`flock -n` 成功后再校验所有权并 `chmod 600`。
- 不自动删除锁；异常退出后由人工确认再处理。

## 本地演练结果（2026-11-28）

环境：本地隔离 compose，项目名 `synapseai-final`，基础镜像使用本地加速地址；app/migrator 由当前源码构建并带 OCI `source` / `revision` 标签。

| 场景 | 结果 |
|---|---|
| 空库首次部署 | 通过，`operation=deploy`，manifest/CI/digest 一致，无残留意图 |
| 第二版本部署 | 通过，`previous` 指向第一版，`current` 指向第二版 |
| 同版本重复部署 | 通过，状态四文件一致，无残留意图 |
| 回滚 dry-run | 通过，四个状态文件 SHA256 均未变化 |
| 回滚到第一版 | 通过，`operation=rollback`，`ciRunUrl` 与第一版清单一致，无残留意图 |
| 清单 digest 不匹配的失败部署 | 退出 1，正式状态四文件 SHA256 均未变化，无残留意图 |
| 模拟 prepare 后中断 | 保留 `state-commit.json`，release/images 已指向目标、deploy-state 仍为旧值；`recover.sh` 启动目标并通过健康检查后补完，四文件恢复一致、意图清除 |
| 残留意图下 dry-run | 退出 1 且不改状态 |
| 残留意图下正常部署 | 运行镜像匹配时自动幂等补完，再继续部署 |

演练未使用真实 GitHub artifact 网络校验（`DEPLOY_TEST_MODE=1`）；生产审计仍由 `verify_manifest_ci_run` 强制。生产未部署，未安装 timer。

## 已知限制

- 意图文件与正式状态文件同盘；磁盘整体损坏不在本机制范围内。
- GitHub Actions 计费阻塞期间无法验证真实 artifact 下载；恢复后必须对最终 HEAD 跑一次完整 CI。
- 本批次不合并、不部署；生产 `release.json` 与 manifest 的历史 CI 来源差异将在下一次正式部署时统一。
