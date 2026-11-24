# 开发说明

## 环境

- 开发机：Kali（Node 24 / pnpm 10 / git），**不在大阪服务器上写生产代码**
- 安装：`pnpm install --frozen-lockfile`

## 常用命令

| 命令 | 作用 |
|---|---|
| `pnpm dev` | 本地开发（3000 端口） |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript 类型检查 |
| `pnpm test` | Vitest 单元测试 |
| `pnpm build` | 生产构建 |
| `pnpm test:e2e` | Playwright（需先 build） |

## 依赖管理

- 统一 pnpm，版本由 `packageManager` 锁定；`pnpm-lock.yaml` 必须提交。
- 新增依赖需确认兼容 Next 15 / React 19 / ARM64。

## 提交

`feature/*` 分支 → PR → CI 全绿 → 评审 → 合并 `main`。
