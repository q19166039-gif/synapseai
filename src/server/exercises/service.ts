import { Prisma } from "@/generated/prisma/client";
import { CourseStatus, ExerciseStatus, ExerciseType } from "@/generated/prisma/enums";
import { getPrisma } from "@/server/db/client";
import { renderMarkdown } from "@/lib/markdown";
import type {
  ExerciseCreateInput,
  ExerciseTransitionInput,
  ExerciseUpdateInput,
  JudgeExerciseInput,
  LessonExerciseInput,
  LessonExerciseMoveInput,
} from "./schemas";

export const ADMIN_EXERCISE_PAGE_SIZE = 10;

type Actor = { id: string; email: string };

export type ExerciseErrorCode = "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "STATUS";

export class ExerciseError extends Error {
  readonly code: ExerciseErrorCode;
  readonly field?: string;

  constructor(code: ExerciseErrorCode, message: string, field?: string) {
    super(message);
    this.name = "ExerciseError";
    this.code = code;
    this.field = field;
  }
}

export interface AdminExerciseStats {
  total: number;
  published: number;
  draft: number;
  archived: number;
  lessonLinks: number;
}

export interface AdminExerciseListItem {
  id: string;
  type: ExerciseType;
  prompt: string;
  status: ExerciseStatus;
  version: number;
  updatedAt: Date;
  publishedAt: Date | null;
  choiceCount: number;
  lessonCount: number;
}

export interface AdminExerciseDetail {
  id: string;
  type: ExerciseType;
  prompt: string;
  explanation: string;
  answerData: unknown;
  status: ExerciseStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  choices: Array<{ id: string; content: string; isCorrect: boolean; sortOrder: number }>;
  lessonLinks: Array<{
    id: string;
    courseId: string;
    courseSlug: string;
    courseTitle: string;
    sectionTitle: string;
    lessonId: string;
    lessonSlug: string;
    lessonTitle: string;
    sortOrder: number;
  }>;
}

export interface AdminLessonOption {
  courseId: string;
  courseSlug: string;
  courseTitle: string;
  courseStatus: CourseStatus;
  sections: Array<{
    id: string;
    title: string;
    lessons: Array<{ id: string; slug: string; title: string; status: CourseStatus }>;
  }>;
}

export interface PublicExercise {
  id: string;
  type: ExerciseType;
  prompt: string;
  version: number;
  choices: Array<{ id: string; content: string; sortOrder: number }>;
}

export interface JudgeResult {
  correct: boolean;
  explanationHtml: string | null;
  exerciseId: string;
  version: number;
  submittedAt: Date;
}

interface AnswerDataBoolean {
  kind: "boolean";
  value: boolean;
}

interface AnswerDataFill {
  kind: "fill";
  answers: string[];
}

export function normalizeFillAnswer(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function normalizedFillAnswers(values: string[]): string[] {
  return Array.from(new Set(values.map(normalizeFillAnswer).filter(Boolean)));
}

function buildAnswerData(input: {
  type: ExerciseType;
  answerBoolean?: boolean;
  fillAnswers?: string[];
}): Prisma.InputJsonValue | null {
  if (input.type === ExerciseType.TRUE_FALSE) {
    return typeof input.answerBoolean === "boolean" ? { kind: "boolean", value: input.answerBoolean } : null;
  }
  if (input.type === ExerciseType.FILL_BLANK) {
    const answers = normalizedFillAnswers(input.fillAnswers ?? []);
    return answers.length > 0 ? { kind: "fill", answers } : null;
  }
  return null;
}

function readAnswerData(value: unknown): AnswerDataBoolean | AnswerDataFill | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (candidate.kind === "boolean" && typeof candidate.value === "boolean") {
    return { kind: "boolean", value: candidate.value };
  }
  if (candidate.kind === "fill" && Array.isArray(candidate.answers)) {
    const answers = candidate.answers.filter((item): item is string => typeof item === "string");
    if (answers.length > 0) return { kind: "fill", answers };
  }
  return null;
}

