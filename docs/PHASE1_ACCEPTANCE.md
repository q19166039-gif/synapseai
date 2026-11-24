# 第一阶段验收清单

## 基础设施

- [x] 大阪服务器环境调查（CPU/内存/磁盘/端口/服务）
- [x] Docker 29.1.3 + Compose 2.40.3 + buildx 0.30.1
- [x] cloudflared 2026.11.2（arm64，支持 `--token-file`）
- [x] 私有仓库 + 只读 Deploy Key
- [x] 旧站备份（本机 + 大阪，异地加密，可解密验证）

## 应用骨架

- [ ] 首页 / 404 / 主题切换 / `/api/healthz`
- [ ] lint / typecheck / vitest / build / e2e 全绿
- [ ] CI 与 GHCR arm64 镜像
- [ ] compose 三服务启动 + 健康检查
- [ ] 隧道切换与公网 HTTPS 验证
- [ ] 回归：SSH / sing-box / 旧连接器未复现

> 勾选以实际运行结果为准，不以“代码看起来没问题”代替验证。
