"use server";

import { Prisma } from "@/generated/prisma/client";
import type { CourseStatus } from "@/generated/prisma/enums";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertCsrf, CSRF_FIELD } from "@/server/auth/csrf";
import { AuthError } from "@/server/auth/errors";
import { requireAdminAction } from "@/server/auth/guard";
import {
  CourseError,
  createCourse,
  createLesson,
  moveLessonDown,
  moveLessonUp,
  moveSectionDown,
  moveSectionUp,
  saveLesson,
  saveSection,
  transitionCourse,
  updateCourse,
} from "./service";
import {
  courseCreateInputSchema,
  courseTransitionInputSchema,
  courseUpdateInputSchema,
  lessonCreateInputSchema,
  lessonMoveInputSchema,
  lessonSaveInputSchema,
  sectionInputSchema,
  sectionMoveInputSchema,
  type LessonSaveInput,
} from "./schemas";

export interface LessonActionResult {
  ok: boolean;
  code?: "VALIDATION" | "AUTH" | "CSRF" | "NOT_FOUND" | "CONFLICT" | "STATUS" | "SLUG_CONFLICT" | "DB";
  message?: string;
  field?: string;
  id?: string;
  status?: CourseStatus;
  version?: number;
  updatedAt?: string;
}

function actionFailure(error: unknown): LessonActionResult {
  if (error instanceof CourseError) {
    return { ok: false, code: error.code, message: error.message, field: error.field };
  }
  if (error instanceof AuthError) {
    return {
      ok: false,
      code: error.code === "CSRF_FAILED" || error.code === "BAD_ORIGIN" ? "CSRF" : "AUTH",
      message: error.code === "UNAUTHENTICATED" ? "登录已失效，请重新登录" : "无权执行该操作",
    };
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      return { ok: false, code: "SLUG_CONFLICT", message: "slug 已被占用，请换一个", field: "slug" };
    }
    if (error.code === "P2025") return { ok: false, code: "NOT_FOUND", message: "目标内容不存在" };
    if (error.code === "P2003") return { ok: false, code: "NOT_FOUND", message: "课程分组或上级课程不存在" };
    if (error.code === "P2034") return { ok: false, code: "CONFLICT", message: "数据已被其他操作更新，请刷新后重试" };
  }
  console.error("[admin-course] action_failed");
  return { ok: false, code: "DB", message: "保存失败，请稍后重试" };
}

function validationFailure(error: { issues: Array<{ message: string; path: PropertyKey[] }> }): LessonActionResult {
  const first = error.issues[0];
  return {
    ok: false,
    code: "VALIDATION",
    message: first?.message ?? "输入格式不正确",
    field: first?.path[0] === undefined ? undefined : String(first?.path[0]),
  };
}

async function assertActionCsrf(token: string): Promise<void> {
  const data = new FormData();
  data.set(CSRF_FIELD, token);
  await assertCsrf(data);
}

function revalidateCourse(courseId?: string, lessonId?: string) {
  revalidatePath("/admin");
  revalidatePath("/admin/courses");
  if (courseId) revalidatePath(`/admin/courses/${courseId}`);
  if (courseId && lessonId) revalidatePath(`/admin/courses/${courseId}/lessons/${lessonId}`);
}

