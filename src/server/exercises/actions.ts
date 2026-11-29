"use server";

import { Prisma } from "@/generated/prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertCsrf } from "@/server/auth/csrf";
import { AuthError } from "@/server/auth/errors";
import { requireAdminAction } from "@/server/auth/guard";
import {
  ExerciseError,
  addLessonExercise,
  createExercise,
  moveLessonExercise,
  removeLessonExercise,
  transitionExercise,
  updateExercise,
} from "./service";
import {
  exerciseCreateInputSchema,
  exerciseTransitionInputSchema,
  exerciseUpdateInputSchema,
  lessonExerciseInputSchema,
  lessonExerciseMoveInputSchema,
  lessonExerciseRemoveInputSchema,
} from "./schemas";

function formValue(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function parseJsonArray(formData: FormData, key: string): unknown {
  const raw = formValue(formData, key);
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function exerciseFromForm(formData: FormData) {
  return {
    type: formValue(formData, "type"),
    prompt: formValue(formData, "prompt"),
    explanation: formValue(formData, "explanation"),
    choices: parseJsonArray(formData, "choicesJson"),
    answerBoolean: formData.has("answerBoolean") ? formValue(formData, "answerBoolean") === "true" : undefined,
    fillAnswers: parseJsonArray(formData, "fillAnswersJson"),
  };
}

function redirectWith(path: string, result: string): never {
  const separator = path.includes("?") ? "&" : "?";
  redirect(`${path}${separator}result=${encodeURIComponent(result)}`);
}

function actionResultCode(error: unknown): string {
  if (error instanceof ExerciseError) return error.code.toLowerCase();
  if (error instanceof AuthError) return "auth";
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return "conflict";
    if (error.code === "P2003") return "not_found";
  }
  return "db";
}

function revalidateExercise(id?: string, courseId?: string) {
  revalidatePath("/admin");
  revalidatePath("/admin/exercises");
  revalidatePath("/admin/courses");
  if (id) revalidatePath(`/admin/exercises/${id}`);
  if (courseId) revalidatePath(`/admin/courses/${courseId}`);
}

export async function createExerciseAction(formData: FormData): Promise<void> {
  const parsed = exerciseCreateInputSchema.safeParse(exerciseFromForm(formData));
  if (!parsed.success) redirectWith("/admin/exercises/new", "invalid");
  let outcome = "db";
  let id: string | undefined;
  try {
    const session = await requireAdminAction();
    await assertCsrf(formData);
    const exercise = await createExercise(parsed.data, session.user);
    id = exercise.id;
    outcome = "created";
    revalidateExercise(id);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  if (!id) redirectWith("/admin/exercises/new", outcome);
  redirect(`/admin/exercises/${id}?result=created`);
}

export async function updateExerciseAction(formData: FormData): Promise<void> {
  const id = formValue(formData, "id");
  const parsed = exerciseUpdateInputSchema.safeParse({
    ...exerciseFromForm(formData),
    id,
    expectedVersion: formValue(formData, "expectedVersion"),
    mode: formValue(formData, "mode") || "save",
  });
  const returnPath = id ? `/admin/exercises/${id}` : "/admin/exercises";
  if (!parsed.success) redirectWith(returnPath, "invalid");
  let outcome = "db";
  try {
    const session = await requireAdminAction();
    await assertCsrf(formData);
    await updateExercise(parsed.data, session.user);
    outcome = "updated";
    revalidateExercise(id);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  redirectWith(returnPath, outcome);
}

export async function transitionExerciseAction(formData: FormData): Promise<void> {
  const id = formValue(formData, "id");
  const parsed = exerciseTransitionInputSchema.safeParse({
    id,
    expectedVersion: formValue(formData, "expectedVersion"),
    operation: formValue(formData, "operation"),
  });
  const returnPath = id ? `/admin/exercises/${id}` : "/admin/exercises";
  if (!parsed.success) redirectWith(returnPath, "invalid");
  let outcome = "db";
  try {
    const session = await requireAdminAction();
    await assertCsrf(formData);
    await transitionExercise(parsed.data, session.user);
    outcome = parsed.data.operation === "publish" ? "published" : parsed.data.operation === "archive" ? "archived" : "restored";
    revalidateExercise(id);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  redirectWith(returnPath, outcome);
}

export async function addLessonExerciseAction(formData: FormData): Promise<void> {
  const exerciseId = formValue(formData, "exerciseId");
  const parsed = lessonExerciseInputSchema.safeParse({
    courseId: formValue(formData, "courseId"),
    lessonId: formValue(formData, "lessonId"),
    exerciseId,
  });
  const returnPath = exerciseId ? `/admin/exercises/${exerciseId}` : "/admin/exercises";
  if (!parsed.success) redirectWith(returnPath, "invalid");
  let outcome = "db";
  try {
    const session = await requireAdminAction();
    await assertCsrf(formData);
    await addLessonExercise(parsed.data, session.user);
    outcome = "linked";
    revalidateExercise(exerciseId, parsed.data.courseId);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  redirectWith(returnPath, outcome);
}

export async function removeLessonExerciseAction(formData: FormData): Promise<void> {
  const exerciseId = formValue(formData, "exerciseId");
  const parsed = lessonExerciseRemoveInputSchema.safeParse({ id: formValue(formData, "linkId") });
  const returnPath = exerciseId ? `/admin/exercises/${exerciseId}` : "/admin/exercises";
  if (!parsed.success) redirectWith(returnPath, "invalid");
  let outcome = "db";
  try {
    const session = await requireAdminAction();
    await assertCsrf(formData);
    await removeLessonExercise(parsed.data.id, session.user);
    outcome = "unlinked";
    revalidateExercise(exerciseId);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  redirectWith(returnPath, outcome);
}

export async function moveLessonExerciseAction(formData: FormData): Promise<void> {
  const exerciseId = formValue(formData, "exerciseId");
  const parsed = lessonExerciseMoveInputSchema.safeParse({
    id: formValue(formData, "linkId"),
    direction: formValue(formData, "direction"),
  });
  const returnPath = exerciseId ? `/admin/exercises/${exerciseId}` : "/admin/exercises";
  if (!parsed.success) redirectWith(returnPath, "invalid");
  let outcome = "db";
  try {
    const session = await requireAdminAction();
    await assertCsrf(formData);
    await moveLessonExercise(parsed.data, session.user);
    outcome = "linked-moved";
    revalidateExercise(exerciseId);
  } catch (error) {
    outcome = actionResultCode(error);
  }
  redirectWith(returnPath, outcome);
}
