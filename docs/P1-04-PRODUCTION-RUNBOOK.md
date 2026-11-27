# P1-04 生产上线准备与验收手册

适用版本：PR #12 最终审查通过后。
原则：**未得到最终合并确认前，不合并、不部署、不创建生产管理员。**
禁止把密码、Token、连接串粘贴到聊天、Issue、PR 或命令历史。

## 1. 必须由用户亲自执行的操作

以下操作涉及账号权限或秘密，必须在用户自己的终端/浏览器完成：

- [ ] 在 Cloudflare Zero Trust 控制台轮换 Tunnel Token，并把新 Token 直接写入大阪服务器的 600 文件。
- [ ] 在 GitHub 创建仅 `read:packages` 的 GHCR 拉取凭据，并只配置到大阪服务器。
- [ ] 在 GitHub 创建独立的 `Actions: read` 凭据，供部署脚本查询 CI 状态；不与 GHCR 凭据共用。
- [ ] 在服务器生成生产 `SYNAPSE_PROXY_SECRET`，写入 600 的 `.env`，不经过聊天或命令参数。
- [ ] 确认生产 `APP_ORIGIN` 为 `https://blog.synapseai.dpdns.org`（必须与 Caddy/Cloudflare 公网域名一致）。
- [ ] 创建一次性管理员密码文件（600），执行 CLI 初始化，随后立即删除密码文件。
- [ ] 最终确认合并 PR #12、执行生产部署、创建正式管理员。

## 2. Cloudflare Tunnel Token 轮换

目标：保持单一 cloudflared 连接器，不改变 Tunnel ID、DNS、回源路径和 sing-box。

1. 在 Cloudflare Zero Trust 控制台找到现有 Tunnel，执行 Token 轮换/重新生成。
2. 在大阪服务器准备新 Token 文件（不要回显、不要写入 shell 历史）：

```bash
sudo install -m 600 /dev/null /etc/cloudflared/tunnel-token.new
sudoedit /etc/cloudflared/tunnel-token.new   # 粘贴新 Token 后保存
sudo chown root:root /etc/cloudflared/tunnel-token.new
```

3. 替换旧 Token 并重启单一服务：

```bash
sudo mv /etc/cloudflared/tunnel-token.new /etc/cloudflared/tunnel-token
sudo chmod 600 /etc/cloudflared/tunnel-token
sudo systemctl restart cloudflared
```

4. 验收：

```bash
systemctl is-active cloudflared
systemctl is-enabled cloudflared
systemctl show cloudflared -p Restart --value
pgrep -af '[c]loudflared' | wc -l          # 期望 1
systemctl is-active synapseai-tunnel       # 期望 inactive（旧 unit 不得重新启用）
curl -sS -o /dev/null -w '%{http_code} %{size_download}\n' https://blog.synapseai.dpdns.org/
```

期望：`active`、`enabled`、`Restart=always`、连接器进程 1、公网 200、页面大小与发布前基线一致；不重启宿主机，不动 sing-box。

## 3. GHCR `read:packages` 最小权限

1. 在 GitHub 创建独立凭据，只授予 `read:packages`，并限制到本仓库（不要使用 `write:packages` 或全仓库 PAT）。
2. 在大阪服务器写入 600 文件（不要粘贴到聊天）：

```bash
sudo install -m 600 /dev/null /opt/synapseai/ghcr.env
sudoedit /opt/synapseai/ghcr.env
# GHCR_USER=<github-user>
# GHCR_TOKEN=<read:packages-token>
```

3. 登录（Token 从文件读取，不出现在命令行）：

```bash
set -a; . /opt/synapseai/ghcr.env; set +a
printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
unset GHCR_TOKEN
```

4. 验收：`docker pull` 一个已知 digest 成功；`docker logout` 后确认旧凭据不能拉取。

## 4. Actions `read` 独立凭据

部署脚本需要读取目标 commit 的 main CI 结论，不能复用 GHCR 凭据。

1. 在 GitHub 创建独立细粒度凭据，只授予 `Actions: read`（必要时再加最小 `Contents: read` 读取 commit）。
2. 写入服务器 600 文件：

```bash
sudo install -m 600 /dev/null /opt/synapseai/github.env
sudoedit /opt/synapseai/github.env
# GITHUB_TOKEN=<actions-read-token>
```

3. 验证（不回显 Token）：

```bash
set -a; . /opt/synapseai/github.env; set +a
curl -fsS -H "Authorization: Bearer $GITHUB_TOKEN" \
  https://api.github.com/repos/q19166039-gif/synapseai/actions/runs?per_page=1 \
  | jq -r '.workflow_runs[0] | [.head_sha,.status,.conclusion] | @tsv'
unset GITHUB_TOKEN
```

## 5. `0002_auth` 迁移与回退兼容性

### 变更内容

- `sessions.last_used_at`：新增 `NOT NULL DEFAULT CURRENT_TIMESTAMP`。
- 新表 `login_attempts`：唯一 `key_hash`、失败计数、窗口、锁定时间。
- 新表权限由 `scripts/postgres/roles.sql` 授予 `synapseai_app`；审计表仍只允许 `SELECT/INSERT`。

### 部署前检查

```bash
# 使用迁移账户，不输出连接串
DATABASE_URL="$MIGRATION_DATABASE_URL" pnpm db:status
# 或镜像内
docker compose -f /opt/synapseai/compose.prod.yaml --profile tools run --rm \
  migrator node node_modules/prisma/build/index.js migrate status
```

必须显示没有失败迁移；若有“数据库领先于代码”的迁移，停止部署，先核对发布版本。

### 回退兼容性