async function audit(
  tx: Prisma.TransactionClient,
  action: string,
  type: string,
  id: string,
  actor: Actor,
  metadata: Prisma.InputJsonValue,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      action,
      actorId: actor.id,
      actorEmail: actor.email,
      resourceType: type,
      resourceId: id,
      metadata,
    },
  });
}

async function lockExercise(tx: Prisma.TransactionClient, id: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM exercises WHERE id = ${id}::uuid FOR UPDATE
  `;
  if (!rows[0]) throw new ExerciseError("NOT_FOUND", "习题不存在或已被删除");
  return tx.exercise.findUniqueOrThrow({
    where: { id },
    include: { choices: { orderBy: { sortOrder: "asc" } }, lessonLinks: true },
  });
}

async function validateForPublish(tx: Prisma.TransactionClient, exerciseId: string): Promise<void> {
  const exercise = await tx.exercise.findUnique({
    where: { id: exerciseId },
    include: { choices: { orderBy: { sortOrder: "asc" } } },
  });
  if (!exercise) throw new ExerciseError("NOT_FOUND", "习题不存在或已被删除");
  if (!exercise.prompt.trim()) throw new ExerciseError("VALIDATION", "题干不能为空", "prompt");

  if (exercise.type === ExerciseType.SINGLE_CHOICE || exercise.type === ExerciseType.MULTIPLE_CHOICE) {
    if (exercise.choices.length < 2) {
      throw new ExerciseError("VALIDATION", "选择题至少需要两个选项", "choices");
    }
    if (exercise.choices.some((choice) => !choice.content.trim())) {
      throw new ExerciseError("VALIDATION", "选项内容不能为空", "choices");
    }
    const correct = exercise.choices.filter((choice) => choice.isCorrect).length;
    if (exercise.type === ExerciseType.SINGLE_CHOICE && correct !== 1) {
      throw new ExerciseError("VALIDATION", "单选题必须恰好有一个正确选项", "choices");
    }
    if (exercise.type === ExerciseType.MULTIPLE_CHOICE && correct < 2) {
      throw new ExerciseError("VALIDATION", "多选题至少需要两个正确选项", "choices");
    }
  } else if (exercise.type === ExerciseType.TRUE_FALSE) {
    const data = readAnswerData(exercise.answerData);
    if (!data || data.kind !== "boolean") throw new ExerciseError("VALIDATION", "判断题必须配置唯一的真假答案", "answerBoolean");
    if (exercise.choices.length > 0) throw new ExerciseError("VALIDATION", "判断题不应保存选择题选项", "choices");
  } else {
    const data = readAnswerData(exercise.answerData);
    if (!data || data.kind !== "fill" || data.answers.length === 0) {
      throw new ExerciseError("VALIDATION", "填空题至少需要一个规范化答案", "fillAnswers");
    }
    if (exercise.choices.length > 0) throw new ExerciseError("VALIDATION", "填空题不应保存选择题选项", "choices");
  }
}

async function rebuildChoices(
  tx: Prisma.TransactionClient,
  exerciseId: string,
  type: ExerciseType,
  choices: Array<{ content: string; isCorrect: boolean }>,
): Promise<void> {
  await tx.exerciseChoice.deleteMany({ where: { exerciseId } });
  if (type !== ExerciseType.SINGLE_CHOICE && type !== ExerciseType.MULTIPLE_CHOICE) return;
  if (choices.length === 0) return;
  await tx.exerciseChoice.createMany({
    data: choices.map((choice, index) => ({
      exerciseId,
      content: choice.content.trim(),
      isCorrect: choice.isCorrect,
      sortOrder: index,
    })),
  });
}

export async function getAdminExerciseStats(): Promise<AdminExerciseStats> {
  const [total, published, draft, archived, lessonLinks] = await Promise.all([
    getPrisma().exercise.count(),
    getPrisma().exercise.count({ where: { status: ExerciseStatus.PUBLISHED } }),
    getPrisma().exercise.count({ where: { status: ExerciseStatus.DRAFT } }),
    getPrisma().exercise.count({ where: { status: ExerciseStatus.ARCHIVED } }),
    getPrisma().lessonExercise.count(),
  ]);
  return { total, published, draft, archived, lessonLinks };
}

export async function listAdminExercises(input: {
  query?: string;
  type?: ExerciseType;
  status?: ExerciseStatus;
  page: number;
}): Promise<{ exercises: AdminExerciseListItem[]; total: number; page: number; pageCount: number }> {
  const page = Math.max(1, input.page);
  const where = {
    ...(input.query ? { prompt: { contains: input.query, mode: "insensitive" as const } } : {}),
    ...(input.type ? { type: input.type } : {}),
    ...(input.status ? { status: input.status } : {}),
  };
  const [total, rows] = await Promise.all([
    getPrisma().exercise.count({ where }),
    getPrisma().exercise.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * ADMIN_EXERCISE_PAGE_SIZE,
      take: ADMIN_EXERCISE_PAGE_SIZE,
      select: {
        id: true,
        type: true,
        prompt: true,
        status: true,
        version: true,
        updatedAt: true,
        publishedAt: true,
        _count: { select: { choices: true, lessonLinks: true } },
      },
    }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / ADMIN_EXERCISE_PAGE_SIZE));
  return {
    exercises: rows.map((row) => ({
      id: row.id,
      type: row.type,
      prompt: row.prompt,
      status: row.status,
      version: row.version,
      updatedAt: row.updatedAt,
      publishedAt: row.publishedAt,
      choiceCount: row._count.choices,
      lessonCount: row._count.lessonLinks,
    })),
    total,
    page,
    pageCount,
  };
}

export async function getAdminExerciseDetail(id: string): Promise<AdminExerciseDetail | null> {
  const exercise = await getPrisma().exercise.findUnique({
    where: { id },
    select: {
      id: true,
      type: true,
      prompt: true,
      explanation: true,
      answerData: true,
      status: true,
      version: true,
      createdAt: true,
      updatedAt: true,
      publishedAt: true,
      choices: { orderBy: { sortOrder: "asc" }, select: { id: true, content: true, isCorrect: true, sortOrder: true } },
      lessonLinks: {
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          courseId: true,
          sortOrder: true,
          lesson: {
            select: {
              id: true,
              slug: true,
              title: true,
              sortOrder: true,
              section: { select: { title: true, sortOrder: true } },
              course: { select: { slug: true, title: true } },
            },
          },
        },
      },
    },
  });
  if (!exercise) return null;
  return {
    ...exercise,
    lessonLinks: exercise.lessonLinks
      .map((link) => ({
        id: link.id,
        courseId: link.courseId,
        courseSlug: link.lesson.course.slug,
        courseTitle: link.lesson.course.title,
        sectionTitle: link.lesson.section.title,
        lessonId: link.lesson.id,
        lessonSlug: link.lesson.slug,
        lessonTitle: link.lesson.title,
        sortOrder: link.sortOrder,
      }))
      .sort((a, b) => a.courseTitle.localeCompare(b.courseTitle, "zh-CN") || a.sortOrder - b.sortOrder),
  };
}

export async function listAdminLessonOptions(): Promise<AdminLessonOption[]> {
  return getPrisma().course.findMany({
    orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }],
    select: {
      id: true,
      slug: true,
      title: true,
      status: true,
      sections: {
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          title: true,
          sortOrder: true,
          lessons: {
            orderBy: { sortOrder: "asc" },
            select: { id: true, slug: true, title: true, status: true, sortOrder: true },
          },
        },
      },
    },
  }).then((courses) =>
    courses.map((course) => ({
      courseId: course.id,
      courseSlug: course.slug,
      courseTitle: course.title,
      courseStatus: course.status,
      sections: course.sections.map((section) => ({
        id: section.id,
        title: section.title,
        lessons: section.lessons.map((lesson) => ({
          id: lesson.id,
          slug: lesson.slug,
          title: lesson.title,
          status: lesson.status,
        })),
      })),
    })),
  );
}

export async function createExercise(input: ExerciseCreateInput, actor: Actor) {
  const result = await getPrisma().$transaction(async (tx) => {
    const exercise = await tx.exercise.create({
      data: {
        type: input.type,
        prompt: input.prompt.trim(),
        explanation: input.explanation,
        answerData: buildAnswerData(input) ?? Prisma.DbNull,
        status: ExerciseStatus.DRAFT,
      },
      select: { id: true, status: true, version: true, updatedAt: true },
    });
    await rebuildChoices(tx, exercise.id, input.type, input.type === ExerciseType.SINGLE_CHOICE || input.type === ExerciseType.MULTIPLE_CHOICE ? input.choices : []);
    await audit(tx, "exercise.create", "exercise", exercise.id, actor, {
      type: input.type,
      choiceCount: input.choices.length,
    });
    return exercise;
  });
  return result;
}

export async function updateExercise(input: ExerciseUpdateInput, actor: Actor) {
  const result = await getPrisma().$transaction(async (tx) => {
    const current = await lockExercise(tx, input.id);
    if (input.mode === "autosave" && current.status === ExerciseStatus.PUBLISHED) {
      throw new ExerciseError("STATUS", "已发布习题禁止自动保存，请使用显式保存");
    }
    if (current.status === ExerciseStatus.ARCHIVED) {
      throw new ExerciseError("STATUS", "已归档习题只读，请先恢复为草稿");
    }
    if (current.status === ExerciseStatus.PUBLISHED && current.type !== input.type) {
      throw new ExerciseError("STATUS", "已发布习题不能改变题型，避免破坏历史判题兼容性");
    }
    if (current.version !== input.expectedVersion) {
      throw new ExerciseError("CONFLICT", "习题已被其他操作更新，请刷新后重试");
    }

    await tx.exercise.update({
      where: { id: current.id },
      data: {
        type: input.type,
        prompt: input.prompt.trim(),
        explanation: input.explanation,
        answerData: buildAnswerData(input) ?? Prisma.DbNull,
        version: current.version + 1,
      },
    });
    await rebuildChoices(tx, current.id, input.type, input.type === ExerciseType.SINGLE_CHOICE || input.type === ExerciseType.MULTIPLE_CHOICE ? input.choices : []);
    await audit(tx, "exercise.update", "exercise", current.id, actor, {
      type: input.type,
      status: current.status,
      choiceCount: input.choices.length,
      autosave: input.mode === "autosave",
    });
    return { id: current.id, status: current.status, version: current.version + 1 };
  });
  return result;
}

export async function transitionExercise(input: ExerciseTransitionInput, actor: Actor) {
  const result = await getPrisma().$transaction(async (tx) => {
    const current = await lockExercise(tx, input.id);
    if (current.version !== input.expectedVersion) throw new ExerciseError("CONFLICT", "习题已被其他操作更新，请刷新后重试");

    if (input.operation === "publish") {
      if (current.status !== ExerciseStatus.DRAFT) throw new ExerciseError("STATUS", "只有草稿可以发布");
      await validateForPublish(tx, current.id);
      await tx.exercise.update({
        where: { id: current.id },
        data: { status: ExerciseStatus.PUBLISHED, publishedAt: current.publishedAt ?? new Date(), version: current.version + 1 },
      });
      await audit(tx, "exercise.publish", "exercise", current.id, actor, { type: current.type });
    } else if (input.operation === "archive") {
      if (current.status !== ExerciseStatus.PUBLISHED) throw new ExerciseError("STATUS", "只有已发布习题可以归档");
      await tx.exercise.update({ where: { id: current.id }, data: { status: ExerciseStatus.ARCHIVED, version: current.version + 1 } });
      await audit(tx, "exercise.archive", "exercise", current.id, actor, { type: current.type });
    } else {
      if (current.status !== ExerciseStatus.ARCHIVED) throw new ExerciseError("STATUS", "只有已归档习题可以恢复为草稿");
      await tx.exercise.update({ where: { id: current.id }, data: { status: ExerciseStatus.DRAFT, version: current.version + 1 } });
      await audit(tx, "exercise.restore", "exercise", current.id, actor, { type: current.type });
    }
    return { id: current.id, status: input.operation === "publish" ? ExerciseStatus.PUBLISHED : input.operation === "archive" ? ExerciseStatus.ARCHIVED : ExerciseStatus.DRAFT, version: current.version + 1 };
  });
  return result;
}

export async function addLessonExercise(input: LessonExerciseInput, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    const lesson = await tx.lesson.findFirst({
      where: { id: input.lessonId, courseId: input.courseId },
      select: { id: true, courseId: true, title: true },
    });
    if (!lesson) throw new ExerciseError("NOT_FOUND", "章节不存在，或不属于该课程");
    const exercise = await tx.exercise.findUnique({ where: { id: input.exerciseId }, select: { id: true } });
    if (!exercise) throw new ExerciseError("NOT_FOUND", "习题不存在");
    const existing = await tx.lessonExercise.findUnique({
      where: { lessonId_exerciseId: { lessonId: lesson.id, exerciseId: exercise.id } },
    });
    if (existing) throw new ExerciseError("CONFLICT", "该习题已经关联到这个章节");

    const last = await tx.lessonExercise.findFirst({
      where: { lessonId: lesson.id },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const sortOrder = (last?.sortOrder ?? -1) + 1;
    const link = await tx.lessonExercise.create({
      data: { courseId: lesson.courseId, lessonId: lesson.id, exerciseId: exercise.id, sortOrder },
      select: { id: true, sortOrder: true },
    });
    await audit(tx, "exercise.link.add", "lesson_exercise", link.id, actor, {
      courseId: lesson.courseId,
      lessonId: lesson.id,
      exerciseId: exercise.id,
      sortOrder,
    });
    return link;
  });
}

export async function removeLessonExercise(id: string, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    const link = await tx.lessonExercise.findUnique({ where: { id }, select: { id: true, courseId: true, lessonId: true, exerciseId: true } });
    if (!link) throw new ExerciseError("NOT_FOUND", "习题关联不存在");
    await tx.lessonExercise.delete({ where: { id } });
    await audit(tx, "exercise.link.remove", "lesson_exercise", id, actor, {
      courseId: link.courseId,
      lessonId: link.lessonId,
      exerciseId: link.exerciseId,
    });
  });
}

export async function moveLessonExercise(input: LessonExerciseMoveInput, actor: Actor) {
  return getPrisma().$transaction(async (tx) => {
    const link = await tx.lessonExercise.findUnique({ where: { id: input.id }, select: { id: true, lessonId: true, sortOrder: true } });
    if (!link) throw new ExerciseError("NOT_FOUND", "习题关联不存在");
    const rows = await tx.lessonExercise.findMany({
      where: { lessonId: link.lessonId },
      orderBy: { sortOrder: "asc" },
      select: { id: true, sortOrder: true },
    });
    const index = rows.findIndex((row) => row.id === link.id);
    const neighbor = rows[input.direction === "up" ? index - 1 : index + 1];
    if (!neighbor) return { id: link.id, sortOrder: link.sortOrder };
    const max = await tx.lessonExercise.findFirst({ where: { lessonId: link.lessonId }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
    const temp = (max?.sortOrder ?? 0) + 1;
    await tx.lessonExercise.update({ where: { id: link.id }, data: { sortOrder: temp } });
    await tx.lessonExercise.update({ where: { id: neighbor.id }, data: { sortOrder: link.sortOrder } });
    await tx.lessonExercise.update({ where: { id: link.id }, data: { sortOrder: neighbor.sortOrder } });
    await audit(tx, "exercise.link.move", "lesson_exercise", link.id, actor, { lessonId: link.lessonId, direction: input.direction });
    return { id: link.id, sortOrder: neighbor.sortOrder };
  });
}

export async function listPublicExercisesForLesson(courseSlug: string, lessonSlug: string): Promise<PublicExercise[]> {
  const lesson = await getPrisma().lesson.findFirst({
    where: {
      slug: lessonSlug,
      status: CourseStatus.PUBLISHED,
      course: { slug: courseSlug, status: CourseStatus.PUBLISHED },
    },
    select: {
      lessonExercises: {
        where: { exercise: { status: ExerciseStatus.PUBLISHED } },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: {
          exercise: {
            select: {
              id: true,
              type: true,
              prompt: true,
              version: true,
              choices: {
                orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
                select: { id: true, content: true, sortOrder: true },
              },
            },
          },
        },
      },
    },
  });
  return lesson?.lessonExercises.map((link) => link.exercise) ?? [];
}

export class JudgeError extends Error {
  readonly code: "VALIDATION" | "NOT_FOUND";

  constructor(code: "VALIDATION" | "NOT_FOUND", message: string) {
    super(message);
    this.name = "JudgeError";
    this.code = code;
  }
}

export async function judgeExercise(exerciseId: string, input: JudgeExerciseInput): Promise<JudgeResult> {
  const exercise = await getPrisma().exercise.findFirst({
    where: {
      id: exerciseId,
      status: ExerciseStatus.PUBLISHED,
      lessonLinks: {
        some: {
          lesson: {
            slug: input.lessonSlug,
            status: CourseStatus.PUBLISHED,
            course: { slug: input.courseSlug, status: CourseStatus.PUBLISHED },
          },
        },
      },
    },
    select: {
      id: true,
      type: true,
      version: true,
      explanation: true,
      answerData: true,
      choices: { select: { id: true, isCorrect: true, content: true } },
    },
  });
  if (!exercise) throw new JudgeError("NOT_FOUND", "习题不存在或不可公开访问");

  let correct = false;
  if (exercise.type === ExerciseType.SINGLE_CHOICE) {
    if (!input.choiceId) throw new JudgeError("VALIDATION", "请选择一个选项");
    const choice = exercise.choices.find((item) => item.id === input.choiceId);
    if (!choice) throw new JudgeError("VALIDATION", "选项不属于当前习题");
    correct = choice.isCorrect;
  } else if (exercise.type === ExerciseType.MULTIPLE_CHOICE) {
    if (!input.choiceIds) throw new JudgeError("VALIDATION", "请选择答案");
    const selected = Array.from(new Set(input.choiceIds));
    if (selected.some((id) => !exercise.choices.some((choice) => choice.id === id))) {
      throw new JudgeError("VALIDATION", "选项不属于当前习题");
    }
    const correctIds = exercise.choices.filter((choice) => choice.isCorrect).map((choice) => choice.id);
    correct = selected.length === correctIds.length && selected.every((id) => correctIds.includes(id));
  } else if (exercise.type === ExerciseType.TRUE_FALSE) {
    if (typeof input.boolean !== "boolean") throw new JudgeError("VALIDATION", "请选择正确或错误");
    const answer = readAnswerData(exercise.answerData);
    correct = answer?.kind === "boolean" && input.boolean === answer.value;
  } else {
    if (typeof input.text !== "string") throw new JudgeError("VALIDATION", "请输入答案");
    const answer = readAnswerData(exercise.answerData);
    const submitted = normalizeFillAnswer(input.text);
    correct = answer?.kind === "fill" && submitted.length > 0 && answer.answers.includes(submitted);
  }

  let explanationHtml: string | null = null;
  if (exercise.explanation.trim()) {
    try {
      explanationHtml = (await renderMarkdown(exercise.explanation)).html;
    } catch {
      explanationHtml = null;
    }
  }

  return {
    correct,
    explanationHtml,
    exerciseId: exercise.id,
    version: exercise.version,
    submittedAt: new Date(),
  };
}

