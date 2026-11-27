# syntax=docker/dockerfile:1
# ---------------------------------------------------------------------------
# R02/R15 平台兼容策略（ARM64 原生依赖）
#   1. Prisma 7 使用 Rust-free Client（纯 TS/JS + 内置 WASM 查询编译器），不再有
#      平台专用查询引擎二进制；因此「BUILDPLATFORM(amd64) 上构建、目标平台 ARM64
#      上运行」成立，运行镜像内不存在任何 amd64 原生模块。
#   2. 依赖安装、prisma generate、esbuild 打包均在 BUILDPLATFORM 完成，产物平台无关。
#   3. 运行镜像基于目标平台 node:22-alpine（digest 固定，多架构）。
#   4. ARM64 验证分两层：
#      - prisma/arm64-check.mjs         pg 驱动层：连通性、约束、事务原语（主镜像内）
#      - prisma/arm64-prisma-check.ts   Prisma 业务层：构建期打包为纯 JS（arm64test
#        阶段），在 ARM64 容器内真实调用 Prisma Client 与 src/server/db/posts.ts
#      tsx 依赖 esbuild 原生二进制，不能在 ARM64 容器内运行，故业务层验证必须走
#      打包产物，不能用 tsx。
#   5. 若后续引入需要原生编译的依赖（bcrypt、sharp 等），必须整体改为
#      `FROM --platform=$TARGETPLATFORM` 安装依赖，不得把 amd64 二进制复制进 arm64 镜像。
# ---------------------------------------------------------------------------

# node:22-alpine 多架构 manifest digest（含 linux/amd64 与 linux/arm64/v8）
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS base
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

# 构建期打包 ARM64 业务测试（esbuild 仅存在于构建阶段，不进入运行镜像）
FROM base AS check-bundler
COPY --from=deps /app/node_modules ./node_modules
COPY --from=prisma-client /app/src/generated ./src/generated
COPY package.json tsconfig.json ./
COPY prisma ./prisma
COPY src ./src
COPY scripts/build-arm64-check.mjs ./scripts/
RUN pnpm arm64:check:build

# 构建期打包管理员 CLI（P1-04C）：纯 JS + external pg，供迁移镜像执行
FROM base AS admin-bundler
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY scripts ./scripts
COPY src ./src
RUN node scripts/build-admin-cli.mjs

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY --from=prisma-client /app/src/generated ./src/generated
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN mkdir -p public && pnpm build

# ---------------------------------------------------------------------------
# 应用运行镜像（目标平台）
# ---------------------------------------------------------------------------
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -g 1001 -S nodejs && adduser -u 1001 -S nextjs -G nodejs
WORKDIR /app
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/prisma/arm64-check.mjs ./prisma/arm64-check.mjs
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/healthz >/dev/null 2>&1 || exit 1
CMD ["node", "server.js"]

# ---------------------------------------------------------------------------
# ARM64 Prisma 业务层验证镜像（一次性任务，不发布、不对外服务）
#   只包含 node + 打包后的纯 JS 检查，用于在真实 linux/arm64 容器内验证
#   Prisma Client 与业务访问层，避免 QEMU 模拟下用 pg 驱动替代 Prisma 的伪验证。
# ---------------------------------------------------------------------------
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS arm64test
WORKDIR /app
COPY --from=check-bundler /app/dist-arm64/prisma-check.cjs ./prisma-check.cjs
USER 1001:1001
CMD ["node", "prisma-check.cjs"]

# ---------------------------------------------------------------------------
# 迁移镜像（一次性任务，不对外提供服务）
#   发布为 <commit>-migrate：包含 Prisma CLI、schema、migrations、seed、ARM64 冒烟脚本。
#   迁移流程与应用启动完全分离，由 deploy.sh / rollback.sh 显式调用。
# ---------------------------------------------------------------------------
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS migrator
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
COPY --from=admin-bundler /app/dist-admin ./dist-admin
RUN chown -R 1001:1001 /app
USER 1001:1001
# 直接调用 Prisma CLI 入口，不依赖运行时再经 corepack 下载 pnpm
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]
