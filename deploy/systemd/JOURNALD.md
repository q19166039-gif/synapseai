# journald 容量管理（P1-FINAL）

## 目标

生产 `journal` 当前约 849.2 MiB，监控阈值 1 GiB。通过独立 drop-in 设定：

- `SystemMaxUse=512M`
- `SystemKeepFree=2G`

不删除 journal 文件，不清除应用审计记录，不修改 sing-box，不重启宿主机。

## 2026-11-29 审查前只读基线（大阪生产）

- `journalctl --disk-usage`：约 `849.2M`
- `systemd-analyze cat-config systemd/journald.conf`：`SystemMaxUse=` 与 `SystemKeepFree=` 均为注释空值
- `/etc/systemd/journald.conf.d/`：没有现成 `*.conf`
- `systemd-journald`：`active`
- 未应用本模板，未重启 journald，未删除任何日志

该基线说明当前没有更严格的 journald 容量配置；应用前仍需按下方步骤重新检查，防止部署期间被其他变更覆盖。

## 本轮边界

- 本轮只把模板与安装/撤销说明纳入仓库。
- **代码审查通过并取得部署授权前，不修改生产 `/etc/systemd/journald.conf.d/`，不重启 `systemd-journald`。**

## 安装前检查（生产）

```bash
sudo journalctl --disk-usage
sudo systemd-analyze cat-config systemd/journald.conf | sed -n '1,220p'
sudo systemctl show systemd-journald -p FragmentPath -p DropInPaths
sudo find /etc/systemd/journald.conf.d -maxdepth 1 -type f -name '*.conf' -print 2>/dev/null
```

确认现有 `/etc/systemd/journald.conf` 与 drop-in 中没有比 `512M / 2G` 更严格的配置；如有更严格值，以更严格值为准并先报告，不直接覆盖。

## 安装

```bash
sudo install -d -m 0755 /etc/systemd/journald.conf.d
sudo install -m 0644 deploy/systemd/journald/60-synapseai.conf \
  /etc/systemd/journald.conf.d/60-synapseai.conf
sudo systemd-analyze cat-config systemd/journald.conf | grep -E 'SystemMaxUse|SystemKeepFree'
sudo systemctl restart systemd-journald
```

`60-synapseai.conf` 的文件名按字典序晚于默认 `journald.conf`，可覆盖默认值；不会覆盖更晚的 drop-in。

## 验证

```bash
systemctl is-active systemd-journald
sudo journalctl --disk-usage
sudo journalctl -n 20 --no-pager
sudo systemd-analyze cat-config systemd/journald.conf | grep -E 'SystemMaxUse|SystemKeepFree'
```

- journald `active`
- 新写入日志可查询
- `SystemMaxUse=512M`、`SystemKeepFree=2G` 生效
- 磁盘占用不会立即强制截断到 512M；systemd 会在容量压力/轮转时执行上限，当前值应逐步下降
- 不执行 `rm -rf /var/log/journal`、`journalctl --vacuum-time=...` 等手工清理；如需清理必须另行授权

## 撤销

```bash
sudo rm -f /etc/systemd/journald.conf.d/60-synapseai.conf
sudo systemctl restart systemd-journald
sudo systemd-analyze cat-config systemd/journald.conf | grep -E 'SystemMaxUse|SystemKeepFree' || true
```

撤销只移除本项目的 drop-in，不删除已有日志。

## 与监控的关系

`monitor.sh` 的 `journal_disk` 阈值仍为 1 GiB；配置生效后应显著低于该阈值。若发现真实异常，报告 `journalctl --disk-usage`、`systemd-analyze cat-config` 与 journald 状态，不扩大本轮整改范围。
