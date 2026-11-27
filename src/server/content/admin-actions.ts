"use server";

import { Prisma } from "@/generated/prisma/client";
import { PostStatus } from "@/generated/prisma/enums";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertCsrf, CSRF_FIELD } from "@/server/auth/csrf";
import { AuthError } from "@/server/auth/errors";
import { requireAdminAction } from "@/server/auth/guard";
import { getPrisma } from "@/server/db/client";
import {
  categoryInputSchema,
  postSaveInputSchema,
  tagInputSchema,
  type PostSaveInput,
} from "./admin-schemas";

export interface PostActionResult {
  ok: boolean;
  code?: "VALIDATION" | "AUTH" | "CSRF" | "NOT_FOUND" | "CONFLICT" | "SLUG_CONFLICT" | "TAXONOMY" | "DB";
  message?: string;
  field?: string;
  id?: string;
  status?: PostStatus;
  slug?: string;
  updatedAt?: string;
}

class ContentActionError extends Error {
  readonly code: PostActionResult["code"];
  readonly field?: string;
  constructor(code: NonNullable<PostActionResult["code"]>, message: string, field?: string) {
    super(message);
    this.name = "ContentActionError";
    this.code = code;
    this.field = field;
  }
}

class TaxonomyInUseError extends Error {
  constructor() {
    super("taxonomy in use");
    this.name = "TaxonomyInUseError";
  }
}

function failure(error: unknown): PostActionResult {
  if (error instanceof ContentActionError) {
    return { ok: false, code: error.code, message: error.message, field: error.field };
  }
  if (error instanceof AuthError) {
    return {
      ok: false,
      code: error.code === "CSRF_FAILED" || error.code === "BAD_ORIGIN" ? "CSRF" : "AUTH",
      message: error.code === "UNAUTHENTICATED" ? "登录已失效，请重新登录" : "无权执行该操作",
    };
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      return { ok: false, code: "SLUG_CONFLICT", message: "slug 已被占用，请换一个", field: "slug" };
    }
    if (error.code === "P2025") {
      return { ok: false, code: "NOT_FOUND", message: "目标内容不存在或已被删除" };
    }
    if (error.code === "P2003") {
      return { ok: false, code: "TAXONOMY", message: "分类或标签不存在，请刷新后重试" };
    }
    if (error.code === "P2034") {
      return { ok: false, code: "CONFLICT", message: "文章已被其他操作更新，请刷新后重试" };
    }
  }
  console.error("[admin-content] action_failed");
  return { ok: false, code: "DB", message: "保存失败，请稍后重试" };
}

async function assertActionCsrf(token: string): Promise<void> {
  const data = new FormData();
  data.set(CSRF_FIELD, token);
  await assertCsrf(data);
}

function validationFailure(error: { issues: Array<{ message: string; path: PropertyKey[] }> }): PostActionResult {
  const first = error.issues[0];
  return {
    ok: false,
    code: "VALIDATION",
    message: first?.message ?? "输入格式不正确",
    field: first?.path[0] === undefined ? undefined : String(first.path[0]),
  };
}

async function validateTaxonomy(tx: Prisma.TransactionClient, categoryId: string | null | undefined, tagIds: string[]) {
  if (categoryId) {
    const category = await tx.category.findUnique({ where: { id: categoryId }, select: { id: true } });
    if (!category) throw new ContentActionError("TAXONOMY", "所选分类不存在，请刷新后重试", "categoryId");
  }
  if (tagIds.length > 0) {
    const count = await tx.tag.count({ where: { id: { in: tagIds } } });
    if (count !== tagIds.length) throw new ContentActionError("TAXONOMY", "部分标签不存在，请刷新后重试", "tagIds");
  }
}

async function audit(
  tx: Prisma.TransactionClient,
  action: string,
  resourceType: string,
  resourceId: string,
  actor: { id: string; email: string },
  metadata: Prisma.InputJsonValue,
) {
  await tx.auditLog.create({
    data: {
      action,
      actorId: actor.id,
      actorEmail: actor.email,
      resourceType,
      resourceId,
      metadata,
    },
  });
}

