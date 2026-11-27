# SynapseAI 2.0 · P1-08～P1-09 生产部署验收报告

- 验收时间：2026-11-28 03:04–03:54（北京时间，UTC+8）
- 生产服务器：大阪 `oracle-129`（`129.225.142.141`，Ubuntu，原生 `aarch64`）
- 生产地址：<https://blog.synapseai.dpdns.org>
- 部署版本：`635125669ab91ef684f7503a3746f222b97b091b`
- 结论：**合并、ARM64 镜像、生产部署、迁移、生产只读验收、隔离环境业务回归、回滚 dry-run 均通过。生产已上线，无当前可复现的阻断性缺陷；存在 6 项非阻断技术债，见第 11 节。部署验收到此停止，等待 ChatGPT 确认。**

## 1. 结论摘要

| 门禁 | 结果 | 关键证据 |
| --- | --- | --- |
| 唯一批准 HEAD | 通过 | 合并前后均为 `47f7c74804e0a859839614d433e88c96bb5daf90` |
| PR #14 最终 CI | 通过 | Run `46052256503`：12 个必需 Job success，Publish skipped |
| Draft 解除与合并 | 通过 | GraphQL 解除 Draft，按指定 SHA 合并为 `635125669ab91ef684f7503a3746f222b97b091b` |
| main 完整 CI 与镜像 | 通过 | Push run `46054119509`（attempt 2）13/13 success；完整 dispatch run `46056418734` 13/13 success |
| 不可变 digest 部署 | 通过 | 生产 app `sha256:f56a443c…`、migrator `sha256:fa1fc475…`，未使用 latest |
| 数据库迁移 | 通过 | 2 个 migration，`Database schema is up to date!`；本轮无新增 schema |
| 备份与回滚 | 通过 | 配置归档、数据库 dump 均在部署前生成；回滚 dry-run 通过 CI 与 schema 兼容性检查 |
| 生产公开页面 | 通过 | `/`、`/posts`、`/categories`、`/tags`、`/search` 全部 200 |
| 认证与后台 | 通过 | 未登录跳转/401；管理员真实登录、退出、后台各页面正常 |
| 编辑器与 UI | 通过 | Markdown 编辑、实时预览、全屏、深浅主题、移动端均正常 |
| 健康检查隔离 | 通过 | 公网四个路径全部 404；Caddy 回环与 app 内部 200 |
| 隔离环境业务闭环 | 通过 | 真实 Chromium + 真实 PostgreSQL，完整 E2E **46/46 passed，2.7m** |
| 当前服务状态 | 通过 | app healthy；postgres healthy；Caddy/Cloudflare Tunnel 正常 |

## 2. 合并门禁

### 2.1 批准 HEAD 与最终 CI

- PR：<https://github.com/q19166039-gif/synapseai/pull/14>
- 唯一批准 HEAD：`47f7c74804e0a859839614d433e88c96bb5daf90`
- 最终 PR CI：<https://github.com/q19166039-gif/synapseai/actions/runs/46052256503>
- 结果：`success`；12 个必需 Job 全部 `success`；`Publish ARM64 Image` 按 PR 规则 `skipped`。
- 解除 Draft 前核对：远端分支精确等于批准 HEAD，PR 为 Draft、mergeable、clean；HEAD 未发生变化。

### 2.2 Draft 解除与合并

REST `PATCH /pulls/14 {draft:false}` 调用返回的对象仍为 Draft，未生效。改用 GraphQL `markPullRequestReadyForReview` 成功解除 Draft，随后使用指定 `sha=47f7c74804e0a859839614d433e88c96bb5daf90` 合并。

- 合并时间：2026-11-28 03:04:51（北京时间）
- 合并 commit（当前 main）：`635125669ab91ef684f7503a3746f222b97b091b`
- 合并前 main 基线：`d1bf13d86112efda44d1bda1d5faa577f35679d3`
- HEAD 变化：无；未触发“停止合并”条件。

## 3. main CI、镜像发布与镜像核验

### 3.1 Push pipeline：首轮一次 E2E 限流，重跑后全绿

合并触发的 push pipeline：<https://github.com/q19166039-gif/synapseai/actions/runs/46054119509>

