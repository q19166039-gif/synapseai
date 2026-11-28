# 真实使用指南

## 访问

- 公网：`https://blog.synapseai.dpdns.org`
- 后台：`https://blog.synapseai.dpdns.org/admin`
- 登录：`https://blog.synapseai.dpdns.org/login`
- RSS：`https://blog.synapseai.dpdns.org/rss.xml`
- Sitemap：`https://blog.synapseai.dpdns.org/sitemap.xml`

第一阶段只有一个管理员账户，不开放注册、评论或协作。

## 管理员密码

密码只存在服务器 `/opt/synapseai/secrets/admin-pass`，不写入仓库、不贴到聊天、不打印到日志。

需要重置时，在服务器 `/opt/synapseai` 下：

```bash
# 先用安全编辑器把新密码写入 /opt/synapseai/secrets/admin-pass（600，单行）
sudo docker compose -f /opt/synapseai/compose.prod.yaml --profile tools run --rm \
  -v /opt/synapseai/secrets/admin-pass:/run/secrets/admin-pass:ro \
  -e ADMIN_PASSWORD_FILE=/run/secrets/admin-pass \
  -e NODE_ENV=production \
  migrator node dist-admin/admin-cli.cjs reset --email admin@synapseai.dpdns.org
sudo shred -u /opt/synapseai/secrets/admin-pass
```

核心约束：

- CLI 不接受明文 `--password` 参数。
- 只接受 `ADMIN_PASSWORD_FILE` 指向 600 文件，或交互输入。
- CLI 会强制校验数据库 `current_user = synapseai_migrator`；应用账户或超级用户会被拒绝。
- `reset` 会撤销该账户全部会话并清除登录锁定。
- 重置后立即删除密码文件，不要把密码留在 shell history。

## 写第一篇文章

1. 登录后台，进入“文章”。
2. 新建文章，填写标题、slug、摘要、正文 Markdown。
3. 选择分类、标签；可选置顶。
4. 先“保存草稿”，在预览里检查：
   - 标题层级、代码块、表格、引用
   - KaTeX 公式
   - Mermaid 图
   - 移动端宽度
5. 确认后“发布”。发布后 slug 锁定，公开页立即可见。
6. 如需下线，使用“归档”；归档页从列表、搜索、RSS、sitemap 消失，恢复后回到发布状态。

建议第一篇用真实学习笔记，不要用占位文章；不要在生产库注入测试数据。

## 分类与标签

- 分类用于栏目导航，建议 3～8 个，避免过细。
- 标签用于交叉检索，按主题复用。
- 被文章引用的分类/标签不能删除；先改文章关联或归档文章。

## RSS

- 发布后 RSS 最多缓存 5 分钟。
- 阅读器里看不到新文章时，先等 5 分钟或强制刷新缓存。
- RSS 只含标题、链接、摘要、发布时间、分类，不含正文。

## 日常检查

```bash
# 健康
curl -fsS http://127.0.0.1:8000/api/healthz
docker compose -f compose.prod.yaml exec -T app wget -qO- http://127.0.0.1:3000/api/readyz

# 公网
curl -fsS https://blog.synapseai.dpdns.org/ | grep -o 'SynapseAI' | head -1
curl -fsS https://blog.synapseai.dpdns.org/rss.xml | head -5

# 备份状态
cat /opt/synapseai/backups/status.json

# 监控状态
cat /opt/synapseai/state/monitor-status.json
```

## 出问题时

| 现象 | 先看 |
|---|---|
| 502/523 | `systemctl status cloudflared`、`docker compose ps`、Caddy 日志 |
| 登录失败 | 账户是否锁定、密码是否刚重置、Cookie Secure/域名 |
| 发布后公网 404 | 文章是否 PUBLISHED、`publishedAt` 是否未来、Caddy/Next 日志 |
| RSS 404 | 是否已部署本批次；生产旧版本没有 `/rss.xml` |
| 备份失败 | `backups/status.json` 的 `lastError`、`backups/failures/*.log` |
| 恢复被拒 | 目标库名是否含 test/drill；生产恢复是否显式 `RESTORE_ALLOW_PRODUCTION=1` |

## 不要做

- 不要直接改生产 Caddyfile、compose、`.env` 后不回归仓库。
- 不要在生产库跑恢复演练。
- 不要把管理员密码、GitHub token、数据库口令写进文章、PR 或截图。
- 不要为了“看起来有内容”批量生成虚假文章。
