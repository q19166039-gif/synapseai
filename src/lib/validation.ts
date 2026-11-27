import { z } from "zod";

/**
 * 输入校验（P1-03）
 * 所有外部输入（路由参数、查询串、表单）在服务端统一用这些 schema 校验，
 * 校验失败返回 400/422，绝不把原始输入直接拼进查询。
 */

/** slug：小写、连字符分段，与数据库 CHECK 约束保持一致 */
export const slugSchema = z
  .string()
  .trim()
  .min(1, "slug 不能为空")
  .max(160, "slug 最长 160 字符")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug 只允许小写字母、数字与单连字符分段");

export const uuidSchema = z.uuid("必须是合法的 UUID");

export const postStatusSchema = z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]);

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type PaginationInput = z.infer<typeof paginationSchema>;

export const createPostInputSchema = z.object({
  slug: slugSchema,
  title: z.string().trim().min(1, "标题不能为空").max(200),
  summary: z.string().trim().max(500).optional(),
  content: z.string().min(1, "正文不能为空").max(200_000),
  status: postStatusSchema.default("DRAFT"),
  categoryId: uuidSchema.optional(),
  tagIds: z.array(uuidSchema).max(20).default([]),
  coverImage: z.url("封面必须是合法 URL").max(500).optional(),
  isPinned: z.boolean().default(false),
});

export type CreatePostInput = z.infer<typeof createPostInputSchema>;

export const updatePostInputSchema = createPostInputSchema
  .partial()
  .extend({
    id: uuidSchema,
    // slug 发布后保持稳定：默认禁止修改，需显式允许才可更新（由调用方策略决定）
    allowSlugChange: z.boolean().default(false),
  });

export type UpdatePostInput = z.infer<typeof updatePostInputSchema>;

export const listPostsQuerySchema = paginationSchema.extend({
  categorySlug: slugSchema.optional(),
  tagSlug: slugSchema.optional(),
});

export type ListPostsQuery = z.infer<typeof listPostsQuerySchema>;

/** 统一格式化为可返回给调用方的字段级错误（不含 SQL / 内部细节） */
export function formatIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; issues: Array<{ path: string; message: string }> };

export function validate<T>(schema: z.ZodType<T>, input: unknown): ValidationResult<T> {
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, data: result.data };
  return { ok: false, issues: formatIssues(result.error) };
}


/** 公开搜索：关键词是普通文本，不解释为 SQL / HTML；长度上限防止超长扫描。 */
export const publicSearchQuerySchema = z.object({
  q: z.string().trim().max(80, "搜索关键词最长 80 字符").default(""),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(20).default(10),
});

export type PublicSearchQuery = z.infer<typeof publicSearchQuerySchema>;

/** 公开分类/标签列表分页：只接受 page/pageSize，不接受任意筛选字段。 */
export const publicListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(20).default(10),
});