- attempt 1：唯一失败为既有认证 E2E“恶意 next 参数不会跳出站外”。失败 URL 停在 `/login?next=%2F%252fadmin`，原因是进程内 40 次/分钟全局登录预算在串行重试下偶发触顶，不是本轮自动保存修复的业务回归。
- 对失败 Job 执行 rerun，attempt 2 结果：**13/13 success**，包括 `Playwright E2E` 与 `Publish ARM64 Image`。
- 最终 run 结论：`success`；该次 push pipeline 实际也完成了镜像发布，artifact `release-manifest-6351256…` ID `15226422420`。

### 3.2 额外完整 main dispatch

同时，为取得一次从零调度、包含完整发布清单的 main 发布运行，另对同一 main HEAD 手动 dispatch 了完整 pipeline：

- Run：<https://github.com/q19166039-gif/synapseai/actions/runs/46056418734>
- 事件：`workflow_dispatch`，ref `main`
- HEAD：`635125669ab91ef684f7503a3746f222b97b091b`
- 结果：**13/13 success**，包含全部必需检查与 `Publish ARM64 Image`
- 发布 Job ID：`140702965302`
- Release manifest artifact：`15227316851`
- 生产部署使用的是本次清单：`/opt/synapseai/release-manifest-6351256.json`

### 3.3 两次独立构建产生两组 digest

两次运行针对同一 commit 独立构建，产生不同 digest。这是本轮需要明确记录的构建可复现性问题：

| 来源 | app digest | migrator digest |
| --- | --- | --- |
| Push run `46054119509`（attempt 2） | `sha256:17bc6f8d55207e30b2fb7acb18732c38e3c5c727be5f0dddafada4286e94bb9c` | `sha256:db558fb042ff257d75b570949f8ab5869747561cc39c5a08333a06069d854605` |
| Dispatch run `46056418734`（**生产采用**） | `sha256:f56a443c5ca8e44f18193e231ed74e3c60d61e34b2cf728eee8a69e865f9d19e` | `sha256:fa1fc475294ef0b72f0d7e381df9e46ee1bada1e35e99bddff9fbff8e4eebcb4` |

生产严格按第 2 行 digest 拉取和部署；未使用任何 tag，未使用 latest。两组 digest 的发布清单都记录同一合并 commit；生产部署镜像的 revision label 已核对该 commit。

### 3.4 部署镜像核验

| 项目 | app | migrator |
| --- | --- | --- |
| 引用 | `ghcr.io/q19166039-gif/synapseai@sha256:f56a443c…` | `ghcr.io/q19166039-gif/synapseai@sha256:fa1fc475…` |
| 架构 / OS | `linux/arm64` | `linux/arm64` |
| revision label | `635125669ab91ef684f7503a3746f222b97b091b` | `635125669ab91ef684f7503a3746f222b97b091b` |
| source label | `https://github.com/q19166039-gif/synapseai` | 同左 |
| entrypoint | `docker-entrypoint.sh` | `docker-entrypoint.sh` |
| cmd | `node server.js` | `node node_modules/prisma/build/index.js migrate deploy` |

## 4. 部署前备份与迁移

### 4.1 部署前生产版本

- app：`sha256:df211ec409ae6f60d295af0465269855fbf34367b0dc2c29649c6b1d71eabbb0`
- migrator：`sha256:1038afc99f9ed98b5f1af9111555ddb368805de7658a6c0d5651774489ad6c8f`
- commit：`d1bf13d86112efda44d1bda1d5faa577f35679d3`
- 部署时间：2026-11-27 09:26:47 UTC

### 4.2 备份清单

| 备份 | 路径 | 结果 |
| --- | --- | --- |
| 配置 / release 状态 | `/opt/synapseai/backups/predeploy-20261127T193532Z/config.tar.gz` | 5352 bytes，SHA256 `c0057459bb606635d1b2442273dc1cf3c3547379171dc0f3ef5f783b1cedfa41` |
| 配置归档内容 | 同目录 | `.env`、`Caddyfile`、`compose.prod.yaml`、`release.json`、`deploy-state.json`、`images.env`、`deploy-history.log` |
| 显式数据库 dump | `/opt/synapseai/backups/20261127T193554Z/db.dump` | 26883 bytes，SHA256 `8f2041fc39696837183cd019f3a16acbcd456b91495690fe912aab88099195b5` |
| 数据库卷 | `/opt/synapseai/backups/20261127T193554Z/volumes.tar.gz` | SHA256 `3935d5d1272745459b62ac6b03a8bbcaa06fb972eb40aa0166bbd179266fd973` |
| 备份清单 | `/opt/synapseai/backups/20261127T193554Z/SHA256SUMS` | 已生成 |
| deploy 自动迁移前备份 | `/opt/synapseai/backups/20261127T193853Z` | 已生成 |

