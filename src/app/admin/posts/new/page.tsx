import { PostStatus } from "@/generated/prisma/enums";
import { PostEditor } from "@/components/admin/post-editor";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";
import { listAdminTaxonomies } from "@/server/db/admin-content";

export const dynamic = "force-dynamic";
export const metadata = { title: "新建文章" };

export default async function NewPostPage() {
  await requireAdminPage("/admin/posts/new");
  const [csrfToken, taxonomies] = await Promise.all([getCsrfToken(), listAdminTaxonomies()]);

  return (
    <PostEditor
      post={{
        id: null,
        slug: "",
        title: "",
        summary: "",
        content: "",
        status: PostStatus.DRAFT,
        categoryId: null,
        tagIds: [],
        isPinned: false,
        updatedAt: null,
      }}
      categories={taxonomies.categories}
      tags={taxonomies.tags}
      csrfToken={csrfToken}
    />
  );
}
