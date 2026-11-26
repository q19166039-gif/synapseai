# AGENTS.md · 协作与工程约定

本文件面向参与本仓库的 AI / 自动化代理。

## 分支与提交

- `main` 为稳定分支，禁止强制推送。
- 功能开发走 `feature/*` 分支，一项任务一个独立 commit，通过 PR 合并。
- 合并前必须通过 `.github/workflows/pipeline.yml` 全部必需检查（lint / typecheck / vitest / build / e2e / 密钥扫描 / 依赖审计 / Caddyfile / 编排静态校验）与代码评审。

## 禁止

- 提交 `.env`、真实数据库、Token、私钥、日志、附件私密数据。
- 修改或重启大阪服务器的 `sing-box.service`（家庭代理依赖）。
- 在大阪服务器上执行 Next.js 生产构建（构建在 CI 完成）。
- 使用 `latest` 等可变标签部署；生产必须使用完整镜像 digest（compose.prod.yaml + deploy.sh 强制）。
- 以静态假数据掩盖未实现功能；为通过测试而弱化安全限制。

## 约定

- 所有外部输入在服务端校验，不只依赖浏览器校验。
- 数据库中的 Markdown 视为不可信数据，不按 MDX/JS 执行。
- 时间统一 UTC 存储；多表写入使用事务。
- 敏感配置进入服务器 `/etc` 或 compose `.env`（600），永不进仓库。
- 目录按业务域拆分（posts / categories / tags / auth / search / markdown），禁止单文件巨型应用。

## 关键路径

| 用途 | 路径 |
|---|---|
| 仓库（开发机 Kali） | `~/projects/synapseai` |
| 部署目录（大阪） | `/opt/synapseai`（compose、data、backups、scripts、logs） |
| 隧道服务（大阪） | `synapseai-tunnel.service`，token 文件 `/etc/cloudflared/tunnel-token` |
| 公网入口 | `https://blog.synapseai.dpdns.org`（CF Tunnel 回源 `127.0.0.1:8000`） |