生产库当前为 0 篇文章、0 个分类、0 个标签，因此 dump 体积很小；备份完整性以 `pg_dump` 成功退出和 SHA256 校验为准。

### 4.3 迁移状态

使用生产 migrator 镜像执行 `prisma migrate status`：

```text
2 migrations found in prisma/migrations
Database schema is up to date!
```

本轮 P1-08/P1-09 没有新增 migration，部署未修改数据库结构，未执行 `migrate reset`，未恢复旧 dump。

### 4.4 部署锁异常与处置

首次 dry-run 报 `/var/lock/synapseai-deploy.lock` 无法打开，文件为 0 字节、`0664`、`ubuntu:ubuntu`，`lsattr` 无 immutable，但 root append 仍被拒绝；同目录新建文件正常。删除该零字节运行期锁文件后，脚本重新创建并正常加锁。未改动业务配置、数据库或网络。

## 5. 正式部署结果

正式 deploy 使用 `/opt/synapseai/release-manifest-6351256.json`，先 dry-run 通过，再执行：

```text
备份 → migrate deploy → 角色补授权 → compose up → healthz → 容器内 readyz → 运行镜像 ID 校验
```

- deploy 结果：`SUCCESS`
- `state/deploy-state.json`：`status=SUCCESS`、`stage=completed`、`appIsTarget=true`、`migration.status=applied`
- `updatedAt`：2026-11-27T19:39:13Z（北京时间 2026-11-28 03:39:13）
- app 容器被重建；Caddy 与 PostgreSQL 未重建
- 未重启宿主机；宿主机 uptime 80 天 6 小时，验收时 load average `0.01/0.05/0.05`

## 6. 生产配置核对

### 6.1 Compose 一致

`compose.prod.yaml` 仓库与生产完全一致：

- SHA256：`5977ef00a45878c3510ac9b94bd58f2f6d2bade415b964f0862871345a9b333d`

### 6.2 Caddyfile 存在配置漂移（非阻断，当前保护有效）

| 文件 | SHA256 |
| --- | --- |
| 仓库 `Caddyfile`（`6351256`） | `eb7af4ad0607d40ce4698345291e1d43bb322a2426525e90722646bc8182ef40` |
| 生产 `/opt/synapseai/Caddyfile` | `90eb437227f81489ff39187771c1497242fc92e30bdc00c0a5d436482503fa60` |

生产比仓库多出以下块：

```caddyfile
@public-healthz {
	path /api/healthz /api/healthz/*
	host blog.synapseai.dpdns.org
}
respond @public-healthz 404
```

影响判断：

- 当前生产 Caddy 未重建，继续 bind mount 生产现有 Caddyfile，因此 `/api/healthz` 公网 404 保护有效。
- 仓库版本没有这个 Host 条件块；若未来用仓库 Caddyfile 重建或重装 Caddy，`/api/healthz` 会变回公开 200。这是需要补回仓库的配置漂移，不能当作“已完全可复现”。
- 本轮未擅自修改仓库、Caddyfile 或 Caddy 容器，留待后续批准处理。

### 6.3 未改动的基础设施

- 未修改 Cloudflare Tunnel 配置。
- 未修改 sing-box、服务器网络、防火墙或宿主机。
- `cloudflared` 服务 `active`，`NRestarts=0`，启动时间早于本轮部署。
- Caddy 容器已运行 16 小时，PostgreSQL 容器已运行 26 小时，均未被本轮重建。

## 7. 生产验收

### 7.1 路由状态

| 路径 | 状态 | 说明 |
| --- | --- | --- |
| `/` | 200 | 公开首页 |
| `/posts` | 200 | 文章列表 |
| `/categories` | 200 | 分类 |
| `/tags` | 200 | 标签 |
| `/search?q=SynapseAI` | 200 | 中文搜索 |
| `/login` | 200 | 登录页 |
| `/admin`（未登录） | 307 | 跳转登录 |
| `/api/admin/session`（未登录） | 401 | `{"error":"未登录"}` |
| `/api/healthz` | 404 | 公网阻断 |
| `/api/readyz` | 404 | 公网阻断 |
| `/healthz` | 404 | 公网阻断 |
| `/readyz` | 404 | 公网阻断 |

