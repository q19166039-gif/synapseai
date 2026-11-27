import { notFound } from "next/navigation";
import { z } from "zod";
import { PostEditor } from "@/components/admin/post-editor";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";
import { getAdminPostDetail, listAdminTaxonomies } from "@/server/db/admin-content";

export const dynamic = "force-dynamic";
export const metadata = { title: "编辑文章" };

const idSchema = z.string().uuid();

export default async function EditPostPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage("/admin/posts");
  const { id } = await params;
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) notFound();

  const [post, csrfToken, taxonomies] = await Promise.all([
    getAdminPostDetail(parsed.data),
    getCsrfToken(),
    listAdminTaxonomies(),
  ]);
  if (!post) notFound();

  return (
    <PostEditor
      post={{
        id: post.id,
        slug: post.slug,
        title: post.title,
        summary: post.summary ?? "",
        content: post.content,
        status: post.status,
        categoryId: post.categoryId,
        tagIds: post.tagIds,
        isPinned: post.isPinned,
        updatedAt: post.updatedAt.toISOString(),
      }}
      categories={taxonomies.categories}
      tags={taxonomies.tags}
      csrfToken={csrfToken}
    />
  );
}
