# 发布审计链

## 目标

一次生产发布必须能回答：

- 发布的 app 和 migrator 镜像是哪两个 digest？
- 它们对应哪个 commit？
- 哪个 CI run 真正生成了这两个 digest 的发布清单？
- 该 run 是否针对 `main`、是否成功、artifact 是否与本地清单一致？
- 部署前的锁是否由当前用户持有、是否是普通文件？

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
   - 生产模式必须有 `ciRunUrl`；测试模式可放宽网络部分。
2. **CI run 真实性校验**（`verify_manifest_ci_run`，生产强制）
   - 查询 run 元数据：`name=pipeline`、`head_sha=commit`、`head_branch=main`、`event` 为 `push` 或 `workflow_dispatch`、`conclusion=success`。
   - 下载该 run 的 `release-manifest-<commit>` artifact，解压 `release-manifest.json`。
   - 与本地清单做语义比对，防止拿同 commit 的其他成功 CI 替代。

## 发布成功后落盘

部署成功且应用/迁移均达标后：

- `publish_release_manifest` 原子写入：
  - `state/manifests/release-manifest-<commit>.json`
  - `state/release-manifest.json`
  - 兼容刷新根目录 `release-manifest.json`
- `write_release` 写入 `release.json`：
  - `current`：commit、app/migrate digest、`ciRunUrl`、`manifestPath`、`manifestSha256`
  - `previous`：上一版 current；若旧记录缺清单路径，尝试从 `state/manifests/`、`state/`、根目录的 `release-manifest-<commit|short>.json` 补齐。
- 只有 manifest 发布成功后才更新 `release.json`；失败不会留下“已发布但没有清单”的状态。

## 部署锁

`acquire_lock` 规则：

- 锁路径默认 `/var/lock/synapseai-deploy.lock`，CI 覆盖为工作区 `state/deploy.lock`。
- 必须是普通文件，不能是符号链接；所有者必须是当前 uid。
- 历史 `0664 ubuntu:ubuntu` 漂移由所有者收紧到 600。
- 使用 `exec 9>>` 打开，不截断文件；`flock -n` 成功后再校验所有权并 `chmod 600`。
- 不自动删除锁；异常退出后由人工确认再处理。

## 已知历史差异（P1-08/09）

生产 `release.json` 的 `ciRunUrl` 指向 `46054119509`，而部署清单指向 `46056418734`；commit 和 digest 相同，但来源不同。原因是旧部署脚本使用了 `verify_ci_success` 返回的任意成功 push run，而不是清单自身的 run。

本批次改为：

- 部署使用清单自带的 `ciRunUrl`；
- 生产强制走 `verify_manifest_ci_run`；
- 成功后把该清单归档到 `state/manifests/` 并写入 `release.json`。

所以下一次部署后，`release.json` 的 `ciRunUrl` 与 manifest 必须指向同一个 run；否则视为审计链缺陷。

## 演练限制

- `--test-mode` 会跳过 GitHub 网络与 artifact 校验，仅验证本地清单、镜像与 compose 流程，不能替代生产审计。
- 本批次未执行真实部署/回滚演练；真实 GitHub artifact 校验由 PR CI 与后续部署窗口验证。
