import { describe, expect, it } from "vitest";
import {
  adminPostQuerySchema,
  parseAdminAuditQuery,
  parseAdminPostQuery,
} from "@/lib/admin-query";
import {
  categoryInputSchema,
  postSaveInputSchema,
  previewInputSchema,
  tagInputSchema,
} from "@/server/content/admin-schemas";

const validBase = {
  title: "测试文章",
  slug: "test-post",
  content: "## 正文",
  operation: "save" as const,
  csrfToken: "a".repeat(64),
};

describe("后台内容 schema", () => {
  it("接受合法文章输入并规范化摘要/标签", () => {
    const parsed = postSaveInputSchema.parse(validBase);
    expect(parsed.summary).toBe("");
    expect(parsed.tagIds).toEqual([]);
    expect(parsed.isPinned).toBe(false);
  });

  it("拒绝非法 slug、超长标题与畸形 CSRF", () => {
    expect(postSaveInputSchema.safeParse({ ...validBase, slug: "Bad Slug" }).success).toBe(false);
    expect(postSaveInputSchema.safeParse({ ...validBase, title: "x".repeat(201) }).success).toBe(false);
    expect(postSaveInputSchema.safeParse({ ...validBase, csrfToken: "short" }).success).toBe(false);
    expect(postSaveInputSchema.safeParse({ ...validBase, operation: "delete" }).success).toBe(false);
  });

  it("Markdown 按 UTF-8 字节限制，而不是按字符数限制", () => {
    const tooLarge = "汉".repeat(70_000);
    expect(Buffer.byteLength(tooLarge, "utf8")).toBeGreaterThan(200_000);
    expect(previewInputSchema.safeParse({ content: tooLarge }).success).toBe(false);
    expect(postSaveInputSchema.safeParse({ ...validBase, content: tooLarge }).success).toBe(false);
  });

  it("分类与标签输入限制名称、slug 和排序范围", () => {
    expect(categoryInputSchema.safeParse({ name: "分类", slug: "cat-1", sortOrder: "3" }).success).toBe(true);
    expect(categoryInputSchema.safeParse({ name: "", slug: "cat-1" }).success).toBe(false);
    expect(tagInputSchema.safeParse({ name: "标签", slug: "../../etc/passwd" }).success).toBe(false);
    expect(categoryInputSchema.safeParse({ name: "分类", slug: "cat-1", sortOrder: 2147483648 }).success).toBe(false);
  });
});

describe("后台列表查询参数", () => {
  it("解析合法筛选，ALL 视为未筛选", () => {
    const parsed = adminPostQuerySchema.parse({ q: "文章", status: "DRAFT", category: "cat-1", page: "3" });
    expect(parsed).toMatchObject({ q: "文章", status: "DRAFT", category: "cat-1", page: 3 });
    const all = parseAdminPostQuery({ status: "ALL", category: "ALL" });
    expect(all.status).toBeUndefined();
    expect(all.category).toBeUndefined();
  });

  it("非法状态/分类/页码回退到安全默认值", () => {
    expect(parseAdminPostQuery({ status: "DELETED", category: "Bad Slug", page: "999999" })).toEqual({
      q: "",
      status: undefined,
      category: undefined,
      page: 1,
    });
    expect(parseAdminAuditQuery({ page: "-1", q: "x".repeat(81) })).toEqual({ q: "", page: 1 });
  });
});
