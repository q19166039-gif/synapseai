# 第一阶段验收清单

第一阶段（基础架构与内容闭环）以 P1-08～P1-09 生产验收 PASS 为结束基线；P1-10～P1-12 为收尾批次，完成后等待独立审查。

## 已完成并验证

- [x] 大阪服务器：Docker/Compose、cloudflared、私有仓库、旧站备份
- [x] 三服务 compose：Caddy / app / PostgreSQL 17
- [x] Cloudflare Tunnel + 公网 HTTPS + HSTS
- [x] 首页、文章列表/详情、分类、标签、中文检索、404、主题切换
- [x] Markdown 清洗、代码高亮、KaTeX、Mermaid 安全渲染
- [x] 单管理员认证、会话、CSRF、限流/锁定、密码重置 CLI
- [x] 后台文章草稿/发布/归档/恢复、分类标签、操作日志
- [x] CI：lint/typecheck/unit/integration/build/e2e/caddy/audit，GHCR linux/arm64
- [x] 发布清单、CI artifact 校验、部署锁、release 状态机
- [x] CSP nonce（Report-Only 与 enforce 均零违规）
- [x] RSS、sitemap、robots、favicon、公开可见性过滤
- [x] 备份/恢复/恢复演练、systemd 定时器、轻量监控脚本

## 本批次验证

- 98/98 单元测试、49/49 Playwright E2E、60/60 真实 PostgreSQL 集成测试。
- 真实 Caddy 容器健康路径测试通过。
- 备份 + 恢复前后 posts=153、audit_logs=1011；恢复演练 7 表行数与字段哈希一致。
- 生产库恢复保护拒绝非 test/drill 库。

## 尚未完成（不冒充通过）

- [ ] 生产部署本批次；生产仍无 CSP、`/rss.xml` 仍 404。
- [ ] 生产域名 CSP 浏览器复验、备份/监控 timer 安装验收。
- [ ] ARM64 镜像级本地验证（由 PR CI 完成）。
- [ ] 部署/回滚/从仓库重建演练。
- [ ] 异地加密备份与外部告警（需用户另行授权）。
- [ ] 正式内容发布（等待用户确认）。

> 勾选以实际运行结果为准，不以“代码看起来没问题”代替验证。详细证据见 `docs/p1-10-12/README.md`。
