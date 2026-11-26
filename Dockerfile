# syntax=docker/dockerfile:1
# ---------------------------------------------------------------------------
# R02 平台兼容策略（ARM64 原生依赖）
#   1. Prisma 7 使用 Rust-free Client（纯 TS/JS + WASM），不再有平台专用查询引擎
#      二进制；因此「BUILDPLATFORM(amd64) 上构建、目标平台 ARM64 上运行」成立，
#      镜像内不存在任何 amd64 原生模块。
#   2. 依赖安装与 prisma generate 在 BUILDPLATFORM 完成，但产物是平台无关代码。
#   3. 运行镜像基于目标平台 node:22-alpine；最终必须由真实 ARM64 容器执行
#      prisma/smoke.ts（初始化/认证/SELECT 1/业务表读写/事务提交回滚）。
#   4. 若后续引入需要原生编译的依赖（bcrypt、sharp 等），必须整体改为
#      `FROM --platform=$TARGETPLATFORM` 安装依赖并在目标架构生成原生模块，
#      不得把 amd64 二进制复制进 arm64 镜像。
# ---------------------------------------------------------------------------
ARG NODE_VERSION=22

FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && apk add --no-cache libc6-compat
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

# 生成 Prisma Client（Rust-free，平台无关；generate 不需要真实数据库凭据）
FROM base AS prisma-client
COPY --from=deps /app/node_modules ./node_modules
COPY package.json pnpm-lock.yaml prisma.config.ts ./
COPY prisma ./prisma
COPY tsconfig.json ./
RUN pnpm prisma generate

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY --from=prisma-client /app/src/generated ./src/generated
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN mkdir -p public && pnpm build

# ---------------------------------------------------------------------------
# 应用运行镜像（目标平台 ARM64）
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -g 1001 -S nodejs && adduser -u 1001 -S nextjs -G nodejs
WORKDIR /app
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/healthz >/dev/null 2>&1 || exit 1
CMD ["node", "server.js"]

# ---------------------------------------------------------------------------
# 迁移镜像（一次性任务，不对外提供服务）
#   发布为 <commit>-migrate：包含 Prisma CLI、schema、migrations、seed、ARM64 冒烟脚本。
#   迁移流程与应用启动完全分离，由 deploy.sh / rollback.sh 显式调用。
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS migrator
ENV NODE_ENV=production PNPM_HOME=/pnpm PATH=/pnpm:$PATH
# USER 1001 没有自己的 home 目录，corepack/pnpm 会把缓存写进 $HOME，
# 未设置时会退化到 / 导致 EACCES: mkdir '/.cache/node/corepack'
ENV HOME=/tmp
RUN corepack enable && apk add --no-cache libc6-compat
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json pnpm-lock.yaml prisma.config.ts tsconfig.json ./
COPY prisma ./prisma
COPY --from=prisma-client /app/src/generated ./src/generated
RUN chown -R 1001:1001 /app
USER 1001:1001
# 直接调用 Prisma CLI 入口，不依赖运行时再经 corepack 下载 pnpm
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]
