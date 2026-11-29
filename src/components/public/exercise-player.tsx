"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { CheckCircle2, RotateCcw, Send, XCircle } from "lucide-react";
import type { PublicExercise } from "@/server/exercises/service";
import { EXERCISE_TYPE_LABELS } from "@/lib/exercise-labels";
import { cn } from "@/lib/utils";

type ExerciseAnswer = string | boolean | string[];
type Feedback =
  | {
      correct: boolean;
      explanationHtml: string | null;
      persisted: boolean;
      authenticated: boolean;
      replayed: boolean;
    }
  | { error: string };

function newIdempotencyKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface ExercisePlayerItem extends PublicExercise {
  promptHtml: string;
  promptRenderFailed: boolean;
}

const choiceLabel = (index: number) => String.fromCharCode(65 + index);

function typeHint(type: PublicExercise["type"]): string {
  if (type === "SINGLE_CHOICE") return "单项选择：只有一个正确答案";
  if (type === "MULTIPLE_CHOICE") return "多项选择：全部选对才得分";
  if (type === "TRUE_FALSE") return "判断题：选择正确或错误";
  return "填空题：忽略首尾空格、大小写与连续空格";
}

function answerPayload(type: PublicExercise["type"], answer: ExerciseAnswer) {
  if (type === "SINGLE_CHOICE") return { choiceId: typeof answer === "string" ? answer : "" };
  if (type === "MULTIPLE_CHOICE") return { choiceIds: Array.isArray(answer) ? answer : [] };
  if (type === "TRUE_FALSE") return { boolean: typeof answer === "boolean" ? answer : undefined };
  return { text: typeof answer === "string" ? answer : "" };
}

function hasAnswer(type: PublicExercise["type"], answer: ExerciseAnswer | undefined): boolean {
  if (answer === undefined) return false;
  if (type === "MULTIPLE_CHOICE") return Array.isArray(answer) && answer.length > 0;
  if (type === "TRUE_FALSE") return typeof answer === "boolean";
  if (type === "SINGLE_CHOICE") return typeof answer === "string" && answer.length > 0;
  return typeof answer === "string" && answer.trim().length > 0;
}