未登录访问 `/admin` 跳登录页；管理员真实登录后可访问仪表盘、文章管理、分类管理、标签管理、操作审计；点击退出后再访问 `/admin` 仍跳登录页。

### 7.2 功能验收

- 公开首页、文章列表、分类、标签、搜索：正常渲染空状态。
- 管理员登录、退出、后台访问控制：正常。
- 后台仪表盘、文章管理、分类管理、标签管理、操作审计：正常。
- 新建文章页：可载入；填写标题和正文后**未保存**，仅用于界面验收。
- Markdown 编辑、实时预览、全屏、退出全屏、深色主题：正常。
- 桌面和移动端深色后台：正常。
- 生产未注入任何测试文章、分类、标签；数据库仍为 `posts=0`、`categories=0`、`tags=0`。审计表有认证事件，未产生内容写入。

### 7.3 健康检查双面验证

| 探测 | 结果 |
| --- | --- |
| 公网 `/api/healthz`、`/api/readyz`、`/healthz`、`/readyz` | 全部 404 |
| Caddy 回环 `127.0.0.1:8000/api/healthz` | 200，`{"status":"ok","service":"synapseai","version":"0.1.0"}` |
| app 容器直连 `/api/healthz` | 200 |
| app 容器直连 `/api/readyz` | 200，`{"status":"ready","database":{"ok":true,"schemaReady":true,"latencyMs":1}}` |

### 7.4 HTTPS、安全响应头与静态资源

- TLS：Let's Encrypt 签发，SAN `*.synapseai.dpdns.org`、`synapseai.dpdns.org`，有效期 2026-10-24 至 2027-01-22。
- 安全响应头：`strict-transport-security: max-age=86400`、`x-content-type-options: nosniff`、`x-frame-options: DENY`、`referrer-policy: strict-origin-when-cross-origin`、`permissions-policy: camera=(), microphone=(), geolocation=()`。
- CSP：未启用，属于既有加固缺口，不影响本轮功能验收。
- 真实 Chromium 加载首页 13 个 CSS/JS/字体/图片资源，全部非 4xx/5xx，`bad=[]`。
- 应用日志无错误；仅出现 `pg` 客户端 `client.query()` 并发调用的弃用提示，不影响请求结果。

### 7.5 生产界面截图

全部截图由生产真实 Chromium 生成，保存在 `screenshots/`。

**公开站点**

![公开首页](screenshots/01-public-home-desktop.png)

![文章列表](screenshots/02-public-posts.png)

![分类](screenshots/03-public-categories.png)

![标签](screenshots/04-public-tags.png)

![搜索](screenshots/05-public-search.png)

![公开移动端深色](screenshots/06-public-mobile-dark.png)

**管理员与后台**

![管理员登录](screenshots/07-admin-login.png)

![后台仪表盘](screenshots/08-admin-dashboard.png)

![文章管理](screenshots/09-admin-posts.png)

![分类管理](screenshots/10-admin-categories.png)

![标签管理](screenshots/11-admin-tags.png)

![操作审计](screenshots/12-admin-audit.png)

**编辑器**

![全屏编辑](screenshots/13-admin-editor-fullscreen.png)

![实时预览](screenshots/14-admin-editor-preview.png)

![深色编辑器](screenshots/15-admin-editor-dark.png)

![移动端深色后台](screenshots/16-admin-dashboard-mobile-dark.png)

## 8. 隔离环境完整业务回归

### 8.1 环境

- app：`http://127.0.0.1:3100`
- PostgreSQL：`127.0.0.1:5433/synapseai_test`
- 运行代码：`786a88d92cbf81f896243138f30bb7867c1337ae` 的 production build
- 与合并 commit `635125669ab91ef684f7503a3746f222b97b091b` 的差异：`git diff --stat` 仅 3 个 `docs/p1-08-09/*.md` 文件；`src`、`e2e`、`prisma`、`scripts`、`compose.prod.yaml`、`Dockerfile`、`package.json`、`pnpm-lock.yaml` 零差异。
- 使用真实 Chromium、真实 PostgreSQL；未使用 mock 或内存数据库。

