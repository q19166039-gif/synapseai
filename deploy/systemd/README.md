# cloudflared systemd 托管（P1-04A）

## 目标

把大阪服务器上原本由人工启动的 `cloudflared` 独立进程纳入 systemd 托管，实现：

- 异常退出自动重启（`Restart=always`）
- 开机自启（`WantedBy=multi-user.target`）
- 全机只允许一个目标 Tunnel 连接器进程，避免重复连接

## 约束

- 继续使用现有 `/usr/local/bin/cloudflared` 与 `/etc/cloudflared/tunnel-token`（root:root 600）
- 不修改 Token、DNS、Tunnel ID 或回源地址（回源仍是 Caddy `127.0.0.1:8000`）
- Token 不以任何形式写入 unit、仓库、命令行参数或日志
- 不重启宿主机；不触碰 sing-box

## 安装步骤（在 Osaka 上执行）

```bash
sudo install -m 0644 deploy/systemd/cloudflared.service /etc/systemd/system/cloudflared.service
sudo systemd-analyze verify /etc/systemd/system/cloudflared.service
# 先停掉人工启动的进程，再交给 systemd，避免出现两个连接器
sudo pkill -TERM -f '/usr/local/bin/cloudflared --loglevel info tunnel run --token-file /etc/cloudflared/tunnel-token'
sudo systemctl daemon-reload
sudo systemctl enable --now cloudflared.service
```

## 验收

```bash
systemctl is-active cloudflared     # active
systemctl is-enabled cloudflared    # enabled
pgrep -af 'cloudflared.*tunnel run' # 只允许一行
curl -sS -o /tmp/index.html -w '%{http_code} %{size_download}\n' https://blog.synapseai.dpdns.org/
```

## 失败回退入口（保留原启动方式）

systemd 启动异常时，先 `sudo systemctl disable --now cloudflared`，再按原方式人工启动：

```bash
sudo nohup /usr/local/bin/cloudflared --loglevel info \
  tunnel run --token-file /etc/cloudflared/tunnel-token \
  >>/var/log/cloudflared.log 2>&1 &
```

回退后必须确认只有一个连接器进程，并记录切换原因。
