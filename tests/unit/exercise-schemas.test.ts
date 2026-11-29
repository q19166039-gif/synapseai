import { describe, expect, it } from "vitest";
import {
  exerciseCreateInputSchema,
  exerciseUpdateInputSchema,
  judgeRequestSchema,
  lessonExerciseInputSchema,
} from "@/server/exercises/schemas";

describe("习题输入 schema", () => {
  it("草稿允许暂不完整的选项与填空答案", () => {
    const parsed = exerciseCreateInputSchema.safeParse({
      type: "SINGLE_CHOICE",
      prompt: "题干",
      explanation: "",
      choices: [
        { content: "", isCorrect: false },
        { content: "", isCorrect: false },
      ],
      fillAnswers: [],
    });
    expect(parsed.success).toBe(true);
  });

  it("拒绝未知题型与空题干", () => {
    expect(exerciseCreateInputSchema.safeParse({ type: "ESSAY", prompt: "题干", explanation: "", choices: [], fillAnswers: [] }).success).toBe(false);
    expect(exerciseCreateInputSchema.safeParse({ type: "SINGLE_CHOICE", prompt: "  ", explanation: "", choices: [], fillAnswers: [] }).success).toBe(false);
  });

  it("编辑要求版本号且默认 save 模式", () => {
    const parsed = exerciseUpdateInputSchema.parse({
      id: "00000000-0000-4000-8000-000000000001",
      type: "TRUE_FALSE",
      prompt: "题干",
      explanation: "",
      choices: [],
      answerBoolean: true,
      fillAnswers: [],
      expectedVersion: "2",
    });
    expect(parsed.expectedVersion).toBe(2);
    expect(parsed.mode).toBe("save");
  });

  it("判题请求与章节关联只接受合法 UUID", () => {
    expect(
      judgeRequestSchema.safeParse({
        exerciseId: "00000000-0000-4000-8000-000000000001",
        courseSlug: "course",
        lessonSlug: "lesson",
        choiceId: "00000000-0000-4000-8000-000000000002",
      }).success,
    ).toBe(true);
    expect(
      lessonExerciseInputSchema.safeParse({
        courseId: "bad",
        lessonId: "00000000-0000-4000-8000-000000000001",
        exerciseId: "00000000-0000-4000-8000-000000000002",
      }).success,
    ).toBe(false);
  });
});