### 8.2 结果

完整 E2E：

```text
46 passed (2.7m)
```

日志：`/tmp/p108-e2e-postdeploy.log`

关键用例与对应需求：

| 需求 | E2E 用例 | 结果 |
| --- | --- | --- |
| 文章管理、Markdown 编辑、自动保存、发布、归档、恢复 | `admin-content` #1 | 通过 |
| 已发布文章修改不自动写公开，手动更新才发布 | `admin-content` #2 | 通过 |
| 已发布 autosave Server Action 直接重放被服务端拒绝 | `admin-content` #2 内断言 | 通过：响应包含“已发布文章不支持自动保存”，数据库字段与 `updatedAt` 均未变化，公开页未出现越权正文 |
| 首次保存跳转期间新输入不丢失 | `admin-content` #3 | 通过 |
| 浏览器后退确认，取消后正文保留 | `admin-content` #4 | 通过 |
| 首次保存后的详情导航期间编辑锁定 | `admin-content` #5 | 通过 |
| 版本冲突保留旧草稿并提供人工合并 | `admin-content` #6 | 通过 |
| 连续两次版本冲突不覆盖上份草稿 | `admin-content` #7 | 通过 |
| sessionStorage 不可用仍保留草稿 | `admin-content` #8 | 通过 |
| 双存储失败仍保留内存正文并提示复制 | `admin-content` #9 | 通过 |
| 取消前进仍回到编辑器并保留正文 | `admin-content` #10 | 通过 |
| 无 Navigation API、双存储失败、连续取消 | `admin-navigation` #14 | 通过 |
| 新建保存为真实 ID 后守卫使用新 URL/state | `admin-navigation` #15 | 通过 |
| 前进取消、后续站内导航只提示一次 | `admin-navigation` #16 | 通过 |
| 干净编辑器后退不触发确认 | `admin-navigation` #17 | 通过 |
| 保存成功后继续输入且持久化失败，警告按 revision | `admin-navigation` #18 | 通过 |
| pushState 失败保留编辑器并显式告警 | `admin-navigation` #19 | 通过 |
| 确认站内离开后刷新仍触发原生保护 | `admin-navigation` #20 | 通过 |
| 公开文章 Markdown / 目录 / KaTeX / Mermaid / 恶意 HTML 过滤 | `knowledge` #34 | 通过 |
| 中文搜索排除草稿与归档 | `knowledge` #35 | 通过 |
| 移动端深色可读 | `knowledge` #37 | 通过 |
| SEO、robots、sitemap、HSTS | `knowledge` #38 | 通过 |
| 恶意 Mermaid 无脚本/事件/外链 | `knowledge` #40 | 通过 |
| 超限正文安全提示，不返回通用 500 | `knowledge` #42 | 通过 |

隔离环境的“已发布文章”提示和公开页对照截图：

![隔离环境：已发布文章自动保存提示](isolated-screenshots/17-published-editor-notice.png)

![隔离环境：手动更新后的公开文章](isolated-screenshots/18-published-public-after-update.png)

### 8.3 边界说明

生产数据库当前为空，且按批准约束不向正式库注入测试文章、分类、标签。因此：

- 生产完成只读页面、认证、后台壳层、编辑器界面、健康检查、安全头和静态资源验收。
- 文章全生命周期、草稿/自动保存、版本冲突、非法 Server Action、归档/恢复等**写路径**在隔离环境完成，未在生产执行破坏性写入。
- 两类证据不能混写为“生产数据库业务写入已验收”；本报告按实际边界分别记录。

## 9. 运行状态与资源占用

容器状态：

| 容器 | 镜像 | 状态 | 端口 |
| --- | --- | --- | --- |
| `synapseai-app-1` | `f56a443c5ca8` | Up 11 minutes (healthy) | `3000/tcp` |
| `synapseai-caddy-1` | `caddy:2.10-alpine` | Up 16 hours | `127.0.0.1:8000->8000/tcp`，容器内 80/443/2019（含 443/udp） |
| `synapseai-postgres-1` | `postgres:17-alpine` | Up 26 hours (healthy) | `5432/tcp` |

