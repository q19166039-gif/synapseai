import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "@/server/auth/csrf";
import { getCurrentSession } from "@/server/auth/session";
import { recordLessonView } from "@/server/learning/progress";
import { lessonLearningInputSchema } from "@/server/learning/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1024;

function json(status: number, body: unknown) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertSameOrigin();
  } catch {
    return json(403, { ok: false, error: "ORIGIN_MISMATCH" });
  }
  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") return json(415, { ok: false, error: "CONTENT_TYPE" });

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json(413, { ok: false, error: "PAYLOAD_TOO_LARGE" });
    body = JSON.parse(raw);
  } catch {
    return json(400, { ok: false, error: "INVALID_JSON" });
  }
  const parsed = lessonLearningInputSchema.safeParse(body);
  if (!parsed.success) return json(400, { ok: false, error: "INVALID_INPUT" });

  const session = await getCurrentSession();
  if (!session) return json(200, { ok: true, authenticated: false, saved: false });

  const result = await recordLessonView(session.user.id, parsed.data.courseSlug, parsed.data.lessonSlug);
  if (!result) return json(404, { ok: false, error: "LESSON_NOT_FOUND" });
  return json(200, { ok: true, authenticated: true, saved: true, status: result.status });
}
