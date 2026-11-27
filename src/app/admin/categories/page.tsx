import { AdminPageHeader } from "@/components/admin/content-ui";
import { TaxonomyManager, TaxonomyResultBanner } from "@/components/admin/taxonomy-manager";
import { getCsrfToken } from "@/server/auth/csrf";
import { requireAdminPage } from "@/server/auth/guard";
import { listAdminTaxonomies } from "@/server/db/admin-content";

export const dynamic = "force-dynamic";
export const metadata = { title: "分类管理" };

export default async function AdminCategoriesPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  await requireAdminPage("/admin/categories");
  const [params, csrfToken, taxonomies] = await Promise.all([searchParams, getCsrfToken(), listAdminTaxonomies()]);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Taxonomy"
        title="分类管理"
        description="分类服务于文章归档与公开分类页。slug 用于 URL，建议使用稳定的英文标识。"
      />
      <TaxonomyResultBanner result={params.result} />
      <TaxonomyManager kind="category" items={taxonomies.categories} csrfToken={csrfToken} />
    </div>
  );
}
