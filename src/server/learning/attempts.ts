import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { ExerciseStatus } from "@/generated/prisma/enums";
import { getPrisma } from "@/server/db/client";
import { renderMarkdown } from "@/lib/markdown";
import {
  evaluateExerciseAnswer,
  snapshotExerciseChoices,
  type JudgeableExercise,
} from "@/server/exercises/service";
import type { JudgeExerciseInput } from "@/server/exercises/schemas";

export type AttemptErrorCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "VERSION_CONFLICT"
  | "IDEMPOTENCY_CONFLICT";

export class AttemptError extends Error {
  readonly code: AttemptErrorCode;
  readonly currentVersion?: number;

  constructor(code: AttemptErrorCode, message: string, currentVersion?: number) {
    super(message);
    this.name = "AttemptError";
    this.code = code;
    this.currentVersion = currentVersion;
  }
}

export interface AuthenticatedAttemptInput extends JudgeExerciseInput {
  exerciseId: string;
  expectedVersion: number;
  idempotencyKey: string;
}

export interface AuthenticatedAttemptResult {
  attemptId: string;
  correct: boolean;
  explanationHtml: string | null;
  exerciseId: string;
  version: number;
  submittedAt: Date;
  replayed: boolean;
}

function stableAnswerPayload(input: AuthenticatedAttemptInput): Record<string, unknown> {
  return {
    exerciseId: input.exerciseId,
    courseSlug: input.courseSlug,
    lessonSlug: input.lessonSlug,
    expectedVersion: input.expectedVersion,
    idempotencyKey: input.idempotencyKey,
    choiceId: input.choiceId ?? null,
    choiceIds: input.choiceIds ? [...input.choiceIds].sort() : null,
    boolean: input.boolean ?? null,
    text: input.text ?? null,
  };
}

export function attemptRequestHash(input: AuthenticatedAttemptInput): string {
  return createHash("sha256").update(JSON.stringify(stableAnswerPayload(input))).digest("hex");
}

async function renderExplanation(explanation: string): Promise<string | null> {
  if (!explanation.trim()) return null;
  try {
    return (await renderMarkdown(explanation)).html;
  } catch {
    return null;
  }
}

async function findReplay(input: {
  userId: string;
  idempotencyKey: string;
}) {
  return getPrisma().exerciseAttempt.findUnique({
    where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
    select: {
      id: true,
      exerciseId: true,
      courseId: true,
      lessonId: true,
      correct: true,
      exerciseVersion: true,
      submittedAt: true,
      requestHash: true,
      explanationSnapshot: true,
      lesson: { select: { slug: true, course: { select: { slug: true } } } },
    },
  });
}

async function replayResult(
  existing: NonNullable<Awaited<ReturnType<typeof findReplay>>>,
  input: AuthenticatedAttemptInput,
  userId: string,
): Promise<AuthenticatedAttemptResult> {
  if (existing.requestHash !== attemptRequestHash(input) || existing.exerciseId !== input.exerciseId) {
    throw new AttemptError("IDEMPOTENCY_CONFLICT", "同一幂等键不能用于不同作答内容");
  }
  void userId;
  return {
    attemptId: existing.id,
    correct: existing.correct,
    explanationHtml: await renderExplanation(existing.explanationSnapshot),
    exerciseId: existing.exerciseId,
    version: existing.exerciseVersion,
    submittedAt: existing.submittedAt,
    replayed: true,
  };
}

/**
 * 登录用户答题持久化。
 *
 * 同一事务内完成：锁定章节/习题 → 校验题面版本 → 使用服务器唯一判题函数计算 →
 * 写入不可变答题快照 → 原子更新错题聚合。题目更新与作答共享同一习题行锁，
 * 因此判题读取和快照写入必然来自同一个 exercise.version。
 */