- `0002` 只做**追加**：旧应用镜像不读取 `login_attempts`，也不要求 `last_used_at`，因此“先迁移、后切应用”以及“应用回滚到旧 digest、数据库保留 0002”都兼容。
- 生产回滚只切换应用/迁移镜像，**不执行 `migrate reset`、不删表、不删列、不 `pg_restore`**。
- 不提供自动 down migration；若必须删除新表/列，只能在应用回滚、完整备份、人工评审后单独执行 DBA 变更，并接受锁定记录丢失。
- 迁移前由 `deploy.sh` 强制备份；失败时状态机保留 `FAILED`，不盲目回退数据库。

### 迁移后验证

```bash
# 在 postgres 容器内执行，连接串从受保护环境读取
psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
\d+ sessions
\d+ login_attempts
SELECT table_name, privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'synapseai_app'
  AND table_name IN ('sessions','login_attempts','audit_logs')
ORDER BY table_name, privilege_type;
SQL
```

期望：`sessions.last_used_at` 存在且非空默认；`login_attempts` 有唯一索引；`synapseai_app` 对业务表有 DML、对 `audit_logs` 只有 SELECT/INSERT。

## 6. `APP_ORIGIN` 与代理共享密钥

`APP_ORIGIN` 固定为 `https://blog.synapseai.dpdns.org`，必须与 Cloudflare 公网域名、Caddy Host 完全一致。生产 `.env` 不得有路径、查询、末尾斜杠或测试域名。

在服务器生成 32 字节随机密钥并写入 600 的 `.env`（不经过聊天/命令行参数）：

```bash
sudo cp -a /opt/synapseai/.env /opt/synapseai/.env.bak.$(date +%s)
sudo bash -c '
set -euo pipefail
SECRET=$(openssl rand -hex 32)
ENV=/opt/synapseai/.env
sed -i "/^SYNAPSE_PROXY_SECRET=/d" "$ENV"
printf "SYNAPSE_PROXY_SECRET=%s\n" "$SECRET" >> "$ENV"
unset SECRET
chmod 600 "$ENV"
'
```

验收：

```bash
sudo grep -E '^(APP_ORIGIN|TRUST_PROXY_HEADERS|COOKIE_SECURE)=' /opt/synapseai/.env
# 只打印长度，不打印密钥本身
sudo awk -F= '/^SYNAPSE_PROXY_SECRET=/{print "proxy_secret_length=" length($2)}' /opt/synapseai/.env
```

期望：`APP_ORIGIN=https://blog.synapseai.dpdns.org`、`TRUST_PROXY_HEADERS=1`、`COOKIE_SECURE=1`、密钥长度 ≥64 个十六进制字符；`compose.prod.yaml` 的 app 与 Caddy 读取同一值。

## 7. 管理员初始化（部署后）

只在迁移完成、应用 healthz/readyz 通过后执行。密码不写入仓库、CI、聊天或命令行参数。

```bash
sudo install -d -m 700 /opt/synapseai/secrets
sudo install -m 600 /dev/null /opt/synapseai/secrets/admin-pass
read -rsp '管理员密码（至少12位，字母+数字）：' ADMIN_PW; echo
printf '%s' "$ADMIN_PW" | sudo tee /opt/synapseai/secrets/admin-pass >/dev/null
unset ADMIN_PW
sudo chmod 600 /opt/synapseai/secrets/admin-pass

sudo docker compose -f /opt/synapseai/compose.prod.yaml --profile tools run --rm \
  -v /opt/synapseai/secrets/admin-pass:/run/secrets/admin-pass:ro \
  -e ADMIN_PASSWORD_FILE=/run/secrets/admin-pass \
  -e NODE_ENV=production \
  migrator node dist-admin/admin-cli.cjs init --email admin@example.com

sudo shred -u /opt/synapseai/secrets/admin-pass
```

CLI 会强制校验数据库 `current_user = synapseai_migrator`；若使用应用账户、超级用户或其他角色会直接失败。`init` 不会覆盖已存在账户，改密使用 `reset`。

## 8. 部署后验收

- [ ] `main` CI 全绿，正式 ARM64 镜像与 `release-manifest.json` 已发布。
- [ ] `deploy.sh` 使用完整 digest，未使用标签；备份、迁移、healthz/readyz 均成功。
- [ ] `login_attempts` 表、`sessions.last_used_at` 字段和 `synapseai_app` 权限符合第 5 节。
- [ ] 公网 HTTPS 登录成功；Cookie 为 `__Host-synapseai_session` / `__Host-synapseai_csrf`，带 `Secure`，无 Domain。
- [ ] 缺少 Origin 的状态请求被拒绝；正常同源登录/改密成功。
- [ ] 退出后旧会话失效；改密后其他设备会话失效；未登录访问 `/admin` 被拒绝。
- [ ] 代理共享密钥不出现在响应、容器日志、浏览器源码或仓库文件；只存在于 600 的 `.env`。
- [ ] 在大阪原生 ARM64 上测 scrypt 耗时与 RSS（用独立基准脚本，不读取生产密码）。
- [ ] `sing-box` PID、监听端口、路由规则保持不变；未重启宿主机。

## 9. 原生 ARM64 scrypt 基准（只测 CPU/内存，不接触生产账号）

```bash
/usr/bin/time -v node -e '
const { scryptSync } = require("node:crypto");
const salt = Buffer.alloc(16, 7);
const t = process.hrtime.bigint();
for (let i = 0; i < 3; i++) scryptSync("benchmark-only", salt, 32, { N: 32768, r: 8, p: 3, maxmem: 67108864 });
console.log("scrypt_3x_ms=" + Number(process.hrtime.bigint() - t) / 1e6);
'
```

记录 `Elapsed`、`Maximum resident set size`，与 CI `arm64-runtime` 的 QEMU 数据区分；生产验收以大阪原生值为准。
