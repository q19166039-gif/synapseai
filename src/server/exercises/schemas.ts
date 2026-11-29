import { z } from "zod";

export const EXERCISE_TYPE_VALUES = ["SINGLE_CHOICE", "MULTIPLE_CHOICE", "TRUE_FALSE", "FILL_BLANK"] as const;
export const exerciseTypeSchema = z.enum(EXERCISE_TYPE_VALUES);
export const EXERCISE_STATUS_VALUES = ["DRAFT", "PUBLISHED", "ARCHIVED"] as const;
export const exerciseStatusSchema = z.enum(EXERCISE_STATUS_VALUES);
export const exerciseOperationSchema = z.enum(["publish", "archive", "restore"]);
export const exerciseModeSchema = z.enum(["save", "autosave"]).default("save");
export const moveDirectionSchema = z.enum(["up", "down"]);

const uuid = z.string().uuid("ID 格式不正确");
const MAX_CHOICES = 10;
const MAX_FILL_ANSWERS = 10;

const choiceSchema = z.object({
  id: uuid.optional(),
  // 草稿允许空选项；发布前由服务层校验题干与正确答案完整性。
  content: z.string().trim().max(500, "选项不能超过 500 个字符"),
  isCorrect: z.boolean().default(false),
});

const choicesSchema = z.array(choiceSchema).max(MAX_CHOICES, `最多 ${MAX_CHOICES} 个选项`).default([]);
const fillAnswersSchema = z
  .array(z.string().trim().max(200, "填空答案不能超过 200 个字符"))
  .max(MAX_FILL_ANSWERS, `最多 ${MAX_FILL_ANSWERS} 个可接受答案`)
  .default([]);

const exerciseBaseSchema = z.object({
  type: exerciseTypeSchema,
  prompt: z.string().trim().min(1, "题干不能为空").max(20_000, "题干不能超过 20000 个字符"),
  explanation: z.string().trim().max(20_000, "解析不能超过 20000 个字符").default(""),
  choices: choicesSchema,
  answerBoolean: z.boolean().optional(),
  fillAnswers: fillAnswersSchema,
});

export const exerciseCreateInputSchema = exerciseBaseSchema;

export const exerciseUpdateInputSchema = exerciseBaseSchema.extend({
  id: uuid,
  expectedVersion: z.coerce.number().int().min(1),
  mode: exerciseModeSchema,
});

export const exerciseTransitionInputSchema = z.object({
  id: uuid,
  expectedVersion: z.coerce.number().int().min(1),
  operation: exerciseOperationSchema,
});

export const lessonExerciseInputSchema = z.object({
  courseId: uuid,
  lessonId: uuid,
  exerciseId: uuid,
});

export const lessonExerciseMoveInputSchema = z.object({
  id: uuid,
  direction: moveDirectionSchema,
});

export const lessonExerciseRemoveInputSchema = z.object({
  id: uuid,
});

export const judgeExerciseInputSchema = z.object({
  courseSlug: z.string().trim().min(1).max(160),
  lessonSlug: z.string().trim().min(1).max(160),
  expectedVersion: z.coerce.number().int().min(1).optional(),
  choiceId: z.string().uuid().optional(),
  choiceIds: z.array(z.string().uuid()).max(MAX_CHOICES).optional(),
  boolean: z.boolean().optional(),
  text: z.string().max(500).optional(),
});

export const judgeRequestSchema = z.object({
  exerciseId: uuid,
}).merge(judgeExerciseInputSchema);

const idempotencyKeySchema = z.string().uuid("幂等键格式不正确");
export const authenticatedJudgeRequestSchema = judgeRequestSchema.extend({
  expectedVersion: z.coerce.number().int().min(1),
  idempotencyKey: idempotencyKeySchema,
});

export type ExerciseCreateInput = z.infer<typeof exerciseCreateInputSchema>;
export type ExerciseUpdateInput = z.infer<typeof exerciseUpdateInputSchema>;
export type ExerciseTransitionInput = z.infer<typeof exerciseTransitionInputSchema>;
export type LessonExerciseInput = z.infer<typeof lessonExerciseInputSchema>;
export type LessonExerciseMoveInput = z.infer<typeof lessonExerciseMoveInputSchema>;
export type JudgeExerciseInput = z.infer<typeof judgeExerciseInputSchema>;
