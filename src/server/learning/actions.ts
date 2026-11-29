"use server";

import { revalidatePath } from "next/cache";
import { assertCsrf } from "@/server/auth/csrf";
import { requireLearnerAction } from "@/server/auth/guard";
import { AuthError } from "@/server/auth/errors";
import { completeLesson } from "./progress";
import { lessonLearningInputSchema } from "./schemas";

export interface LessonCompletionState {
  ok?: string;
  error?: string;
}

export async function completeLessonAction(
  _prev: LessonCompletionState,
  formData: FormData,
): Promise<LessonCompletionState> {
  const parsed = lessonLearningInputSchema.safeParse({
    courseSlug: formData.get("courseSlug"),
    lessonSlug: formData.get("lessonSlug"),
  });
  if (!parsed.success) return { error: "章节信息无效，请刷新后重试。" };

  try {
    const session = await requireLearnerAction();
    await assertCsrf(formData);
    const result = await completeLesson(session.user.id, parsed.data.courseSlug, parsed.data.lessonSlug);
    if (!result) return { error: "章节已下线或不可访问。" };
    revalidatePath(`/learn/${parsed.data.courseSlug}/${parsed.data.lessonSlug}`);
    revalidatePath(`/learn/${parsed.data.courseSlug}`);
    revalidatePath("/learn/me");
    return { ok: "已完成本章，进度已保存。" };
  } catch (error) {
    if (error instanceof AuthError) return { error: "登录状态已失效，请重新登录后完成本章。" };
    console.error("complete lesson failed", error instanceof Error ? error.message : "unknown error");
    return { error: "保存进度失败，请稍后重试。" };
  }
}
