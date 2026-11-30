# P2-07 A：部署脚本漂移审计、门禁方案与同步计划

状态：**待批准，未覆盖生产脚本**

生产基线：`4830f0284ab8020c5b04f010102a4a0e9613a6e8`
审计时间：2026-11-30（北京时间）
生产脚本只读副本：`/tmp/prod-synapseai-scripts`
生产备份：`/opt/synapseai/backups/scripts-pre-p2-07-20261130T035800Z`（20 个文件，未改动原文件）

## 1. 审计结论

排除 `*.bak-*` 后，生产 `/opt/synapseai/scripts` 与仓库 `scripts/` 只有 `deploy.sh` 内容不同。

- 生产 `deploy.sh` SHA256：`f11cca389b1aa5b52e2a9e51e8a380d56fc89cf827ea7eb69f600f3e02cd03ae`
- 仓库修改后 `deploy.sh` SHA256：`1cb51dde427277280c1dcdffc2e8e67cf44f4370ff672d3a0a336a9bc8818f1d`
- 其余 8 个运行时脚本生产与仓库逐字节一致：

| 脚本 | 生产 / 仓库共同 SHA256 |
|---|---|
| `lib.sh` | `c328fce5906ca541856b76cf646b8474e809adeaf29e832316a2a750f7164cdb` |
| `assert-db-roles.sh` | `9a5f87d085572680f17b3b9acf1d45438a120137087569a4ef2b742d0d1137db` |
| `db-bootstrap-roles.sh` | `e3d97186310bd528e7e54acd08d44b122c6c75e50dce1251bc622aad760fee37` |
| `backup.sh` | `ed1af41822de8b8790abb3a6c6e4b7f282dfd728ee84b16c3e7274b0197d30dc` |
| `rollback.sh` | `31ed29b2cf48dd3e617ad8a742eadec1edd6084b340dac4c5b3dc16ff47475ae` |
| `recover.sh` | `3be364241f2f38818606363c3be5c47aa88218871c69bbfc49a5cc462113fd2e` |
| `restore.sh` | `c4a8843856bdf7851109102d7aaec76d44d199ec6e2b1d59e059573a4f1a73ee` |
| `monitor.sh` | `3cbd4d390563d7661ff70dbc63af26709a0dbb48e23beada7294a66de82831a3` |

生产 `roles.sql` 当前 SHA256 仍为 `d0c9cfee1e3ccbfed7d3a71f749769c70d98dcb7e9c2cef13cf327dd508cf7aa`，与目标版本一致。

仓库多一个 `scripts/import-course.ts`，它是源码构建/导入工具，不属于生产运行时脚本，不纳入脚本同步范围。

## 2. 生产 `deploy.sh` 缺少的两段

生产旧版只到 `assert_migration_history_not_ahead`，缺少：

1. 0005 `roles.sql` 的哈希与 manifest `rolesSqlSha256` 交叉校验，以及三张新表的静态授权检查；
2. 迁移后 `FAIL_STAGE="db-privileges"; ./scripts/assert-db-roles.sh` 强制门禁。

上一批部署实际跑的是旧脚本，`assert-db-roles.sh` 是人工补执行。本次把“人工步骤”变成部署事务内的强制步骤。

## 3. 本次仓库改动

### 3.1 新脚本 `scripts/check-deploy-scripts.sh`

只读校验，输入为 release manifest：

- manifest 必须有 `commit`；
- `deployScriptsVersion` 必须等于 `commit`；
- `deployScriptsSha256` 必须覆盖 10 个运行时脚本；
- 每个脚本的当前 SHA256 必须与 manifest 完全一致；
- 缺脚本、缺条目、版本不一致、任意哈希漂移都退出非 0，不修改生产状态。

校验范围：`deploy.sh`、`lib.sh`、`check-deploy-scripts.sh`、`assert-db-roles.sh`、`db-bootstrap-roles.sh`、`backup.sh`、`rollback.sh`、`recover.sh`、`restore.sh`、`monitor.sh`。

### 3.2 `deploy.sh` 接入

- 在镜像/清单校验之后、任何 PENDING 状态之前调用 `check-deploy-scripts.sh`；
- 失败直接 `die`，不会进入部署成功路径；
- `assert-db-roles.sh` 位于迁移后、应用启动前，`FAIL_STAGE=db-privileges`；`set -e` 失败会由既有 EXIT trap 写 `FAILED`，绝不会写 `SUCCESS`；
- 保留既有备份、状态提交、不可变 digest、release.json 原子切换与回滚机制，不改变部署架构。

### 3.3 CI 发布清单

`pipeline.yml` 的 `release-manifest.json` 新增：