function formValue(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function redirectWith(path: string, result: string): never {
  const separator = path.includes("?") ? "&" : "?";
  redirect(`${path}${separator}result=${encodeURIComponent(result)}`);
}

function actionResultCode(error: unknown): string {
  if (error instanceof CourseError) return error.code.toLowerCase();
  if (error instanceof AuthError) return "auth";
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "slug-conflict";
  return "db";
}

export async function createCourseAction(formData: FormData): Promise<void> {
  const parsed = courseCreateInputSchema.safeParse({
    title: formValue(formData, "title"),
    slug: formValue(formData, "slug"),
    summary: formValue(formData, "summary"),
    description: formValue(formData, "description"),
    difficulty: formValue(formData, "difficulty") || "BEGINNER",
    sortOrder: formValue(formData, "sortOrder") || "0",
  });
  if (!parsed.success) redirectWith("/admin/courses/new", "invalid");

  let outcome = "db";
  let newId: string | undefined;
  try {
    const session = await requireAdminAction();
    await assertActionCsrf(formValue(formData, "csrfToken"));
    const course = await createCourse(parsed.data, session.user);
    newId = course.id;
    outcome = "created";
    revalidateCourse(course.id);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  if (outcome !== "created" || !newId) redirectWith("/admin/courses/new", outcome);
  redirect(`/admin/courses/${newId}?result=created`);
}

export async function updateCourseAction(formData: FormData): Promise<void> {
  const id = formValue(formData, "id");
  const parsed = courseUpdateInputSchema.safeParse({
    id,
    expectedVersion: formValue(formData, "expectedVersion"),
    title: formValue(formData, "title"),
    slug: formValue(formData, "slug"),
    summary: formValue(formData, "summary"),
    description: formValue(formData, "description"),
    difficulty: formValue(formData, "difficulty"),
    sortOrder: formValue(formData, "sortOrder") || "0",
  });
  const returnPath = id ? `/admin/courses/${id}` : "/admin/courses";
  if (!parsed.success) redirectWith(returnPath, "invalid");

  let outcome = "db";
  try {
    const session = await requireAdminAction();
    await assertActionCsrf(formValue(formData, "csrfToken"));
    await updateCourse(parsed.data, session.user);
    outcome = "updated";
    revalidateCourse(parsed.data.id);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  redirectWith(returnPath, outcome);
}

export async function transitionCourseAction(formData: FormData): Promise<void> {
  const id = formValue(formData, "id");
  const parsed = courseTransitionInputSchema.safeParse({
    id,
    expectedVersion: formValue(formData, "expectedVersion"),
    operation: formValue(formData, "operation"),
  });
  const returnPath = id ? `/admin/courses/${id}` : "/admin/courses";
  if (!parsed.success) redirectWith(returnPath, "invalid");

  let outcome = "db";
  try {
    const session = await requireAdminAction();
    await assertActionCsrf(formValue(formData, "csrfToken"));
    await transitionCourse(parsed.data, session.user);
    outcome = parsed.data.operation === "publish" ? "published" : parsed.data.operation === "archive" ? "archived" : "restored";
    revalidateCourse(parsed.data.id);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  redirectWith(returnPath, outcome);
}

export async function saveSectionAction(formData: FormData): Promise<void> {
  const id = formValue(formData, "id");
  const courseId = formValue(formData, "courseId");
  const parsed = sectionInputSchema.safeParse({
    id: id || undefined,
    courseId,
    expectedVersion: formValue(formData, "expectedVersion") || undefined,
    title: formValue(formData, "title"),
    summary: formValue(formData, "summary"),
  });
  const returnPath = courseId ? `/admin/courses/${courseId}` : "/admin/courses";
  if (!parsed.success) redirectWith(returnPath, "invalid");

  let outcome = "db";
  try {
    const session = await requireAdminAction();
    await assertActionCsrf(formValue(formData, "csrfToken"));
    await saveSection(parsed.data, session.user);
    outcome = id ? "section-updated" : "section-created";
    revalidateCourse(courseId);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  redirectWith(returnPath, outcome);
}

export async function moveSectionAction(formData: FormData): Promise<void> {
  const parsed = sectionMoveInputSchema.safeParse({
    courseId: formValue(formData, "courseId"),
    id: formValue(formData, "id"),
    direction: formValue(formData, "direction"),
  });
  const returnPath = formValue(formData, "courseId")
    ? `/admin/courses/${formValue(formData, "courseId")}`
    : "/admin/courses";
  if (!parsed.success) redirectWith(returnPath, "invalid");

  let outcome = "db";
  try {
    const session = await requireAdminAction();
    await assertActionCsrf(formValue(formData, "csrfToken"));
    if (parsed.data.direction === "up") await moveSectionUp(parsed.data, session.user);
    else await moveSectionDown(parsed.data, session.user);
    outcome = "section-moved";
    revalidateCourse(parsed.data.courseId);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  redirectWith(returnPath, outcome);
}

export async function createLessonAction(formData: FormData): Promise<void> {
  const courseId = formValue(formData, "courseId");
  const sectionId = formValue(formData, "sectionId");
  const parsed = lessonCreateInputSchema.safeParse({
    courseId,
    sectionId,
    title: formValue(formData, "title"),
    slug: formValue(formData, "slug"),
    summary: formValue(formData, "summary"),
    estimatedMinutes: formValue(formData, "estimatedMinutes") || "15",
  });
  const returnPath = courseId ? `/admin/courses/${courseId}` : "/admin/courses";
  if (!parsed.success) redirectWith(returnPath, "invalid");

  let outcome = "db";
  let newLessonId: string | undefined;
  try {
    const session = await requireAdminAction();
    await assertActionCsrf(formValue(formData, "csrfToken"));
    const lesson = await createLesson(parsed.data, session.user);
    newLessonId = lesson.id;
    outcome = "lesson-created";
    revalidateCourse(courseId, lesson.id);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  if (outcome !== "lesson-created" || !newLessonId) redirectWith(returnPath, outcome);
  redirect(`/admin/courses/${courseId}/lessons/${newLessonId}?result=created`);
}

export async function moveLessonAction(formData: FormData): Promise<void> {
  const parsed = lessonMoveInputSchema.safeParse({
    courseId: formValue(formData, "courseId"),
    sectionId: formValue(formData, "sectionId"),
    id: formValue(formData, "id"),
    direction: formValue(formData, "direction"),
  });
  const returnPath = formValue(formData, "courseId")
    ? `/admin/courses/${formValue(formData, "courseId")}`
    : "/admin/courses";
  if (!parsed.success) redirectWith(returnPath, "invalid");

  let outcome = "db";
  try {
    const session = await requireAdminAction();
    await assertActionCsrf(formValue(formData, "csrfToken"));
    if (parsed.data.direction === "up") await moveLessonUp(parsed.data, session.user);
    else await moveLessonDown(parsed.data, session.user);
    outcome = "lesson-moved";
    revalidateCourse(parsed.data.courseId, parsed.data.id);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  redirectWith(returnPath, outcome);
}

export async function saveLessonAction(input: LessonSaveInput): Promise<LessonActionResult> {
  const parsed = lessonSaveInputSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  let session;
  try {
    session = await requireAdminAction();
    await assertActionCsrf(parsed.data.csrfToken);
  } catch (error) {
    return actionFailure(error);
  }

  try {
    const lesson = await saveLesson(parsed.data, session.user);
    revalidateCourse(parsed.data.courseId, lesson.id);
    return {
      ok: true,
      id: lesson.id,
      status: lesson.status,
      version: lesson.version,
      updatedAt: lesson.updatedAt.toISOString(),
    };
  } catch (error) {
    return actionFailure(error);
  }
}
