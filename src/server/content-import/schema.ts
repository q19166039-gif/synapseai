import { z } from "zod";
import { MARKDOWN_LIMITS } from "@/lib/markdown";
import { courseDifficultySchema } from "@/server/courses/schemas";
import { exerciseTypeSchema } from "@/server/exercises/schemas";
import { slugSchema } from "@/lib/validation";

const MAX_CHOICES = 10;
const MAX_FILL_ANSWERS = 10;
const contentIdSchema = z
  .string()
  .trim()
  .min(3, "contentId 至少 3 个字符")
  .max(160, "contentId 不能超过 160 个字符")
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9:._/-]*$/, "contentId 只能包含字母、数字和 : . _ / -");

const choiceSchema = z.object({
  content: z.string().trim().min(1, "选项内容不能为空").max(500, "选项不能超过 500 个字符"),
  isCorrect: z.boolean().default(false),
});

const exerciseSchema = z
  .object({
    contentId: contentIdSchema,
    type: exerciseTypeSchema,
    prompt: z.string().trim().min(1, "题干不能为空").max(20_000, "题干不能超过 20000 个字符"),
    explanation: z.string().trim().min(1, "每道题必须提供解析").max(20_000, "解析不能超过 20000 个字符"),
    choices: z.array(choiceSchema).max(MAX_CHOICES, `最多 ${MAX_CHOICES} 个选项`).default([]),
    answerBoolean: z.boolean().optional(),
    fillAnswers: z
      .array(z.string().trim().min(1, "填空答案不能为空").max(200, "填空答案不能超过 200 个字符"))
      .max(MAX_FILL_ANSWERS, `最多 ${MAX_FILL_ANSWERS} 个可接受答案`)
      .default([]),
  })
  .superRefine((value, ctx) => {
    if (value.type === "SINGLE_CHOICE" || value.type === "MULTIPLE_CHOICE") {
      if (value.choices.length < 2) {
        ctx.addIssue({ code: "custom", message: "选择题至少需要两个选项", path: ["choices"] });
      }
      const correct = value.choices.filter((choice) => choice.isCorrect).length;
      if (value.type === "SINGLE_CHOICE" && correct !== 1) {
        ctx.addIssue({ code: "custom", message: "单选题必须恰好有一个正确选项", path: ["choices"] });
      }
      if (value.type === "MULTIPLE_CHOICE" && correct < 2) {
        ctx.addIssue({ code: "custom", message: "多选题至少需要两个正确选项", path: ["choices"] });
      }
      if (value.answerBoolean !== undefined || value.fillAnswers.length > 0) {
        ctx.addIssue({ code: "custom", message: "选择题不能同时携带判断题或填空题答案" });
      }
      return;
    }
    if (value.choices.length > 0) {
      ctx.addIssue({ code: "custom", message: "判断题/填空题不能携带选项", path: ["choices"] });
    }
    if (value.type === "TRUE_FALSE" && typeof value.answerBoolean !== "boolean") {
      ctx.addIssue({ code: "custom", message: "判断题必须提供 answerBoolean", path: ["answerBoolean"] });
    }
    if (value.type === "TRUE_FALSE" && value.fillAnswers.length > 0) {
      ctx.addIssue({ code: "custom", message: "判断题不能携带填空答案", path: ["fillAnswers"] });
    }
    if (value.type === "FILL_BLANK" && value.fillAnswers.length === 0) {
      ctx.addIssue({ code: "custom", message: "填空题至少需要一个可接受答案", path: ["fillAnswers"] });
    }
    if (value.type === "FILL_BLANK" && value.answerBoolean !== undefined) {
      ctx.addIssue({ code: "custom", message: "填空题不能携带判断题答案", path: ["answerBoolean"] });
    }
  });

const lessonSchema = z.object({
  contentId: contentIdSchema,
  slug: slugSchema,
  title: z.string().trim().min(1, "章节标题不能为空").max(200, "章节标题不能超过 200 个字符"),
  summary: z.string().trim().max(500, "章节摘要不能超过 500 个字符").optional().default(""),
  learningObjectives: z.string().trim().min(1, "章节必须提供学习目标").max(10_000, "学习目标不能超过 10000 个字符"),
  estimatedMinutes: z.coerce.number().int().min(1, "预计时长至少 1 分钟").max(600, "预计时长最多 600 分钟"),
  contentFile: z
    .string()
    .trim()
    .min(1, "Markdown 文件路径不能为空")
    .max(400, "Markdown 文件路径过长")
    .refine((value) => !value.startsWith("/") && !value.includes("\\") && !value.split("/").includes(".."), "contentFile 必须是清单目录内的相对路径"),
  exercises: z.array(exerciseSchema).default([]),
});

const sectionSchema = z.object({
  contentId: contentIdSchema,
  title: z.string().trim().min(1, "分组标题不能为空").max(200, "分组标题不能超过 200 个字符"),
  summary: z.string().trim().max(500, "分组摘要不能超过 500 个字符").optional().default(""),
  lessons: z.array(lessonSchema).min(1, "每个分组至少需要一个章节"),
});

const courseSchema = z.object({
  contentId: contentIdSchema,
  slug: slugSchema,
  title: z.string().trim().min(1, "课程标题不能为空").max(200, "课程标题不能超过 200 个字符"),
  summary: z.string().trim().max(500, "课程摘要不能超过 500 个字符").optional().default(""),
  description: z.string().trim().max(20_000, "课程描述不能超过 20000 个字符").optional().default(""),
  difficulty: courseDifficultySchema.default("BEGINNER"),
  sortOrder: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
  sections: z.array(sectionSchema).min(1, "课程至少需要一个分组"),
});

const manifestBase = z.object({
  format: z.literal("synapseai-course/v1"),
  course: courseSchema,
});

export const courseImportManifestSchema = manifestBase.superRefine((value, ctx) => {
  const allIds: string[] = [];
  const lessonSlugs = new Set<string>();
  const addId = (id: string, path: (string | number)[]) => {
    if (allIds.includes(id)) {
      ctx.addIssue({ code: "custom", message: `contentId 重复：${id}`, path });
    }
    allIds.push(id);
  };
  addId(value.course.contentId, ["course", "contentId"]);
  value.course.sections.forEach((section, sectionIndex) => {
    addId(section.contentId, ["course", "sections", sectionIndex, "contentId"]);
    section.lessons.forEach((lesson, lessonIndex) => {
      addId(lesson.contentId, ["course", "sections", sectionIndex, "lessons", lessonIndex, "contentId"]);
      if (lessonSlugs.has(lesson.slug)) {
        ctx.addIssue({ code: "custom", message: `同一课程内章节 slug 重复：${lesson.slug}`, path: ["course", "sections", sectionIndex, "lessons", lessonIndex, "slug"] });
      }
      lessonSlugs.add(lesson.slug);
      lesson.exercises.forEach((exercise, exerciseIndex) => {
        addId(exercise.contentId, ["course", "sections", sectionIndex, "lessons", lessonIndex, "exercises", exerciseIndex, "contentId"]);
      });
    });
  });
});

export type CourseImportManifest = z.infer<typeof courseImportManifestSchema>;
export type ImportExercise = CourseImportManifest["course"]["sections"][number]["lessons"][number]["exercises"][number];

export function validateMarkdownBytes(content: string, label: string): string | null {
  if (Buffer.byteLength(content, "utf8") > MARKDOWN_LIMITS.maxBytes) {
    return `${label} Markdown 超过 ${MARKDOWN_LIMITS.maxBytes} 字节上限`;
  }
  return null;
}