```json
{
  "deployScriptsVersion": "<commit>",
  "deployScriptsSha256": {
    "scripts/deploy.sh": "<sha256>",
    "scripts/lib.sh": "<sha256>",
    "scripts/check-deploy-scripts.sh": "<sha256>",
    "...": "..."
  }
}
```

同时新增隔离演练：哈希漂移必须失败、`deployScriptsVersion` 与 `commit` 不一致必须失败。原有 3 个 manifest 字段（commit、两个 digest、rolesSqlSha256）保持不变。

## 4. 同步生产脚本的待批准步骤

获批后才执行，且只动 `/opt/synapseai/scripts`：

1. 再次确认备份 `scripts-pre-p2-07-20261130T035800Z` 完整；
2. 从合并后的 main 检出精确 commit，复制 `deploy.sh` 与 `check-deploy-scripts.sh` 到生产 `scripts/`；
3. 逐文件 `sha256sum` 对比仓库与生产，确认 10 个脚本一致；
4. 用该 commit 的正式 manifest 执行 `./scripts/deploy.sh <app> --migrate-image <migrate> --manifest <manifest> --dry-run`，确认脚本门禁 PASS 且不写 `state/`、`images.env`、`release.json`；
5. 仅在批准后执行正式部署，`assert-db-roles.sh` 必须由 `deploy.sh` 自动调用并通过；
6. 部署后核对 `deploy-state.json=SUCCESS/completed`、release.json 不变或指向已批准版本。

未获批前不覆盖生产 `deploy.sh`。

## 5. 隔离验证结果（本轮）

### 5.1 静态与门禁单元验证

- `bash -n`：`check-deploy-scripts.sh`、`deploy.sh` 通过。
- 正向：10 个脚本与测试 manifest 一致，PASS。
- 负向：向 `lib.sh` 追加一行后，立即报 `部署脚本哈希漂移` 并退出非 0；恢复后 PASS。
- 版本负向：`deployScriptsVersion` 与 `commit` 不一致时拒绝。
- YAML：`pipeline.yml` 可解析。

### 5.2 隔离 dry-run（新版 `deploy.sh`）

在本地隔离目录构造生产形态环境（临时 `STATE_DIR`、临时 env、临时 manifest、两份带 OCI 标签的本地演练镜像），执行：

```bash
GITHUB_ACTIONS=true DEPLOY_ENV=production \
STATE_DIR=/tmp/p2-07-dryrun/state \
DEPLOY_LOCK=/tmp/p2-07-dryrun/deploy.lock \
ENV_FILE=/tmp/p2-07-dryrun/env \
COMPOSE_FILE=compose.prod.yaml \
./scripts/deploy.sh <app-tag> --migrate-image <migrate-tag> \
  --manifest /tmp/p2-07-dryrun/manifest.json --dry-run --test-mode
```

结果：退出 0，`check-deploy-scripts.sh` 输出 `PASS: 10 个部署脚本`，随后打印计划并退出。对 `STATE_DIR` 下全部文件做执行前后快照，`diff` 为空，未生成 `deploy-state.json`、`images.env`、`release.json`。

证据：`/tmp/p2-07-dryrun/dryrun.txt`、`/tmp/p2-07-dryrun/before.txt`、`/tmp/p2-07-dryrun/after.txt`。

### 5.3 `assert-db-roles.sh` 失败状态机演练

用隔离临时状态目录调用实际 `scripts/assert-db-roles.sh`，让其在无可用 postgres 服务时失败；EXIT trap 与 `deploy.sh` 使用同一 `set_state` 机制。结果：

- 门禁退出码 1；
- `deploy-state.json` 为 `FAILED / db-privileges`；
- `deploy-history.log` 仅 PENDING + FAILED，`SUCCESS` 计数为 0。

证据：`/tmp/p2-07-gate/gate.txt`、`/tmp/p2-07-gate/state/deploy-state.json`。

### 5.4 生产只读核对

未在生产执行部署或覆盖脚本。生产只读快照：

- `/opt/synapseai/scripts/deploy.sh` 仍为 `f11cca389b1aa5b52e2a9e51e8a380d56fc89cf827ea7eb69f600f3e02cd03ae`；
- `deploy-state.json` 仍为 `SUCCESS / completed / 4830f028...`；
- `roles.sql` 仍为 `d0c9cf...`；
- 脚本备份目录 20 个文件完整。

生产 `deploy-state.json` / `release.json` / `roles.sql` 本轮均无写入。

## 6. 边界

不修改 Cloudflare、Tunnel、Caddy、sing-box、宿主机网络、防火墙；不重新设计部署系统；不扩大平台功能。
