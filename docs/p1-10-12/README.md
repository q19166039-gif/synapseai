# P1-10～P1-12 第一阶段收尾文档

本目录是第一阶段收尾施工批次的工程记录。批次完成后只创建 PR，**不合并、不部署**，生产保持 P1-08～P1-09 验收时的 `SUCCESS` 状态，等待 ChatGPT 独立源码审查。

## 文档索引

| 文档 | 内容 |
|---|---|
| [CONFIGURATION.md](./CONFIGURATION.md) | 仓库/生产配置边界、健康路径、漂移检查 |
| [RELEASE-AUDIT.md](./RELEASE-AUDIT.md) | 发布清单、CI run/artifact 校验、部署锁、release 状态 |
| [SECURITY-CSP.md](./SECURITY-CSP.md) | CSP nonce 策略、Report-Only/enforce 验证、剩余风险 |
| [RSS-PUBLIC.md](./RSS-PUBLIC.md) | RSS 与公开站点可见性规则 |
| [BACKUP-MONITORING.md](./BACKUP-MONITORING.md) | 备份保留、恢复保护、恢复演练、监控项与定时器 |
| [USAGE-GUIDE.md](./USAGE-GUIDE.md) | 真实登录、写作、发布、归档、RSS 与日常运维 |
| [ARCHITECTURE-HANDOVER.md](./ARCHITECTURE-HANDOVER.md) | 架构、数据流、运维交接与凭据边界 |
| [PHASE1-FEATURES-RISKS-PHASE2.md](./PHASE1-FEATURES-RISKS-PHASE2.md) | 第一阶段功能清单、已知风险、第二阶段准备 |

## 本批次验证结果

以下均为 2026-11-28 在本地隔离环境实际执行的结果。

| 项目 | 结果 | 证据 |
|---|---|---|
| `pnpm lint` | 通过 | ESLint 无输出 |
| `pnpm typecheck` | 通过 | `tsc --noEmit` 退出 0 |
| 单元测试 | **98/98 通过**，11 个文件 | Vitest |
| 生产构建 | 通过，路由含 `/rss.xml`、`/icon.svg` | `pnpm build` |
| 真实 Caddy 容器 HTTP | 通过 | `scripts/caddy-runtime-test.sh` |
| Playwright E2E（enforce CSP） | **49/49 通过** | `e2e/` 全量，1.1 分钟 |
| CSP Report-Only 浏览器验证 | 3/3 通过，零 `securitypolicyviolation` | `EXPECT_CSP_MODE=report-only` |
| CSP enforce 浏览器验证 | 3/3 通过，零违规 | 同上，enforce |
| 真实 PostgreSQL 集成测试 | **60/60 通过** | 独立库 `synapseai_integration_test` |
| 真实备份 + 恢复脚本 | 通过，恢复前后 posts=153、audit_logs=1011 | `backup.sh` / `restore.sh` |
| 恢复演练 | 通过，7 表行数与字段哈希一致，唯一约束/外键仍生效 | `db-restore-drill.sh --mode direct` |
| 监控脚本 | 8/10 通过；`cloudflared` 与 `journal_disk` 为本地环境预期失败 | `monitor.sh` 本地 3100 |
| 生产库保护 | 拒绝恢复，退出 1 | `restore.sh` 对非 test/drill 库名拦截 |
| ARM64 容器 | 未完成 | PR CI `arm64-runtime` 因 GitHub 账户支付/额度失败未启动 |
| 部署/回滚演练 | **通过** | 本地隔离 compose：空库首次部署、重复部署、dry-run、recover、rollback、锁权限收紧 |
| 从仓库重建环境 | 部分通过 | 用仓库源码构建 app/migrator 镜像并在空库完成首次部署；基础镜像使用加速地址，未覆盖 ARM64 与公网 TLS |

## 生产影响

- 本批次未修改生产文件、未部署、未重启服务。
- 生产仍无 CSP；`/rss.xml` 仍 404；Caddy 仍只有原 `@public-healthz` 规则。这些变化只在 PR 合并并部署后生效。
- 生产只读核对只用于确认现状，不写入生产数据。

## 独立审查入口

建议审查顺序：

1. `scripts/lib.sh` 的清单校验、CI artifact 比对、部署锁。
2. `scripts/deploy.sh` 的 manifest 发布顺序与失败语义。
3. `src/middleware.ts` + `src/lib/csp.ts` 的 nonce 生成与响应头。
4. `src/lib/rss.ts` + `src/server/db/posts.ts` 的公开过滤。
5. `scripts/backup.sh` / `restore.sh` 的保留、校验与生产库保护。
6. `Caddyfile` 与 `scripts/caddy-runtime-test.sh` 的 Host/路径边界。