function postRevalidate(slug: string, oldSlug?: string) {
  revalidatePath("/admin");
  revalidatePath("/admin/posts");
  revalidatePath(`/posts/${slug}`);
  if (oldSlug && oldSlug !== slug) revalidatePath(`/posts/${oldSlug}`);
}

export async function savePostAction(input: PostSaveInput): Promise<PostActionResult> {
  const parsed = postSaveInputSchema.safeParse(input);
  if (!parsed.success) return validationFailure(parsed.error);

  let session;
  try {
    session = await requireAdminAction();
    await assertActionCsrf(parsed.data.csrfToken);
  } catch (error) {
    return failure(error);
  }

  const data = parsed.data;
  const tagIds = [...new Set(data.tagIds)];

  try {
    if (!data.id) {
      if (data.operation === "archive" || data.operation === "restore") {
        throw new ContentActionError("VALIDATION", "新文章不能执行归档或恢复", "operation");
      }
      if (data.operation === "publish" && data.content.trim().length === 0) {
        throw new ContentActionError("VALIDATION", "发布前需要填写正文", "content");
      }
      const status = data.operation === "publish" ? PostStatus.PUBLISHED : PostStatus.DRAFT;
      const now = new Date();

      const created = await getPrisma().$transaction(async (tx) => {
        await validateTaxonomy(tx, data.categoryId, tagIds);
        const post = await tx.post.create({
          data: {
            slug: data.slug,
            title: data.title,
            summary: data.summary || null,
            content: data.content,
            status,
            categoryId: data.categoryId ?? null,
            authorId: session.user.id,
            isPinned: data.isPinned,
            publishedAt: status === PostStatus.PUBLISHED ? now : null,
          },
          select: { id: true, slug: true, status: true, updatedAt: true },
        });
        if (tagIds.length > 0) {
          await tx.postTag.createMany({ data: tagIds.map((tagId) => ({ postId: post.id, tagId })) });
        }
        await audit(
          tx,
          status === PostStatus.PUBLISHED ? "content.post.publish" : "content.post.create_draft",
          "post",
          post.id,
          session.user,
          { slug: post.slug, status },
        );
        return post;
      });

      postRevalidate(created.slug);
      return {
        ok: true,
        id: created.id,
        status: created.status,
        slug: created.slug,
        updatedAt: created.updatedAt.toISOString(),
      };
    }

    if (!data.expectedUpdatedAt) {
      throw new ContentActionError("CONFLICT", "缺少文章版本信息，请刷新页面后重试", "expectedUpdatedAt");
    }
    const expectedUpdatedAt = new Date(data.expectedUpdatedAt);
    if (Number.isNaN(expectedUpdatedAt.getTime())) {
      throw new ContentActionError("CONFLICT", "文章版本信息无效，请刷新页面后重试", "expectedUpdatedAt");
    }

    const result = await getPrisma().$transaction(async (tx) => {
      const current = await tx.post.findUnique({
        where: { id: data.id },
        select: {
          id: true,
          slug: true,
          status: true,
          updatedAt: true,
          publishedAt: true,
        },
      });
      if (!current) throw new ContentActionError("NOT_FOUND", "文章不存在或已被删除");
      if (current.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
        throw new ContentActionError("CONFLICT", "文章已在其他窗口更新，请刷新后重试", "expectedUpdatedAt");
      }
      if (current.status !== PostStatus.DRAFT && data.slug !== current.slug) {
        throw new ContentActionError("VALIDATION", "文章发布后 slug 不可修改", "slug");
      }
      if (data.operation === "autosave" && current.status !== PostStatus.DRAFT) {
        throw new ContentActionError(
          "VALIDATION",
          "已发布文章不支持自动保存，请使用“更新发布”",
          "operation",
        );
      }
      if (data.operation === "publish" && current.status === PostStatus.ARCHIVED) {
        throw new ContentActionError("VALIDATION", "已归档文章请先恢复发布", "operation");
      }

      let nextStatus = current.status;
      let nextPublishedAt = current.publishedAt;
      if (data.operation === "publish") {
        nextStatus = PostStatus.PUBLISHED;
        nextPublishedAt = current.publishedAt ?? new Date();
      } else if (data.operation === "archive") {
        if (current.status !== PostStatus.PUBLISHED) {
          throw new ContentActionError("VALIDATION", "只有已发布文章可以归档", "operation");
        }
        nextStatus = PostStatus.ARCHIVED;
      } else if (data.operation === "restore") {
        if (current.status !== PostStatus.ARCHIVED) {
          throw new ContentActionError("VALIDATION", "只有已归档文章可以恢复", "operation");
        }
        nextStatus = PostStatus.PUBLISHED;
        nextPublishedAt = current.publishedAt ?? new Date();
      }

      if (nextStatus === PostStatus.PUBLISHED && data.content.trim().length === 0) {
        throw new ContentActionError("VALIDATION", "发布前需要填写正文", "content");
      }

      await validateTaxonomy(tx, data.categoryId, tagIds);
      const now = new Date();
      const updated = await tx.post.updateMany({
        where: { id: current.id, updatedAt: current.updatedAt },
        data: {
          title: data.title,
          slug: data.slug,
          summary: data.summary || null,
          content: data.content,
          categoryId: data.categoryId ?? null,
          isPinned: data.isPinned,
          status: nextStatus,
          publishedAt: nextPublishedAt,
          updatedAt: now,
        },
      });
      if (updated.count !== 1) {
        throw new ContentActionError("CONFLICT", "文章已在其他窗口更新，请刷新后重试", "expectedUpdatedAt");
      }

      await tx.postTag.deleteMany({ where: { postId: current.id } });
      if (tagIds.length > 0) {
        await tx.postTag.createMany({ data: tagIds.map((tagId) => ({ postId: current.id, tagId })) });
      }

      if (data.operation !== "autosave") {
        const action =
          data.operation === "publish"
            ? "content.post.publish"
            : data.operation === "archive"
              ? "content.post.archive"
              : data.operation === "restore"
                ? "content.post.restore"
                : "content.post.update";
        await audit(tx, action, "post", current.id, session.user, {
          slug: data.slug,
          previousStatus: current.status,
          status: nextStatus,
        });
      }

      return { id: current.id, status: nextStatus, slug: data.slug, updatedAt: now, oldSlug: current.slug };
    });

    postRevalidate(result.slug, result.oldSlug);
    return {
      ok: true,
      id: result.id,
      status: result.status,
      slug: result.slug,
      updatedAt: result.updatedAt.toISOString(),
    };
  } catch (error) {
    return failure(error);
  }
}

