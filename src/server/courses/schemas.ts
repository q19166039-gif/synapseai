import { z } from "zod";
import { MARKDOWN_LIMITS } from "@/lib/markdown";
import { slugSchema } from "@/lib/validation";

export const COURSE_STATUS_VALUES = ["DRAFT", "PUBLISHED", "ARCHIVED"] as const;
export const courseStatusSchema = z.enum(COURSE_STATUS_VALUES);

export const COURSE_DIFFICULTY_VALUES = ["BEGINNER", "INTERMEDIATE", "ADVANCED"] as const;
export const courseDifficultySchema = z.enum(COURSE_DIFFICULTY_VALUES);

export const courseOperationSchema = z.enum(["publish", "archive", "restore"]);
export const lessonOperationSchema = z.enum(["save", "autosave", "publish", "archive", "restore"]);
export const moveDirectionSchema = z.enum(["up", "down"]);

const CSRF_TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const shortText = (max: number, label: string) => z.string().trim().max(max, `${label}不能超过 ${max} 个字符`);
const sortOrderSchema = z.coerce.number().int("排序必须是整数").min(0).max(2_147_483_647);

export const courseCreateInputSchema = z.object({
  title: z.string().trim().min(1, "课程标题不能为空").max(200, "课程标题不能超过 200 个字符"),
  slug: slugSchema,
  summary: shortText(500, "课程摘要").optional().default(""),
  description: z.string().trim().max(20_000, "课程描述不能超过 20000 个字符").optional().default(""),
  difficulty: courseDifficultySchema.default("BEGINNER"),
  sortOrder: sortOrderSchema.default(0),
});

export const courseUpdateInputSchema = z.object({
  id: z.string().uuid("课程 ID 格式不正确"),
  expectedVersion: z.coerce.number().int().min(1),
  title: z.string().trim().min(1, "课程标题不能为空").max(200, "课程标题不能超过 200 个字符"),
  slug: slugSchema,
  summary: shortText(500, "课程摘要").optional().default(""),
  description: z.string().trim().max(20_000, "课程描述不能超过 20000 个字符").optional().default(""),
  difficulty: courseDifficultySchema,
  sortOrder: sortOrderSchema,
});

export const courseTransitionInputSchema = z.object({
  id: z.string().uuid("课程 ID 格式不正确"),
  expectedVersion: z.coerce.number().int().min(1),
  operation: courseOperationSchema,
});

export const sectionInputSchema = z.object({
  id: z.string().uuid("分组 ID 格式不正确").optional(),
  courseId: z.string().uuid("课程 ID 格式不正确"),
  expectedVersion: z.coerce.number().int().min(1).optional(),
  title: z.string().trim().min(1, "分组标题不能为空").max(200, "分组标题不能超过 200 个字符"),
  summary: shortText(500, "分组摘要").optional().default(""),
});

export const sectionMoveInputSchema = z.object({
  courseId: z.string().uuid("课程 ID 格式不正确"),
  id: z.string().uuid("分组 ID 格式不正确"),
  direction: moveDirectionSchema,
});

export const lessonCreateInputSchema = z.object({
  courseId: z.string().uuid("课程 ID 格式不正确"),
  sectionId: z.string().uuid("分组 ID 格式不正确"),
  title: z.string().trim().min(1, "章节标题不能为空").max(200, "章节标题不能超过 200 个字符"),
  slug: slugSchema,
  summary: shortText(500, "章节摘要").optional().default(""),
  estimatedMinutes: z.coerce.number().int().min(1).max(600).default(15),
});

export const lessonSaveInputSchema = z.object({
  id: z.string().uuid("章节 ID 格式不正确").optional(),
  courseId: z.string().uuid("课程 ID 格式不正确"),
  sectionId: z.string().uuid("分组 ID 格式不正确"),
  expectedVersion: z.coerce.number().int().min(1).optional(),
  title: z.string().trim().min(1, "章节标题不能为空").max(200, "章节标题不能超过 200 个字符"),
  slug: slugSchema,
  summary: shortText(500, "章节摘要").optional().default(""),
  content: z
    .string()
    .max(MARKDOWN_LIMITS.maxBytes, "Markdown 内容超过大小上限")
    .refine((value) => Buffer.byteLength(value, "utf8") <= MARKDOWN_LIMITS.maxBytes, "Markdown 内容超过 200000 字节上限")
    .optional()
    .default(""),
  learningObjectives: z.string().trim().max(10_000, "学习目标不能超过 10000 个字符").optional().default(""),
  estimatedMinutes: z.coerce.number().int().min(1).max(600).default(15),
  operation: lessonOperationSchema,
  csrfToken: z.string().regex(CSRF_TOKEN_PATTERN, "请求校验失败"),
});

export const lessonMoveInputSchema = z.object({
  courseId: z.string().uuid("课程 ID 格式不正确"),
  sectionId: z.string().uuid("分组 ID 格式不正确"),
  id: z.string().uuid("章节 ID 格式不正确"),
  direction: moveDirectionSchema,
});

export type CourseCreateInput = z.infer<typeof courseCreateInputSchema>;
export type CourseUpdateInput = z.infer<typeof courseUpdateInputSchema>;
export type CourseTransitionInput = z.infer<typeof courseTransitionInputSchema>;
export type SectionInput = z.infer<typeof sectionInputSchema>;
export type SectionMoveInput = z.infer<typeof sectionMoveInputSchema>;
export type LessonCreateInput = z.infer<typeof lessonCreateInputSchema>;
export type LessonSaveInput = z.infer<typeof lessonSaveInputSchema>;
export type LessonMoveInput = z.infer<typeof lessonMoveInputSchema>;
