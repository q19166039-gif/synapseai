import { AdminPageHeader } from "@/components/admin/content-ui";
import { TaxonomyManager, TaxonomyResultBanner } from "@/components/admin/taxonomy-manager";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";
import { listAdminTaxonomies } from "@/server/db/admin-content";

export const dynamic = "force-dynamic";
export const metadata = { title: "标签管理" };

export default async function AdminTagsPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  await requireAdminPage("/admin/tags");
  const [params, csrfToken, taxonomies] = await Promise.all([searchParams, getCsrfToken(), listAdminTaxonomies()]);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Taxonomy"
        title="标签管理"
        description="标签用于跨分类的内容关联。文章最多选择 12 个标签，删除前需先解除文章关联。"
      />
      <TaxonomyResultBanner result={params.result} />
      <TaxonomyManager kind="tag" items={taxonomies.tags} csrfToken={csrfToken} />
    </div>
  );
}
