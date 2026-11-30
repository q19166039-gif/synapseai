import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@/generated/prisma/client";
import { CourseStatus, ExerciseStatus } from "@/generated/prisma/enums";
import { getPrisma } from "@/server/db/client";
import { courseImportManifestSchema, validateMarkdownBytes, type CourseImportManifest, type ImportExercise } from "./schema";

const UUID_NAMESPACE = Buffer.from("6ba7b8109dad11d180b400c04fd430c8", "hex");

/** RFC 4122 v5 风格确定性 UUID：同一内容标识永远映射同一数据库主键。 */
export function stableContentId(kind: string, contentId: string): string {
  const digest = createHash("sha1").update(UUID_NAMESPACE).update(`synapseai:${kind}:${contentId}`, "utf8").digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export type ImportErrorCode = "INVALID_MANIFEST" | "INVALID_CONTENT" | "CONFLICT" | "INCONSISTENT" | "ROLLED_BACK";

export class CourseImportError extends Error {
  readonly code: ImportErrorCode;
  readonly issues: string[];

  constructor(code: ImportErrorCode, message: string, issues: string[] = []) {
    super(message);
    this.name = "CourseImportError";
    this.code = code;
    this.issues = issues;
  }
}

interface PreparedChoice {
  id: string;
  content: string;
  isCorrect: boolean;
  sortOrder: number;
}

interface PreparedExercise {
  id: string;
  type: ImportExercise["type"];
  prompt: string;
  explanation: string;
  choices: PreparedChoice[];
  answerData: Prisma.InputJsonValue | typeof Prisma.DbNull;
  sortOrder: number;
}

interface PreparedLesson {
  id: string;
  slug: string;
  title: string;
  summary: string;
  content: string;
  learningObjectives: string;
  estimatedMinutes: number;
  sortOrder: number;
  exercises: PreparedExercise[];
}

interface PreparedSection {
  id: string;
  title: string;
  summary: string;
  sortOrder: number;
  lessons: PreparedLesson[];
}

export interface PreparedCourse {
  id: string;
  slug: string;
  title: string;
  summary: string;
  description: string;
  difficulty: string;
  sortOrder: number;
  sections: PreparedSection[];
  counts: {
    sections: number;
    lessons: number;
    exercises: number;
    choices: number;
    links: number;
  };
  packageHash: string;
  contentFiles: string[];
}

export interface CourseImportSummary {
  status: "would-import" | "imported" | "duplicate" | "content-changed";
  dryRun: boolean;
  courseId: string;
  courseSlug: string;
  counts: PreparedCourse["counts"];
  packageHash: string;
  message: string;
  contentFiles: string[];
}

function answerDataFor(exercise: ImportExercise): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (exercise.type === "TRUE_FALSE") {
    return { kind: "boolean", value: exercise.answerBoolean as boolean };
  }
  if (exercise.type === "FILL_BLANK") {
    return { kind: "fill", answers: exercise.fillAnswers };
  }
  return Prisma.DbNull;
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, canonicalValue((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value));
}

function normalizeContentPath(contentFile: string): string {
  return path.posix.normalize(contentFile);
}

function normalizedManifestForHash(manifest: CourseImportManifest): unknown {
  return {
    ...manifest,
    course: {
      ...manifest.course,
      sections: manifest.course.sections.map((section) => ({
        ...section,
        lessons: section.lessons.map((lesson) => ({
          ...lesson,
          contentFile: normalizeContentPath(lesson.contentFile),
        })),
      })),
    },
  };
}