资源占用（部署后采样）：

| 容器 | CPU | 内存 | 网络 I/O | 块 I/O |
| --- | --- | --- | --- | --- |
| app | 0.01% | 111.5 MiB / 1 GiB | 346 kB / 575 kB | 397 kB / 16.4 kB |
| caddy | 0.00% | 19.63 MiB / 256 MiB | 9.49 MB / 6.68 MB | 5.66 MB / 4.1 kB |
| postgres | 1.81% | 28.9 MiB / 1 GiB | 719 kB / 519 kB | 3.71 MB / 2.79 MB |

宿主机：

- 内存：11927 MiB 总量，952 MiB 已用，10974 MiB 可用；Swap 0。
- 磁盘：`/dev/sda1` 96G，已用 15G，16%。
- uptime：80 天 6 小时；未重启。
- `cloudflared`：active，`NRestarts=0`。

## 10. 回滚目标与能力

回滚目标为部署前版本：

- app：`sha256:df211ec409ae6f60d295af0465269855fbf34367b0dc2c29649c6b1d71eabbb0`
- migrator：`sha256:1038afc99f9ed98b5f1af9111555ddb368805de7658a6c0d5651774489ad6c8f`
- commit：`d1bf13d86112efda44d1bda1d5faa577f35679d3`
- 旧镜像已保留在生产本地。

已执行 `rollback.sh --manifest release-manifest.json --dry-run`：

```text
使用 state 中记录的 previous: sha256:df211ec409ae…
CI 门禁通过: https://github.com/q19166039-gif/synapseai/actions/runs/45971354634
schema 兼容性检查通过
dry-run：校验通过，未做任何变更
```

说明：dry-run 验证了镜像存在、CI 门禁、迁移兼容性；**未执行真实回滚**。真实回滚会切换运行容器，属于破坏性操作，需另行授权。回滚按脚本语义只切镜像，不 reset 数据库、不恢复 dump。

## 11. 未解决的非阻断技术债

1. **Caddyfile 配置漂移（优先处理）**：生产多出 `@public-healthz` Host 条件 404 块，仓库 `6351256` 没有。当前生产 404 保护有效，但仓库不具备同一保护，重建 Caddy 或重装环境会退化。建议后续单独提交将该块补回仓库，并跑 `Caddyfile Validate`。
2. **同一 commit 两次构建产生不同 digest**：push run `46054119509` 与 dispatch run `46056418734` 均成功，但 app/migrator digest 不同。生产按 manifest 的不可变 digest 部署，当前无风险；但构建不是逐字节可复现，按 tag 部署会产生不可预测指向。现有规则已禁止 tag/latest，仍需保持。
3. **发布状态中的 CI URL 指向 push run**：`state/release.json` 的 `ciRunUrl` 为 `46054119509`，部署清单 `/opt/synapseai/release-manifest-6351256.json` 的 `ciRunUrl` 为 `46056418734`。两者 commit 与生产 digest均正确，属于审计链表述差异；建议后续统一 release 状态写入清单 URL。
4. **固定名发布清单仍旧**：`/opt/synapseai/release-manifest.json` 仍指上一版本，最新清单另存为 `release-manifest-6351256.json`。当前部署显式传路径，无实际影响；后续自动化若读取固定名需注意。
5. **`pg` 弃用提示**：app 启动后出现 `client.query()` 并发调用弃用警告，当前功能正常；属于依赖升级前清理项。
6. **未启用 CSP**：既有安全头完整，但无 CSP；不是本轮回归，属于后续加固项。

以上均不影响当前生产可用性与已验收功能，不构成本轮阻断。

## 12. 最终结论

- PR #14 已按唯一批准 HEAD 合并，main 完整 CI 与 ARM64 镜像发布成功。
- 生产已用不可变 digest 部署 `6351256`，迁移状态 up to date，备份与回滚目标完整。
- 公网四类健康路径全部 404，内部健康检查正常；TLS、安全头、静态资源正常。
- 生产只读功能、认证、后台、编辑器界面验收通过；写路径在隔离环境 46/46 通过。
- 当前无阻断性故障；Caddyfile 漂移与构建 digest 分裂等列为非阻断技术债。
- **部署验收完成，停止。等待 ChatGPT 确认；不启动 P1-10，不继续重构编辑器或导航守卫。**
