"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowDown, ArrowUp, Eye, Plus, Save, Trash2 } from "lucide-react";
import { useFormStatus } from "react-dom";
import { EXERCISE_STATUS_LABELS, EXERCISE_TYPE_LABELS } from "@/lib/exercise-labels";
import { createExerciseAction, updateExerciseAction } from "@/server/exercises/actions";
import type { AdminExerciseDetail } from "@/server/exercises/service";
import type { ExerciseType } from "@/generated/prisma/enums";
import { cn } from "@/lib/utils";

type ChoiceDraft = { key: string; id?: string; content: string; isCorrect: boolean };

function readBooleanAnswer(answerData: unknown): boolean {
  if (!answerData || typeof answerData !== "object" || Array.isArray(answerData)) return true;
  const data = answerData as Record<string, unknown>;
  return data.kind === "boolean" && typeof data.value === "boolean" ? data.value : true;
}

function readFillAnswers(answerData: unknown): string[] {
  if (!answerData || typeof answerData !== "object" || Array.isArray(answerData)) return [""];
  const data = answerData as Record<string, unknown>;
  return data.kind === "fill" && Array.isArray(data.answers) && data.answers.length
    ? data.answers.filter((item): item is string => typeof item === "string")
    : [""];
}

function initialChoices(exercise?: AdminExerciseDetail): ChoiceDraft[] {
  if (exercise?.choices.length) {
    return exercise.choices.map((choice) => ({ key: choice.id, id: choice.id, content: choice.content, isCorrect: choice.isCorrect }));
  }
  return [
    { key: "choice-new-1", content: "", isCorrect: false },
    { key: "choice-new-2", content: "", isCorrect: false },
  ];
}

function SubmitButton({ disabled, label }: { disabled?: boolean; label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={disabled || pending}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-600 px-4 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Save className="h-3.5 w-3.5" aria-hidden />
      {pending ? "保存中…" : label}
    </button>
  );
}

