/**
 * 课程导入 CLI（P2-05～P2-06）
 *
 *   corepack pnpm course:import --manifest tests/fixtures/course-import/sample-v1/course.json
 *   corepack pnpm course:import --manifest <path> --apply
 *
 * 默认 dry-run，零写入；只有显式 --apply 才会在数据库中创建草稿课程。
 * 相同 contentId 重复执行会返回 duplicate；结构一致但内容被改过时返回 content-changed，
 * 两种情况都零写入，绝不覆盖已存在课程。
 * 本工具不会自动发布课程，也不会导入生产教材样本。
 */
import "dotenv/config";
import path from "node:path";
import { CourseImportError, importCourse } from "../src/server/content-import/course";
import { getPrisma } from "../src/server/db/client";

interface Args {
  manifest: string;
  contentRoot?: string;
  apply: boolean;
}

function parseArgs(argv: string[]): Args {
  let manifest = "";
  let contentRoot: string | undefined;
  let apply = false;
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--manifest") {
      manifest = argv[index + 1] ?? "";
      index += 1;
    } else if (arg.startsWith("--manifest=")) {
      manifest = arg.slice("--manifest=".length);
    } else if (arg === "--content-root") {
      contentRoot = argv[index + 1] ?? "";
      index += 1;
    } else if (arg.startsWith("--content-root=")) {
      contentRoot = arg.slice("--content-root=".length);
    } else if (arg === "--apply") {
      apply = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log("用法: course:import --manifest <course.json> [--content-root <dir>] [--dry-run|--apply]");
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (!manifest) throw new Error("缺少 --manifest");
  if (apply && dryRun) throw new Error("--apply 与 --dry-run 不能同时使用");
  return { manifest: path.resolve(manifest), contentRoot: contentRoot ? path.resolve(contentRoot) : undefined, apply };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await importCourse({
    manifestPath: args.manifest,
    contentRoot: args.contentRoot,
    dryRun: !args.apply,
  });
  console.log(JSON.stringify(result, null, 2));
  if (result.status === "duplicate") console.log("重复导入检测：已存在完整教材包，本次未写入。");
  if (result.status === "content-changed") console.log("内容变化检测：数据库内容与清单不同，本次未覆盖。");
  if (result.status === "would-import") console.log("dry-run 校验通过；如需创建草稿课程，请显式添加 --apply。");
}

main()
  .catch((error: unknown) => {
    if (error instanceof CourseImportError) {
      console.error(`[${error.code}] ${error.message}`);
      for (const issue of error.issues) console.error(`- ${issue}`);
    } else {
      console.error(error instanceof Error ? error.message : "课程导入失败");
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    await getPrisma().$disconnect();
  });