function taxonomyRedirect(path: string, outcome: string): never {
  redirect(`${path}?result=${outcome}`);
}

function taxonomyFailureCode(error: unknown): string {
  if (error instanceof AuthError) return "csrf";
  if (error instanceof TaxonomyInUseError) return "in-use";
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return "duplicate";
    if (error.code === "P2003") return "in-use";
    if (error.code === "P2025") return "not-found";
  }
  return "failed";
}

export async function saveCategoryAction(formData: FormData): Promise<void> {
  const idValue = String(formData.get("id") ?? "").trim();
  const input = categoryInputSchema.safeParse({
    id: idValue || undefined,
    name: String(formData.get("name") ?? ""),
    slug: String(formData.get("slug") ?? ""),
    description: String(formData.get("description") ?? ""),
    sortOrder: String(formData.get("sortOrder") ?? "0") || "0",
  });
  if (!input.success) taxonomyRedirect("/admin/categories", "invalid");

  let session;
  try {
    session = await requireAdminAction();
    await assertCsrf(formData);
  } catch (error) {
    taxonomyRedirect(`/admin/categories`, taxonomyFailureCode(error));
  }

  try {
    await getPrisma().$transaction(async (tx) => {
      const data = {
        name: input.data.name,
        slug: input.data.slug,
        description: input.data.description || null,
        sortOrder: input.data.sortOrder,
      };
      const category = input.data.id
        ? await tx.category.update({ where: { id: input.data.id }, data, select: { id: true, slug: true } })
        : await tx.category.create({ data, select: { id: true, slug: true } });
      await audit(tx, input.data.id ? "content.category.update" : "content.category.create", "category", category.id, session.user, {
        slug: category.slug,
      });
    });
  } catch (error) {
    taxonomyRedirect("/admin/categories", taxonomyFailureCode(error));
  }
  revalidatePath("/admin/categories");
  revalidatePath("/admin");
  revalidatePath("/posts");
  taxonomyRedirect("/admin/categories", "ok");
}