/** 课程包指纹 = 规范化清单 + 全部 Markdown 正文，后者按相对路径排序后逐文件纳入。 */
function hashCoursePackage(
  manifest: CourseImportManifest,
  contentFiles: Map<string, string>,
): string {
  const hash = createHash("sha256").update(canonicalJson(normalizedManifestForHash(manifest)));
  for (const [file, content] of Array.from(contentFiles.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    hash.update("\0");
    hash.update(file);
    hash.update("\0");
    hash.update(content);
  }
  return hash.digest("hex");
}

function preparedContentPayload(course: PreparedCourse): unknown {
  return {
    format: "synapseai-course/v1",
    course: {
      id: course.id,
      slug: course.slug,
      title: course.title,
      summary: course.summary,
      description: course.description,
      difficulty: course.difficulty,
      sortOrder: course.sortOrder,
      sections: course.sections.map((section) => ({
        id: section.id,
        title: section.title,
        summary: section.summary,
        sortOrder: section.sortOrder,
        lessons: section.lessons.map((lesson) => ({
          id: lesson.id,
          slug: lesson.slug,
          title: lesson.title,
          summary: lesson.summary,
          content: lesson.content,
          learningObjectives: lesson.learningObjectives,
          estimatedMinutes: lesson.estimatedMinutes,
          sortOrder: lesson.sortOrder,
          exercises: lesson.exercises.map((exercise) => ({
            id: exercise.id,
            type: exercise.type,
            prompt: exercise.prompt,
            explanation: exercise.explanation,
            answerData: exercise.answerData === Prisma.DbNull ? null : exercise.answerData,
            sortOrder: exercise.sortOrder,
            choices: exercise.choices.map((choice) => ({
              id: choice.id,
              content: choice.content,
              isCorrect: choice.isCorrect,
              sortOrder: choice.sortOrder,
            })),
          })),
        })),
      })),
    },
  };
}

async function databaseContentPayload(courseId: string): Promise<unknown> {
  const course = await getPrisma().course.findUnique({
    where: { id: courseId },
    select: {
      id: true,
      slug: true,
      title: true,
      summary: true,
      description: true,
      difficulty: true,
      sortOrder: true,
      sections: {
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: {
          id: true,
          title: true,
          summary: true,
          sortOrder: true,
          lessons: {
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              id: true,
              slug: true,
              title: true,
              summary: true,
              content: true,
              learningObjectives: true,
              estimatedMinutes: true,
              sortOrder: true,
              lessonExercises: {
                orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
                select: {
                  sortOrder: true,
                  exercise: {
                    select: {
                      id: true,
                      type: true,
                      prompt: true,
                      explanation: true,
                      answerData: true,
                      choices: {
                        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
                        select: { id: true, content: true, isCorrect: true, sortOrder: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!course) throw new CourseImportError("INCONSISTENT", "课程标识已存在，但数据库结构不完整");
  return {
    format: "synapseai-course/v1",
    course: {
      id: course.id,
      slug: course.slug,
      title: course.title,
      summary: course.summary ?? "",
      description: course.description,
      difficulty: course.difficulty,
      sortOrder: course.sortOrder,
      sections: course.sections.map((section) => ({
        id: section.id,
        title: section.title,
        summary: section.summary ?? "",
        sortOrder: section.sortOrder,
        lessons: section.lessons.map((lesson) => ({
          id: lesson.id,
          slug: lesson.slug,
          title: lesson.title,
          summary: lesson.summary ?? "",
          content: lesson.content,
          learningObjectives: lesson.learningObjectives,
          estimatedMinutes: lesson.estimatedMinutes,
          sortOrder: lesson.sortOrder,
          exercises: lesson.lessonExercises.map((link) => ({
            id: link.exercise.id,
            type: link.exercise.type,
            prompt: link.exercise.prompt,
            explanation: link.exercise.explanation,
            answerData: link.exercise.answerData ?? null,
            sortOrder: link.sortOrder,
            choices: link.exercise.choices.map((choice) => ({
              id: choice.id,
              content: choice.content,
              isCorrect: choice.isCorrect,
              sortOrder: choice.sortOrder,
            })),
          })),
        })),
      })),
    },
  };
}

export async function loadCourseManifest(options: {
  manifestPath: string;
  contentRoot?: string;
}): Promise<PreparedCourse> {
  const manifestPath = path.resolve(options.manifestPath);
  const contentRoot = path.resolve(options.contentRoot ?? path.dirname(manifestPath));
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    throw new CourseImportError("INVALID_MANIFEST", "无法读取或解析课程清单 JSON", [
      error instanceof Error ? error.message : "unknown error",
    ]);
  }
  const parsed = courseImportManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CourseImportError(
      "INVALID_MANIFEST",
      "课程清单校验失败",
      parsed.error.issues.map((issue) => `${issue.path.join(".") || "manifest"}: ${issue.message}`),
    );
  }
  const manifest: CourseImportManifest = parsed.data;
  const contentFiles = Array.from(
    new Set(
      manifest.course.sections.flatMap((section) =>
        section.lessons.map((lesson) => normalizeContentPath(lesson.contentFile)),
      ),
    ),
  );
  const contentByFile = new Map<string, string>();
  const issues: string[] = [];

  let contentRootReal: string;
  try {
    contentRootReal = await realpath(contentRoot);
  } catch (error) {
    throw new CourseImportError("INVALID_CONTENT", "无法解析课程内容根目录", [
      error instanceof Error ? error.message : "unknown error",
    ]);
  }

  for (const contentFile of contentFiles) {
    const absolute = path.resolve(contentRoot, contentFile);
    if (absolute !== contentRoot && !absolute.startsWith(`${contentRoot}${path.sep}`)) {
      issues.push(`${contentFile}: 文件逃逸出清单目录`);
      continue;
    }
    try {
      const absoluteReal = await realpath(absolute);
      if (absoluteReal !== contentRootReal && !absoluteReal.startsWith(`${contentRootReal}${path.sep}`)) {
        issues.push(`${contentFile}: 符号链接逃逸出内容根目录`);
        continue;
      }
      const content = await readFile(absoluteReal, "utf8");
      if (!content.trim()) issues.push(`${contentFile}: Markdown 正文为空`);
      const sizeIssue = validateMarkdownBytes(content, contentFile);
      if (sizeIssue) issues.push(sizeIssue);
      contentByFile.set(contentFile, content);
    } catch (error) {
      issues.push(`${contentFile}: 无法读取（${error instanceof Error ? error.message : "unknown"}）`);
    }
  }
  if (issues.length) throw new CourseImportError("INVALID_CONTENT", "课程正文校验失败", issues);

  const packageHash = hashCoursePackage(manifest, contentByFile);
  const courseId = stableContentId("course", manifest.course.contentId);
  let sectionCount = 0;
  let lessonCount = 0;
  let exerciseCount = 0;
  let choiceCount = 0;
  let linkCount = 0;

  const sections: PreparedSection[] = manifest.course.sections.map((section, sectionIndex) => {
    sectionCount += 1;
    const sectionId = stableContentId("section", section.contentId);
    const lessons: PreparedLesson[] = section.lessons.map((lesson, lessonIndex) => {
      lessonCount += 1;
      const lessonId = stableContentId("lesson", lesson.contentId);
      const exercises: PreparedExercise[] = lesson.exercises.map((exercise, exerciseIndex) => {
        exerciseCount += 1;
        const exerciseId = stableContentId("exercise", exercise.contentId);
        const choices = exercise.choices.map((choice, choiceIndex) => {
          choiceCount += 1;
          return {
            id: stableContentId("choice", `${exercise.contentId}#${choiceIndex}`),
            content: choice.content,
            isCorrect: choice.isCorrect,
            sortOrder: choiceIndex + 1,
          };
        });
        linkCount += 1;
        return {
          id: exerciseId,
          type: exercise.type,
          prompt: exercise.prompt,
          explanation: exercise.explanation,
          choices,
          answerData: answerDataFor(exercise),
          sortOrder: exerciseIndex + 1,
        };
      });
      return {
        id: lessonId,
        slug: lesson.slug,
        title: lesson.title,
        summary: lesson.summary,
        content: contentByFile.get(normalizeContentPath(lesson.contentFile)) ?? "",
        learningObjectives: lesson.learningObjectives,
        estimatedMinutes: lesson.estimatedMinutes,
        sortOrder: lessonIndex + 1,
        exercises,
      };
    });
    return {
      id: sectionId,
      title: section.title,
      summary: section.summary,
      sortOrder: sectionIndex + 1,
      lessons,
    };
  });

  return {
    id: courseId,
    slug: manifest.course.slug,
    title: manifest.course.title,
    summary: manifest.course.summary,
    description: manifest.course.description,
    difficulty: manifest.course.difficulty,
    sortOrder: manifest.course.sortOrder,
    sections,
    counts: {
      sections: sectionCount,
      lessons: lessonCount,
      exercises: exerciseCount,
      choices: choiceCount,
      links: linkCount,
    },
    packageHash,
    contentFiles,
  };
}

async function verifyExistingStructure(course: PreparedCourse): Promise<void> {
  const db = getPrisma();
  const sectionIds = course.sections.map((section) => section.id);
  const lessonIds = course.sections.flatMap((section) => section.lessons.map((lesson) => lesson.id));
  const exerciseIds = course.sections.flatMap((section) =>
    section.lessons.flatMap((lesson) => lesson.exercises.map((exercise) => exercise.id)),
  );
  const choiceIds = course.sections.flatMap((section) =>
    section.lessons.flatMap((lesson) => lesson.exercises.flatMap((exercise) => exercise.choices.map((choice) => choice.id))),
  );
  const linkIds = course.sections.flatMap((section) =>
    section.lessons.flatMap((lesson) =>
      lesson.exercises.map((exercise) => stableContentId("link", `${lesson.id}:${exercise.id}`)),
    ),
  );
  const [sectionRows, lessonRows, linkRows, choiceRows] = await Promise.all([
    db.courseSection.findMany({ where: { courseId: course.id }, select: { id: true } }),
    db.lesson.findMany({ where: { courseId: course.id }, select: { id: true } }),
    db.lessonExercise.findMany({ where: { courseId: course.id }, select: { id: true, exerciseId: true } }),
    db.exerciseChoice.findMany({ where: { exerciseId: { in: exerciseIds } }, select: { id: true } }),
  ]);
  const issues: string[] = [];
  const compare = (label: string, expected: string[], actual: string[]) => {
    const expectedSet = new Set(expected);
    const actualSet = new Set(actual);
    const missing = expected.filter((id) => !actualSet.has(id));
    const extra = actual.filter((id) => !expectedSet.has(id));
    if (missing.length) issues.push(`${label}: 缺少 ${missing.length} 个记录（${missing.slice(0, 3).join(", ")}）`);
    if (extra.length) issues.push(`${label}: 多出 ${extra.length} 个记录（${extra.slice(0, 3).join(", ")}）`);
  };
  compare("分组", sectionIds, sectionRows.map((row) => row.id));
  compare("章节", lessonIds, lessonRows.map((row) => row.id));
  compare("章节关联", linkIds, linkRows.map((row) => row.id));
  compare("关联习题", exerciseIds, linkRows.map((row) => row.exerciseId));
  compare("习题选项", choiceIds, choiceRows.map((row) => row.id));
  if (issues.length) {
    throw new CourseImportError(
      "INCONSISTENT",
      "课程标识已存在，但数据库中的导入结构不完整或与清单不一致",
      issues,
    );
  }
}

/**
 * 导入器只创建，不覆盖。相同 contentId 的第二次执行会被识别为 duplicate 并零写入；
 * 若同一 contentId 对应不同 slug、或 slug 已被其他 ID 占用，则拒绝并保持数据库不变。
 */
export async function importCourse(options: {
  manifestPath: string;
  contentRoot?: string;
  dryRun?: boolean;
  actorId?: string;
}): Promise<CourseImportSummary> {
  const dryRun = options.dryRun ?? true;
  const prepared = await loadCourseManifest(options);
  const db = getPrisma();
  const [byId, bySlug] = await Promise.all([
    db.course.findUnique({ where: { id: prepared.id }, select: { id: true, slug: true } }),
    db.course.findUnique({ where: { slug: prepared.slug }, select: { id: true, slug: true } }),
  ]);
  if (byId && byId.slug !== prepared.slug) {
    throw new CourseImportError("CONFLICT", "contentId 对应的课程已存在，但 slug 不同；拒绝覆盖", [
      `database=${byId.slug}`,
      `manifest=${prepared.slug}`,
    ]);
  }
  if (bySlug && bySlug.id !== prepared.id) {
    throw new CourseImportError("CONFLICT", "课程 slug 已被另一门课程占用；拒绝覆盖", [
      `database=${bySlug.id}`,
      `manifest=${prepared.id}`,
    ]);
  }
  if (byId) {
    await verifyExistingStructure(prepared);
    const databasePayload = await databaseContentPayload(prepared.id);
    const identical = canonicalJson(databasePayload) === canonicalJson(preparedContentPayload(prepared));
    return {
      status: identical ? "duplicate" : "content-changed",
      dryRun,
      courseId: prepared.id,
      courseSlug: prepared.slug,
      counts: prepared.counts,
      packageHash: prepared.packageHash,
      message: identical
        ? "相同教材包已完整存在，数据库内容与清单一致，本次零写入。"
        : "课程标识已存在且结构完整，但数据库内容与清单不同（可能已被后台编辑）；本次零写入，未覆盖。",
      contentFiles: prepared.contentFiles,
    };
  }
  if (dryRun) {
    return {
      status: "would-import",
      dryRun: true,
      courseId: prepared.id,
      courseSlug: prepared.slug,
      counts: prepared.counts,
      packageHash: prepared.packageHash,
      message: "校验通过；正式执行将创建草稿课程。",
      contentFiles: prepared.contentFiles,
    };
  }

  try {
    await db.$transaction(
      async (tx) => {
        await tx.course.create({
          data: {
            id: prepared.id,
            slug: prepared.slug,
            title: prepared.title,
            summary: prepared.summary || null,
            description: prepared.description,
            difficulty: prepared.difficulty,
            sortOrder: prepared.sortOrder,
            status: CourseStatus.DRAFT,
            version: 1,
          },
        });
        await tx.courseSection.createMany({
          data: prepared.sections.map((section) => ({
            id: section.id,
            courseId: prepared.id,
            title: section.title,
            summary: section.summary || null,
            sortOrder: section.sortOrder,
            version: 1,
          })),
        });
        const lessons = prepared.sections.flatMap((section) =>
          section.lessons.map((lesson) => ({
            id: lesson.id,
            courseId: prepared.id,
            sectionId: section.id,
            slug: lesson.slug,
            title: lesson.title,
            summary: lesson.summary || null,
            content: lesson.content,
            learningObjectives: lesson.learningObjectives,
            estimatedMinutes: lesson.estimatedMinutes,
            sortOrder: lesson.sortOrder,
            status: CourseStatus.DRAFT,
            version: 1,
          })),
        );
        await tx.lesson.createMany({ data: lessons });

        const exercises = prepared.sections.flatMap((section) =>
          section.lessons.flatMap((lesson) =>
            lesson.exercises.map((exercise) => ({
              id: exercise.id,
              type: exercise.type,
              prompt: exercise.prompt,
              explanation: exercise.explanation,
              answerData: exercise.answerData,
              status: ExerciseStatus.DRAFT,
              version: 1,
            })),
          ),
        );
        await tx.exercise.createMany({ data: exercises });

        const choices = prepared.sections.flatMap((section) =>
          section.lessons.flatMap((lesson) =>
            lesson.exercises.flatMap((exercise) =>
              exercise.choices.map((choice) => ({
                id: choice.id,
                exerciseId: exercise.id,
                content: choice.content,
                isCorrect: choice.isCorrect,
                sortOrder: choice.sortOrder,
              })),
            ),
          ),
        );
        if (choices.length) await tx.exerciseChoice.createMany({ data: choices });

        const links = prepared.sections.flatMap((section) =>
          section.lessons.flatMap((lesson) =>
            lesson.exercises.map((exercise, exerciseIndex) => ({
              id: stableContentId("link", `${lesson.id}:${exercise.id}`),
              courseId: prepared.id,
              lessonId: lesson.id,
              exerciseId: exercise.id,
              sortOrder: exerciseIndex + 1,
            })),
          ),
        );
        await tx.lessonExercise.createMany({ data: links });
      },
      { timeout: 60_000 },
    );
  } catch (error) {
    if (error instanceof CourseImportError) throw error;
    throw new CourseImportError("ROLLED_BACK", "导入失败，事务已回滚；数据库未留下半成品", [
      error instanceof Error ? error.message : "unknown error",
    ]);
  }

  return {
    status: "imported",
    dryRun: false,
    courseId: prepared.id,
    courseSlug: prepared.slug,
    counts: prepared.counts,
    packageHash: prepared.packageHash,
    message: "已创建草稿课程；未自动发布。",
    contentFiles: prepared.contentFiles,
  };
}