export function ExerciseEditor({
  exercise,
  csrfToken,
}: {
  exercise?: AdminExerciseDetail;
  csrfToken: string;
}) {
  const [type, setType] = useState<ExerciseType>(exercise?.type ?? "SINGLE_CHOICE");
  const [choices, setChoices] = useState<ChoiceDraft[]>(initialChoices(exercise));
  const [answerBoolean, setAnswerBoolean] = useState(readBooleanAnswer(exercise?.answerData));
  const [fillAnswers, setFillAnswers] = useState<string[]>(readFillAnswers(exercise?.answerData));
  const readOnly = exercise?.status === "ARCHIVED";
  const published = exercise?.status === "PUBLISHED";

  const choiceType = type === "SINGLE_CHOICE" || type === "MULTIPLE_CHOICE";

  const changeType = (nextType: ExerciseType) => {
    setType(nextType);
    if ((nextType === "SINGLE_CHOICE" || nextType === "MULTIPLE_CHOICE") && choices.length < 2) {
      setChoices([
        { key: `choice-${Date.now()}-1`, content: "", isCorrect: false },
        { key: `choice-${Date.now()}-2`, content: "", isCorrect: false },
      ]);
    }
  };

  const toggleCorrect = (index: number) => {
    setChoices((current) =>
      current.map((choice, choiceIndex) => {
        if (type === "SINGLE_CHOICE") return { ...choice, isCorrect: choiceIndex === index };
        return choiceIndex === index ? { ...choice, isCorrect: !choice.isCorrect } : choice;
      }),
    );
  };

  const addChoice = () => {
    if (choices.length >= 10) return;
    setChoices((current) => [...current, { key: `choice-${Date.now()}`, content: "", isCorrect: false }]);
  };

  const removeChoice = (index: number) => {
    if (choices.length <= 2) return;
    setChoices((current) => current.filter((_, choiceIndex) => choiceIndex !== index));
  };

  const moveChoice = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= choices.length) return;
    setChoices((current) => {
      const next = [...current];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
  };

  const formAction = exercise ? updateExerciseAction : createExerciseAction;

  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name="csrfToken" value={csrfToken} />
      {exercise ? <input type="hidden" name="id" value={exercise.id} /> : null}
      {exercise ? <input type="hidden" name="expectedVersion" value={exercise.version} /> : null}
      <input type="hidden" name="mode" value="save" />
      {published ? <input type="hidden" name="type" value={type} /> : null}
      <input type="hidden" name="choicesJson" value={JSON.stringify(choices.map(({ id, content, isCorrect }) => (id ? { id, content, isCorrect } : { content, isCorrect })))} />
      {type === "TRUE_FALSE" ? <input type="hidden" name="answerBoolean" value={String(answerBoolean)} /> : null}
      {type === "FILL_BLANK" ? <input type="hidden" name="fillAnswersJson" value={JSON.stringify(fillAnswers)} /> : null}

      <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
        <label className="block">
          <span className="admin-label">题型</span>
          <select
            name="type"
            value={type}
            onChange={(event) => changeType(event.target.value as ExerciseType)}
            disabled={readOnly || published}
            className="admin-input mt-1.5"
          >
            {Object.entries(EXERCISE_TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          {published ? <span className="mt-1 block text-[10px] text-[color:var(--muted)]">已发布题目不允许改变题型。</span> : null}
        </label>
        <div className="rounded-lg border border-[color:var(--border)] bg-[color:var(--surface-subtle)] px-3 py-2 text-[11px] leading-5 text-[color:var(--muted)]">
          {exercise ? (
            <span>
              当前状态：{EXERCISE_STATUS_LABELS[exercise.status]} · v{exercise.version}
              {published ? " · 已发布题目必须点击“显式保存”才会更新公开内容" : " · 草稿保存不会公开"}
            </span>
          ) : (
            <span>保存后创建草稿，不会出现在公开学习中心或公开题目接口。</span>
          )}
        </div>
      </div>

      <label className="block">
        <span className="admin-label">题干（Markdown）</span>
        <textarea
          name="prompt"
          defaultValue={exercise?.prompt ?? ""}
          required
          maxLength={20_000}
          rows={7}
          disabled={readOnly}
          className="admin-textarea mt-1.5 font-mono text-xs leading-5"
          placeholder="输入题目；支持 Markdown、KaTeX 与 Mermaid。"
        />
      </label>

      <label className="block">
        <span className="admin-label">解析（可选，Markdown）</span>
        <textarea
          name="explanation"
          defaultValue={exercise?.explanation ?? ""}
          maxLength={20_000}
          rows={5}
          disabled={readOnly}
          className="admin-textarea mt-1.5 font-mono text-xs leading-5"
          placeholder="提交后显示本次正确/错误与解析；不要在解析中写仅后台可见的秘密字段。"
        />
      </label>

      {choiceType ? (
        <fieldset disabled={readOnly} className="rounded-xl border border-[color:var(--border)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <legend className="text-xs font-semibold">选项与正确答案</legend>
              <p className="mt-0.5 text-[10px] text-[color:var(--muted)]">
                {type === "SINGLE_CHOICE" ? "恰好勾选一个正确选项。" : "至少勾选两个正确选项；提交时全部选对才得分。"}
              </p>
            </div>
            <button type="button" onClick={addChoice} disabled={choices.length >= 10} className="inline-flex h-8 items-center gap-1 rounded-lg border border-[color:var(--border)] px-2.5 text-[11px] hover:border-sky-300 disabled:opacity-50">
              <Plus className="h-3.5 w-3.5" aria-hidden /> 添加选项
            </button>
          </div>
          <div className="mt-3 space-y-2">
            {choices.map((choice, index) => (
              <div key={choice.key} className="flex items-start gap-2 rounded-lg border border-[color:var(--border)] p-2">
                <span className="mt-1.5 w-4 shrink-0 font-mono text-[10px] text-[color:var(--muted)]">{String.fromCharCode(65 + index)}</span>
                <textarea
                  value={choice.content}
                  onChange={(event) => setChoices((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, content: event.target.value } : item)))}
                  rows={2}
                  maxLength={500}
                  className="admin-textarea min-w-0 flex-1 text-xs"
                  placeholder="选项内容"
                  aria-label={`选项 ${String.fromCharCode(65 + index)}`}
                />
                <label className="mt-2 flex shrink-0 items-center gap-1 text-[10px] text-[color:var(--muted)]">
                  <input
                    type={type === "SINGLE_CHOICE" ? "radio" : "checkbox"}
                    name={`correct-${choice.key}`}
                    checked={choice.isCorrect}
                    onChange={() => toggleCorrect(index)}
                    className="h-3.5 w-3.5 accent-sky-600"
                  />
                  正确
                </label>
                <div className="mt-1 flex shrink-0 flex-col gap-0.5">
                  <button type="button" onClick={() => moveChoice(index, -1)} disabled={index === 0} className="rounded p-0.5 text-[color:var(--muted)] hover:text-sky-700 disabled:opacity-30" aria-label="上移选项"><ArrowUp className="h-3.5 w-3.5" /></button>
                  <button type="button" onClick={() => moveChoice(index, 1)} disabled={index === choices.length - 1} className="rounded p-0.5 text-[color:var(--muted)] hover:text-sky-700 disabled:opacity-30" aria-label="下移选项"><ArrowDown className="h-3.5 w-3.5" /></button>
                </div>
                <button type="button" onClick={() => removeChoice(index)} disabled={choices.length <= 2} className="mt-1 rounded p-0.5 text-[color:var(--muted)] hover:text-rose-600 disabled:opacity-30" aria-label="删除选项"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            ))}
          </div>
        </fieldset>
      ) : type === "TRUE_FALSE" ? (
        <fieldset disabled={readOnly} className="rounded-xl border border-[color:var(--border)] p-3">
          <legend className="text-xs font-semibold">判断题标准答案</legend>
          <div className="mt-2 flex gap-4 text-xs">
            <label className="inline-flex items-center gap-1.5"><input type="radio" checked={answerBoolean} onChange={() => setAnswerBoolean(true)} className="accent-sky-600" />正确</label>
            <label className="inline-flex items-center gap-1.5"><input type="radio" checked={!answerBoolean} onChange={() => setAnswerBoolean(false)} className="accent-sky-600" />错误</label>
          </div>
        </fieldset>
      ) : (
        <fieldset disabled={readOnly} className="rounded-xl border border-[color:var(--border)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <legend className="text-xs font-semibold">填空题可接受答案</legend>
              <p className="mt-0.5 text-[10px] text-[color:var(--muted)]">至少填写一个；判题时规范化大小写、全半角与连续空格。</p>
            </div>
            <button type="button" onClick={() => setFillAnswers((current) => (current.length >= 10 ? current : [...current, ""]))} disabled={fillAnswers.length >= 10} className="inline-flex h-8 items-center gap-1 rounded-lg border border-[color:var(--border)] px-2.5 text-[11px] hover:border-sky-300 disabled:opacity-50">
              <Plus className="h-3.5 w-3.5" aria-hidden /> 添加答案
            </button>
          </div>
          <div className="mt-3 space-y-2">
            {fillAnswers.map((answer, index) => (
              <div key={index} className="flex items-center gap-2">
                <input
                  value={answer}
                  onChange={(event) => setFillAnswers((current) => current.map((item, itemIndex) => (itemIndex === index ? event.target.value : item)))}
                  maxLength={200}
                  className="admin-input"
                  placeholder={`可接受答案 ${index + 1}`}
                  aria-label={`可接受答案 ${index + 1}`}
                />
                <button type="button" onClick={() => setFillAnswers((current) => (current.length <= 1 ? current : current.filter((_, itemIndex) => itemIndex !== index)))} disabled={fillAnswers.length <= 1} className="rounded p-1 text-[color:var(--muted)] hover:text-rose-600 disabled:opacity-30" aria-label="删除答案"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            ))}
          </div>
        </fieldset>
      )}

      <div className={cn("flex flex-wrap items-center gap-2 border-t border-[color:var(--border)] pt-4", readOnly && "opacity-60")}>
        <SubmitButton disabled={readOnly} label={exercise ? "显式保存" : "创建草稿"} />
        {exercise ? (
          <Link href={`/admin/exercises/${exercise.id}/preview`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[color:var(--border)] px-3 text-xs text-[color:var(--muted)] hover:border-sky-300 hover:text-sky-700">
            <Eye className="h-3.5 w-3.5" aria-hidden /> 预览
          </Link>
        ) : null}
        <Link href="/admin/exercises" className="text-xs text-[color:var(--muted)] hover:text-sky-700">返回列表</Link>
      </div>
    </form>
  );
}