export async function deleteCategoryAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  let session;
  try {
    session = await requireAdminAction();
    await assertCsrf(formData);
  } catch (error) {
    taxonomyRedirect("/admin/categories", taxonomyFailureCode(error));
  }
  try {
    await getPrisma().$transaction(async (tx) => {
      const count = await tx.post.count({ where: { categoryId: id } });
      if (count > 0) throw new TaxonomyInUseError();
      const category = await tx.category.delete({ where: { id }, select: { id: true, slug: true } });
      await audit(tx, "content.category.delete", "category", category.id, session.user, { slug: category.slug });
    });
  } catch (error) {
    taxonomyRedirect("/admin/categories", taxonomyFailureCode(error));
  }
  revalidatePath("/admin/categories");
  revalidatePath("/admin");
  taxonomyRedirect("/admin/categories", "deleted");
}

export async function saveTagAction(formData: FormData): Promise<void> {
  const idValue = String(formData.get("id") ?? "").trim();
  const input = tagInputSchema.safeParse({
    id: idValue || undefined,
    name: String(formData.get("name") ?? ""),
    slug: String(formData.get("slug") ?? ""),
  });
  if (!input.success) taxonomyRedirect("/admin/tags", "invalid");

  let session;
  try {
    session = await requireAdminAction();
    await assertCsrf(formData);
  } catch (error) {
    taxonomyRedirect("/admin/tags", taxonomyFailureCode(error));
  }

  try {
    await getPrisma().$transaction(async (tx) => {
      const data = { name: input.data.name, slug: input.data.slug };
      const tag = input.data.id
        ? await tx.tag.update({ where: { id: input.data.id }, data, select: { id: true, slug: true } })
        : await tx.tag.create({ data, select: { id: true, slug: true } });
      await audit(tx, input.data.id ? "content.tag.update" : "content.tag.create", "tag", tag.id, session.user, {
        slug: tag.slug,
      });
    });
  } catch (error) {
    taxonomyRedirect("/admin/tags", taxonomyFailureCode(error));
  }
  revalidatePath("/admin/tags");
  revalidatePath("/admin");
  revalidatePath("/posts");
  taxonomyRedirect("/admin/tags", "ok");
}

export async function deleteTagAction(formData: FormData): Promise<void> {
  const id = String(formData.get("id") ?? "");
  let session;
  try {
    session = await requireAdminAction();
    await assertCsrf(formData);
  } catch (error) {
    taxonomyRedirect("/admin/tags", taxonomyFailureCode(error));
  }
  try {
    await getPrisma().$transaction(async (tx) => {
      const count = await tx.postTag.count({ where: { tagId: id } });
      if (count > 0) throw new TaxonomyInUseError();
      const tag = await tx.tag.delete({ where: { id }, select: { id: true, slug: true } });
      await audit(tx, "content.tag.delete", "tag", tag.id, session.user, { slug: tag.slug });
    });
  } catch (error) {
    taxonomyRedirect("/admin/tags", taxonomyFailureCode(error));
  }
  revalidatePath("/admin/tags");
  revalidatePath("/admin");
  taxonomyRedirect("/admin/tags", "deleted");
}
