"use client";

import { useActionState } from "react";
import { Check, CheckCircle2, Loader2 } from "lucide-react";
import { completeLessonAction, type LessonCompletionState } from "@/server/learning/actions";

const initialState: LessonCompletionState = {};

export function LessonCompletionForm({
  status,
  courseSlug,
  lessonSlug,
  csrfToken,
}: {
  status: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";
  courseSlug: string;
  lessonSlug: string;
  csrfToken: string;
}) {
  const [state, formAction, pending] = useActionState(completeLessonAction, initialState);
  const completed = status === "COMPLETED" || Boolean(state.ok);

  return (
    <div className="mt-8 rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">本章学习状态</p>
          <p className="mt-1 text-xs leading-5 text-[color:var(--muted)]">
            {completed
              ? "已标记完成。完成状态只会由这个按钮写入，阅读本身不等于掌握。"
              : "阅读完成后需要手动确认；完成记录会保存在当前账户。"}
          </p>
        </div>
        {completed ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4" aria-hidden /> 已完成
          </span>
        ) : (
          <form action={formAction}>
            <input type="hidden" name="csrfToken" value={csrfToken} />
            <input type="hidden" name="courseSlug" value={courseSlug} />
            <input type="hidden" name="lessonSlug" value={lessonSlug} />
            <button
              type="submit"
              disabled={pending}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Check className="h-3.5 w-3.5" aria-hidden />}
              {pending ? "保存中…" : "标记本章完成"}
            </button>
          </form>
        )}
      </div>
      {state.ok ? (
        <p role="status" className="mt-3 text-xs text-emerald-700 dark:text-emerald-300">
          {state.ok}
        </p>
      ) : null}
      {state.error ? (
        <p role="alert" className="mt-3 text-xs text-rose-700 dark:text-rose-300">
          {state.error}
        </p>
      ) : null}
    </div>
  );
}
