import { z } from "zod";
import { MARKDOWN_LIMITS } from "@/lib/markdown";

export const POST_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const CSRF_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export const postOperationSchema = z.enum(["save", "autosave", "publish", "archive", "restore"]);

const slugSchema = z
  .string()
  .trim()
  .min(1, "slug 不能为空")
  .max(160, "slug 不能超过 160 个字符")
  .regex(POST_SLUG_PATTERN, "slug 只能包含小写字母、数字和单个连字符");

const optionalUuid = z
  .string()
  .uuid("ID 格式不正确")
  .nullable()
  .optional();

export const postSaveInputSchema = z.object({
  id: z.string().uuid("文章 ID 格式不正确").optional(),
  title: z.string().trim().min(1, "标题不能为空").max(200, "标题不能超过 200 个字符"),
  slug: slugSchema,
  summary: z.string().trim().max(500, "摘要不能超过 500 个字符").optional().default(""),
  content: z
    .string()
    .max(MARKDOWN_LIMITS.maxBytes, "Markdown 内容超过大小上限")
    .refine((value) => Buffer.byteLength(value, "utf8") <= MARKDOWN_LIMITS.maxBytes, "Markdown 内容超过 200000 字节上限")
    .optional()
    .default(""),
  categoryId: optionalUuid,
  tagIds: z.array(z.string().uuid("标签 ID 格式不正确")).max(12, "最多选择 12 个标签").optional().default([]),
  isPinned: z.boolean().optional().default(false),
  operation: postOperationSchema,
  expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
  csrfToken: z.string().regex(CSRF_TOKEN_PATTERN, "请求校验失败"),
});

export type PostSaveInput = z.infer<typeof postSaveInputSchema>;

const taxonomySlugSchema = z
  .string()
  .trim()
  .min(1, "slug 不能为空")
  .max(160, "slug 不能超过 160 个字符")
  .regex(POST_SLUG_PATTERN, "slug 只能包含小写字母、数字和单个连字符");

export const categoryInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, "名称不能为空").max(120, "名称不能超过 120 个字符"),
  slug: taxonomySlugSchema,
  description: z.string().trim().max(500, "描述不能超过 500 个字符").optional().default(""),
  sortOrder: z.coerce.number().int("排序必须是整数").min(-2147483648).max(2147483647).optional().default(0),
});

export const tagInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, "名称不能为空").max(120, "名称不能超过 120 个字符"),
  slug: taxonomySlugSchema,
});

export const previewInputSchema = z.object({
  content: z
    .string()
    .max(MARKDOWN_LIMITS.maxBytes, "Markdown 内容超过大小上限")
    .refine((value) => Buffer.byteLength(value, "utf8") <= MARKDOWN_LIMITS.maxBytes, "Markdown 内容超过 200000 字节上限"),
});
