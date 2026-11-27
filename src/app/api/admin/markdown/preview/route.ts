import { NextResponse } from "next/server";
import { assertCsrf, CSRF_FIELD } from "@/server/auth/csrf";
import { AuthError } from "@/server/auth/errors";
import { requireAdminApi } from "@/server/auth/guard";
import { MARKDOWN_LIMITS, MarkdownRenderError, renderMarkdown } from "@/lib/markdown";
import { previewInputSchema } from "@/server/content/admin-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errorResponse(code: string, message: string, status: number) {
  return NextResponse.json({ ok: false, code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  try {
    await requireAdminApi();
    const csrfToken = request.headers.get("x-csrf-token") ?? "";
    const formData = new FormData();
    formData.set(CSRF_FIELD, csrfToken);
    await assertCsrf(formData);
  } catch (error) {
    if (error instanceof AuthError) {
      return errorResponse(error.code, error.status === 401 ? "登录已失效" : "无权预览", error.status);
    }
    return errorResponse("FORBIDDEN", "无权预览", 403);
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MARKDOWN_LIMITS.maxBytes * 2) {
    return errorResponse("CONTENT_TOO_LARGE", "Markdown 内容超过大小上限", 413);
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return errorResponse("INVALID_INPUT", "请求格式不正确", 400);
  }
  const parsed = previewInputSchema.safeParse(payload);
  if (!parsed.success) return errorResponse("INVALID_INPUT", "Markdown 内容格式不正确", 400);
  if (Buffer.byteLength(parsed.data.content, "utf8") > MARKDOWN_LIMITS.maxBytes) {
    return errorResponse("CONTENT_TOO_LARGE", "Markdown 内容超过大小上限", 413);
  }

  try {
    const rendered = await renderMarkdown(parsed.data.content);
    return NextResponse.json(rendered, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof MarkdownRenderError) {
      return errorResponse(error.code, error.message, error.code === "QUEUE_FULL" ? 429 : 413);
    }
    console.error("[admin-preview] render_failed");
    return errorResponse("RENDER_FAILED", "预览生成失败，请稍后重试", 500);
  }
}