export async function submitAuthenticatedAttempt(
  userId: string,
  input: AuthenticatedAttemptInput,
): Promise<AuthenticatedAttemptResult> {
  const prior = await findReplay({ userId, idempotencyKey: input.idempotencyKey });
  if (prior) return replayResult(prior, input, userId);

  try {
    const result = await getPrisma().$transaction(async (tx) => {
      const lesson = await tx.$queryRaw<Array<{ id: string; courseId: string }>>`
        SELECT l.id, l.course_id AS "courseId"
        FROM lessons l
        JOIN courses c ON c.id = l.course_id
        WHERE l.slug = ${input.lessonSlug}
          AND c.slug = ${input.courseSlug}
          AND l.status = 'PUBLISHED'
          AND c.status = 'PUBLISHED'
        FOR SHARE OF l
      `;
      const lessonRow = lesson[0];
      if (!lessonRow) throw new AttemptError("NOT_FOUND", "章节不存在或不可公开访问");

      // 同一用户/课程/章节/习题的错题聚合必须串行，避免不同幂等键的并发提交
      // 把 lastAttemptId、wrongCount 或 PENDING/CORRECTED 覆盖成过期状态。
      // hashtextextended 只用于生成稳定的 64 位锁键；碰撞只会多串行化，不影响正确性。
      const lockKey = `${userId}:${lessonRow.courseId}:${lessonRow.id}:${input.exerciseId}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))::text AS locked`;

      // 习题更新事务先锁习题行再改题干/选项；这里的共享锁保证快照与判题一致。
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM exercises WHERE id = ${input.exerciseId}::uuid FOR SHARE
      `;
      if (!locked[0]) throw new AttemptError("NOT_FOUND", "习题不存在或不可公开访问");

      const exercise = await tx.exercise.findFirst({
        where: {
          id: input.exerciseId,
          status: ExerciseStatus.PUBLISHED,
          lessonLinks: { some: { courseId: lessonRow.courseId, lessonId: lessonRow.id } },
        },
        select: {
          id: true,
          type: true,
          prompt: true,
          version: true,
          explanation: true,
          answerData: true,
          choices: {
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: { id: true, content: true, isCorrect: true, sortOrder: true },
          },
        },
      });
      if (!exercise) throw new AttemptError("NOT_FOUND", "习题不存在、已归档或不属于当前章节");
      if (exercise.version !== input.expectedVersion) {
        throw new AttemptError(
          "VERSION_CONFLICT",
          "题面已更新，请刷新后按当前版本重新作答",
          exercise.version,
        );
      }

      const judgeable: JudgeableExercise = exercise;
      const evaluation = evaluateExerciseAnswer(judgeable, input);
      // 在串行锁之后取时间，使同一错题键上的 lastAttemptAt 顺序与实际处理顺序一致。
      const now = new Date();
      const requestHash = attemptRequestHash(input);
      const created = await tx.exerciseAttempt.create({
        data: {
          userId,
          courseId: lessonRow.courseId,
          lessonId: lessonRow.id,
          exerciseId: exercise.id,
          exerciseVersion: exercise.version,
          promptSnapshot: exercise.prompt,
          choicesSnapshot: snapshotExerciseChoices(judgeable) as unknown as Prisma.InputJsonValue,
          submittedAnswer: evaluation.submittedAnswer,
          correctAnswerSnapshot: evaluation.correctAnswerSnapshot,
          correct: evaluation.correct,
          explanationSnapshot: exercise.explanation,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          submittedAt: now,
        },
        select: { id: true, submittedAt: true },
      });

      if (evaluation.correct) {
        // 只有曾经答错过的题目才更新错题状态；首次答对不创建虚假错题。
        await tx.wrongAnswer.updateMany({
          where: {
            userId,
            courseId: lessonRow.courseId,
            lessonId: lessonRow.id,
            exerciseId: exercise.id,
          },
          data: {
            status: "CORRECTED",
            correctedAt: now,
            lastAttemptAt: now,
          },
        });
      } else {
        await tx.wrongAnswer.upsert({
          where: {
            userId_courseId_lessonId_exerciseId: {
              userId,
              courseId: lessonRow.courseId,
              lessonId: lessonRow.id,
              exerciseId: exercise.id,
            },
          },
          create: {
            userId,
            courseId: lessonRow.courseId,
            lessonId: lessonRow.id,
            exerciseId: exercise.id,
            wrongCount: 1,
            status: "PENDING",
            firstWrongAt: now,
            lastWrongAt: now,
            lastAttemptAt: now,
            lastAttemptId: created.id,
          },
          update: {
            wrongCount: { increment: 1 },
            status: "PENDING",
            correctedAt: null,
            lastWrongAt: now,
            lastAttemptAt: now,
            lastAttemptId: created.id,
          },
        });
      }

      return {
        attemptId: created.id,
        correct: evaluation.correct,
        explanationSnapshot: exercise.explanation,
        exerciseId: exercise.id,
        version: exercise.version,
        submittedAt: created.submittedAt,
        replayed: false,
      };
    });

    return {
      attemptId: result.attemptId,
      correct: result.correct,
      explanationHtml: await renderExplanation(result.explanationSnapshot),
      exerciseId: result.exerciseId,
      version: result.version,
      submittedAt: result.submittedAt,
      replayed: result.replayed,
    };
  } catch (error) {
    if (error instanceof AttemptError) throw error;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const concurrent = await findReplay({ userId, idempotencyKey: input.idempotencyKey });
      if (concurrent) return replayResult(concurrent, input, userId);
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      throw new AttemptError("NOT_FOUND", "作答关联的章节或习题已不可用");
    }
    throw error;
  }
}

export async function listUserAttemptsForDashboard(userId: string, limit = 8) {
  return getPrisma().exerciseAttempt.findMany({
    where: { userId },
    orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
    take: limit,
    select: {
      id: true,
      correct: true,
      submittedAt: true,
      promptSnapshot: true,
      exercise: { select: { type: true, status: true } },
      lesson: {
        select: {
          slug: true,
          title: true,
          course: { select: { slug: true, title: true } },
        },
      },
    },
  });
}

export async function getAttemptStats(userId: string) {
  const rows = await getPrisma().$queryRaw<
    Array<{
      total: bigint;
      firstCount: bigint;
      firstCorrect: bigint;
      repeatCount: bigint;
      repeatCorrect: bigint;
    }>
  >`
    WITH ranked AS (
      SELECT
        correct,
        row_number() OVER (
          PARTITION BY course_id, lesson_id, exercise_id
          ORDER BY submitted_at ASC, id ASC
        ) AS rn
      FROM exercise_attempts
      WHERE user_id = ${userId}::uuid
    )
    SELECT
      count(*) AS total,
      count(*) FILTER (WHERE rn = 1) AS "firstCount",
      count(*) FILTER (WHERE rn = 1 AND correct) AS "firstCorrect",
      count(*) FILTER (WHERE rn > 1) AS "repeatCount",
      count(*) FILTER (WHERE rn > 1 AND correct) AS "repeatCorrect"
    FROM ranked
  `;
  const stat = rows[0];
  const totalAttempts = Number(stat?.total ?? 0n);
  const firstAttemptCount = Number(stat?.firstCount ?? 0n);
  const firstCorrectCount = Number(stat?.firstCorrect ?? 0n);
  const repeatAttemptCount = Number(stat?.repeatCount ?? 0n);
  const repeatCorrectCount = Number(stat?.repeatCorrect ?? 0n);
  return {
    totalAttempts,
    firstAttemptCount,
    firstCorrectCount,
    repeatAttemptCount,
    repeatCorrectCount,
    firstAccuracy: firstAttemptCount === 0 ? null : firstCorrectCount / firstAttemptCount,
    repeatAccuracy: repeatAttemptCount === 0 ? null : repeatCorrectCount / repeatAttemptCount,
  };
}

export async function listWrongAnswers(input: {
  userId: string;
  courseSlug?: string;
  lessonSlug?: string;
}) {
  const rows = await getPrisma().wrongAnswer.findMany({
    where: {
      userId: input.userId,
      ...(input.courseSlug || input.lessonSlug
        ? {
            lesson: {
              ...(input.courseSlug ? { course: { slug: input.courseSlug } } : {}),
              ...(input.lessonSlug ? { slug: input.lessonSlug } : {}),
            },
          }
        : {}),
    },
    orderBy: [{ lastWrongAt: "desc" }, { id: "asc" }],
    take: 50,
    select: {
      id: true,
      wrongCount: true,
      status: true,
      firstWrongAt: true,
      lastWrongAt: true,
      correctedAt: true,
      exercise: {
        select: {
          id: true,
          type: true,
          status: true,
          version: true,
          prompt: true,
        },
      },
      lesson: {
        select: {
          slug: true,
          title: true,
          status: true,
          course: { select: { slug: true, title: true, status: true } },
        },
      },
      lastAttempt: {
        select: {
          submittedAnswer: true,
          promptSnapshot: true,
          explanationSnapshot: true,
          correctAnswerSnapshot: true,
          exerciseVersion: true,
          submittedAt: true,
        },
      },
    },
  });
  // PENDING 必须排在已订正之前；Prisma 无法按枚举业务顺序排序。
  return rows.sort((a, b) => {
    if (a.status !== b.status) return a.status === "PENDING" ? -1 : 1;
    return b.lastWrongAt.getTime() - a.lastWrongAt.getTime();
  });
}

export async function listWrongAnswerFilterOptions(userId: string) {
  const rows = await getPrisma().wrongAnswer.findMany({
    where: { userId },
    select: {
      lesson: {
        select: {
          id: true,
          slug: true,
          title: true,
          course: { select: { slug: true, title: true } },
        },
      },
    },
    distinct: ["lessonId"],
    orderBy: { lessonId: "asc" },
  });
  const courses = new Map<string, { slug: string; title: string; lessons: Array<{ slug: string; title: string }> }>();
  for (const row of rows) {
    const course = courses.get(row.lesson.course.slug) ?? {
      slug: row.lesson.course.slug,
      title: row.lesson.course.title,
      lessons: [],
    };
    if (!course.lessons.some((lesson) => lesson.slug === row.lesson.slug)) {
      course.lessons.push({ slug: row.lesson.slug, title: row.lesson.title });
    }
    courses.set(course.slug, course);
  }
  return Array.from(courses.values()).sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
}

export type UserAttemptDashboardRow = Awaited<ReturnType<typeof listUserAttemptsForDashboard>>[number];
export type UserWrongAnswerRow = Awaited<ReturnType<typeof listWrongAnswers>>[number];