export function ExercisePlayer({
  exercises,
  courseSlug,
  lessonSlug,
  authenticated,
}: {
  exercises: ExercisePlayerItem[];
  courseSlug: string;
  lessonSlug: string;
  authenticated: boolean;
}) {
  const [answers, setAnswers] = useState<Record<string, ExerciseAnswer | undefined>>({});
  const [feedback, setFeedback] = useState<Record<string, Feedback | undefined>>({});
  const [busy, setBusy] = useState<Record<string, boolean | undefined>>({});
  const idempotencyKeys = useRef<Record<string, string | undefined>>({});

  if (exercises.length === 0) return null;

  const setAnswer = (id: string, value: ExerciseAnswer) => {
    setAnswers((current) => ({ ...current, [id]: value }));
    // 答案改变后旧结果与幂等键都失效，下一次提交必须产生新记录。
    idempotencyKeys.current[id] = undefined;
    setFeedback((current) => ({ ...current, [id]: undefined }));
  };

  const submit = async (exercise: PublicExercise) => {
    const answer = answers[exercise.id];
    if (!hasAnswer(exercise.type, answer)) {
      setFeedback((current) => ({ ...current, [exercise.id]: { error: "请先完成作答。" } }));
      return;
    }
    const idempotencyKey = idempotencyKeys.current[exercise.id] ?? newIdempotencyKey();
    idempotencyKeys.current[exercise.id] = idempotencyKey;
    setBusy((current) => ({ ...current, [exercise.id]: true }));
    setFeedback((current) => ({ ...current, [exercise.id]: undefined }));
    try {
      const response = await fetch(`/api/exercises/${exercise.id}/check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          courseSlug,
          lessonSlug,
          expectedVersion: exercise.version,
          idempotencyKey,
          ...answerPayload(exercise.type, answer as ExerciseAnswer),
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | {
            ok: true;
            authenticated: boolean;
            persisted: boolean;
            replayed: boolean;
            correct: boolean;
            explanationHtml: string | null;
          }
        | { ok: false; error?: string; currentVersion?: number }
        | null;
      if (!response.ok || !payload || payload.ok !== true) {
        const serverError = payload && payload.ok === false ? payload.error : undefined;
        const message =
          response.status === 409 && serverError === "VERSION_CONFLICT"
            ? "题面已更新，请刷新页面后按当前版本重新作答。"
            : response.status === 429
              ? "提交过于频繁，请稍后再试。"
              : response.status === 404
                ? "这道题已下线、已归档或不属于当前章节。"
                : "提交失败，请稍后重试。";
        setFeedback((current) => ({ ...current, [exercise.id]: { error: message } }));
        return;
      }
      setFeedback((current) => ({
        ...current,
        [exercise.id]: {
          correct: payload.correct,
          explanationHtml: payload.explanationHtml,
          persisted: payload.persisted,
          authenticated: payload.authenticated,
          replayed: payload.replayed,
        },
      }));
      if (payload.persisted) idempotencyKeys.current[exercise.id] = undefined;
    } catch {
      setFeedback((current) => ({ ...current, [exercise.id]: { error: "网络异常，请稍后重试。" } }));
    } finally {
      setBusy((current) => ({ ...current, [exercise.id]: false }));
    }
  };

  return (
    <section id="exercises" aria-labelledby="exercises-title" className="mt-10 scroll-mt-24">
      <div className="flex flex-wrap items-end justify-between gap-3 border-t border-[color:var(--border)] pt-6">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-[color:var(--muted)]">Practice</p>
          <h2 id="exercises-title" className="mt-1 text-2xl font-semibold tracking-tight">章节练习</h2>
          <p className="mt-1 text-xs leading-5 text-[color:var(--muted)]">
            {authenticated
              ? "即时判题并保存到个人学习记录；历史答案不会被后续改题覆盖。"
              : "即时判题，不保存长期答题记录；登录后作答可保存成绩和错题。"}
          </p>
        </div>
        <span className="rounded-full border border-[color:var(--border)] px-2.5 py-1 text-[10px] text-[color:var(--muted)]">
          {exercises.length} 道题
        </span>
      </div>

      <div className="mt-5 space-y-5">
        {exercises.map((exercise, index) => {
          const answer = answers[exercise.id];
          const result = feedback[exercise.id];
          const isBusy = Boolean(busy[exercise.id]);
          const inputName = `exercise-${exercise.id}`;
          return (
            <article key={exercise.id} id={`exercise-${exercise.id}`} className="rounded-xl border border-[color:var(--border)] bg-[color:var(--card)] p-4 sm:p-5">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit(exercise);
                }}
                aria-describedby={`exercise-${exercise.id}-hint exercise-${exercise.id}-result`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-sky-600/10 px-1.5 text-[11px] font-semibold text-sky-700 dark:bg-sky-400/10 dark:text-sky-300">
                    {index + 1}
                  </span>
                  <span className="rounded-md border border-[color:var(--border)] px-2 py-0.5 text-[10px] text-[color:var(--muted)]">
                    {EXERCISE_TYPE_LABELS[exercise.type]}
                  </span>
                  <span id={`exercise-${exercise.id}-hint`} className="text-[10px] text-[color:var(--muted)]">
                    {typeHint(exercise.type)}
                  </span>
                </div>

                <div className="mt-3">
                  {exercise.promptRenderFailed ? (
                    <p className="text-sm leading-7 whitespace-pre-wrap">{exercise.prompt}</p>
                  ) : (
                    <div className="article-body text-sm leading-7" dangerouslySetInnerHTML={{ __html: exercise.promptHtml }} />
                  )}
                </div>

                {"choices" in exercise && exercise.choices.length > 0 ? (
                  exercise.type === "MULTIPLE_CHOICE" ? (
                    <fieldset className="mt-4 space-y-2" disabled={isBusy}>
                      <legend className="sr-only">选择所有正确选项</legend>
                      {exercise.choices.map((choice, choiceIndex) => {
                        const checked = Array.isArray(answer) && answer.includes(choice.id);
                        return (
                          <label
                            key={choice.id}
                            className={cn(
                              "flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm leading-6 transition-colors",
                              checked
                                ? "border-sky-300 bg-sky-50 dark:border-sky-700 dark:bg-sky-950/40"
                                : "border-[color:var(--border)] hover:border-sky-300",
                            )}
                          >
                            <input
                              type="checkbox"
                              name={inputName}
                              value={choice.id}
                              checked={checked}
                              onChange={() => {
                                const current = Array.isArray(answer) ? answer : [];
                                setAnswer(
                                  exercise.id,
                                  current.includes(choice.id)
                                    ? current.filter((id) => id !== choice.id)
                                    : [...current, choice.id],
                                );
                              }}
                              className="mt-1 h-4 w-4 shrink-0 accent-sky-600"
                            />
                            <span className="min-w-0">
                              <span className="mr-1.5 font-mono text-[11px] text-[color:var(--muted)]">{choiceLabel(choiceIndex)}.</span>
                              {choice.content}
                            </span>
                          </label>
                        );
                      })}
                    </fieldset>
                  ) : (
                    <fieldset className="mt-4 space-y-2" disabled={isBusy}>
                      <legend className="sr-only">选择一个答案</legend>
                      {exercise.choices.map((choice, choiceIndex) => {
                        const checked = typeof answer === "string" && answer === choice.id;
                        return (
                          <label
                            key={choice.id}
                            className={cn(
                              "flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm leading-6 transition-colors",
                              checked
                                ? "border-sky-300 bg-sky-50 dark:border-sky-700 dark:bg-sky-950/40"
                                : "border-[color:var(--border)] hover:border-sky-300",
                            )}
                          >
                            <input
                              type="radio"
                              name={inputName}
                              value={choice.id}
                              checked={checked}
                              onChange={() => setAnswer(exercise.id, choice.id)}
                              className="mt-1 h-4 w-4 shrink-0 accent-sky-600"
                            />
                            <span className="min-w-0">
                              <span className="mr-1.5 font-mono text-[11px] text-[color:var(--muted)]">{choiceLabel(choiceIndex)}.</span>
                              {choice.content}
                            </span>
                          </label>
                        );
                      })}
                    </fieldset>
                  )
                ) : exercise.type === "TRUE_FALSE" ? (
                  <fieldset className="mt-4 grid gap-2 sm:grid-cols-2" disabled={isBusy}>
                    <legend className="sr-only">选择正确或错误</legend>
                    {[
                      { value: true, label: "正确" },
                      { value: false, label: "错误" },
                    ].map((option) => {
                      const checked = typeof answer === "boolean" && answer === option.value;
                      return (
                        <label
                          key={option.label}
                          className={cn(
                            "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors",
                            checked
                              ? "border-sky-300 bg-sky-50 dark:border-sky-700 dark:bg-sky-950/40"
                              : "border-[color:var(--border)] hover:border-sky-300",
                          )}
                        >
                          <input
                            type="radio"
                            name={inputName}
                            checked={checked}
                            onChange={() => setAnswer(exercise.id, option.value)}
                            className="h-4 w-4 accent-sky-600"
                          />
                          {option.label}
                        </label>
                      );
                    })}
                  </fieldset>
                ) : (
                  <label className="mt-4 block">
                    <span className="text-xs text-[color:var(--muted)]">你的答案</span>
                    <input
                      type="text"
                      value={typeof answer === "string" ? answer : ""}
                      onChange={(event) => setAnswer(exercise.id, event.target.value)}
                      maxLength={500}
                      disabled={isBusy}
                      autoComplete="off"
                      className="admin-input mt-1.5"
                      placeholder="输入答案后提交"
                    />
                  </label>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={isBusy || (exercise.type === "TRUE_FALSE" && typeof answer !== "boolean")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden />
                    {isBusy ? "判题中…" : "提交答案"}
                  </button>
                  {result && "correct" in result ? (
                    <button
                      type="button"
                      onClick={() => setFeedback((current) => ({ ...current, [exercise.id]: undefined }))}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[color:var(--border)] px-3 text-xs text-[color:var(--muted)] hover:border-sky-300 hover:text-sky-700"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      重新作答
                    </button>
                  ) : null}
                </div>

                <div id={`exercise-${exercise.id}-result`} aria-live="polite" className="mt-3">
                  {result && "error" in result ? (
                    <p role="alert" className="rounded-lg border border-rose-300/70 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-200">
                      {result.error}
                    </p>
                  ) : result ? (
                    <div className={cn("rounded-lg border px-3 py-2.5 text-xs", result.correct ? "border-emerald-300/70 bg-emerald-50 text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/30 dark:text-emerald-200" : "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100")}>
                      <p className="flex items-center gap-1.5 font-medium">
                        {result.correct ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <XCircle className="h-4 w-4" aria-hidden />}
                        {result.correct ? "回答正确" : "这次没有答对"}
                      </p>
                      {result.explanationHtml ? (
                        <div className="article-body mt-2 text-xs leading-6" dangerouslySetInnerHTML={{ __html: result.explanationHtml }} />
                      ) : null}
                      <p className="mt-2 text-[10px] text-[color:var(--muted)]">
                        {result.persisted
                          ? result.replayed
                            ? "本次作答此前已保存，服务器返回了同一记录。"
                            : "已保存到个人学习记录。"
                          : result.authenticated
                            ? "本次结果未写入长期记录。"
                            : "匿名作答不保存；登录后可积累错题与首次正确率。"}
                      </p>
                    </div>
                  ) : null}
                </div>
              </form>
            </article>
          );
        })}
      </div>
      <p className="mt-4 text-[10px] leading-5 text-[color:var(--muted)]">
        判题与历史快照均由服务端生成，浏览器只获得本次正确/错误与解析。{authenticated ? "登录用户可查看" : "登录后可查看"}
        {" "}
        <Link href="/learn/me" className="text-sky-700 hover:underline dark:text-sky-300">个人学习中心</Link>
        与
        {" "}
        <Link href="/learn/me/wrong-answers" className="text-sky-700 hover:underline dark:text-sky-300">错题本</Link>。
      </p>
    </section>
  );
}
