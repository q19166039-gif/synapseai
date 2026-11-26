// 构建 ARM64 容器内纯 JS 业务测试包（R15）
//
// 背景：tsx 依赖 esbuild 原生二进制，在 BUILDPLATFORM(amd64) 安装后无法在 ARM64
// 容器运行。因此在构建阶段用 esbuild 把 prisma/arm64-prisma-check.ts 连同
// Prisma Client / pg 驱动 / 业务访问层打成单个 CJS 文件，运行镜像只带 node + 该文件。
//
// 说明：
//   - alias "@/*" → "./src/*"（esbuild 不读 tsconfig paths）
//   - Prisma 7 runtime 读 import.meta.url 定位 __dirname；CJS 下用 define 注入镜像内
//     固定路径（运行镜像 WORKDIR=/app），容器内无引擎文件依赖
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = path.join(ROOT, "dist-arm64/prisma-check.cjs");

// plugin 返回的路径必须精确到文件，这里补回 TS 的扩展名解析
function resolveTsFile(base) {
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}.js`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return base;
}

await build({
  entryPoints: ["prisma/arm64-prisma-check.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: OUTPUT,
  logLevel: "info",
  // Prisma 7 runtime 用 import.meta.url 推算 __dirname；CJS 包内改由 banner 通过
  // pathToFileURL(__filename) 提供真实路径，避免把镜像内路径写死
  define: { "import.meta.url": "__IMPORT_META_URL" },
  banner: {
    js: "const __IMPORT_META_URL = require('node:url').pathToFileURL(__filename).href;",
  },
  plugins: [
    {
      name: "tsconfig-paths-at",
      setup(buildApi) {
        buildApi.onResolve({ filter: /^@\// }, (args) => ({
          path: resolveTsFile(path.join(ROOT, "src", args.path.slice(2))),
        }));
      },
    },
  ],
});
