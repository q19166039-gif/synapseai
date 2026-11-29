import { NextResponse, type NextRequest } from "next/server";
import { ExerciseError, JudgeError, judgeExercise } from "@/server/exercises/service";
import { assertSameOrigin } from "@/server/auth/csrf";
import { getCurrentSession } from "@/server/auth/session";
import { consumeJudgeBudget } from "@/server/exercises/rate-limit";
import { authenticatedJudgeRequestSchema, judgeRequestSchema } from "@/server/exercises/schemas";
import { AttemptError, submitAuthenticatedAttempt } from "@/server/learning/attempts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2 * 1024;

function jsonError(status: number, error: string, retryAfter?: number) {
  const headers: Record<string, string> = { "cache-control": "no-store" };
  if (retryAfter) headers["retry-after"] = String(retryAfter);
  return NextResponse.json({ ok: false, error }, { status, headers });
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ exerciseId: string }> },
): Promise<NextResponse> {
  const { exerciseId: rawExerciseId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(rawExerciseId)) {
    return jsonError(400, "INVALID_ID");
  }

  // 与后台 Server Action 共用生产 APP_ORIGIN / X-Forwarded-* 校验口径。
  try {
    await assertSameOrigin();
  } catch {
    return jsonError(403, "ORIGIN_MISMATCH");
  }
  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") return jsonError(415, "CONTENT_TYPE");

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return jsonError(413, "PAYLOAD_TOO_LARGE");

  const budget = consumeJudgeBudget(rawExerciseId, (name) => request.headers.get(name));
  if (!budget.ok) return jsonError(429, "RATE_LIMITED", budget.retryAfterSeconds);

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return jsonError(400, "INVALID_BODY");
  }
  if (rawBody.length > MAX_BODY_BYTES) return jsonError(413, "PAYLOAD_TOO_LARGE");

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return jsonError(400, "INVALID_JSON");
  }
  const bodyObject = typeof body === "object" && body ? body : {};
  const session = await getCurrentSession();

  if (session) {
    const parsed = authenticatedJudgeRequestSchema.safeParse({ ...bodyObject, exerciseId: rawExerciseId });
    if (!parsed.success) return jsonError(400, "INVALID_INPUT");
    try {
      const { exerciseId, ...input } = parsed.data;
      const result = await submitAuthenticatedAttempt(session.user.id, { exerciseId, ...input });
      return NextResponse.json(
        {
          ok: true,
          authenticated: true,
          persisted: true,
          replayed: result.replayed,
          correct: result.correct,
          explanationHtml: result.explanationHtml,
          submittedAt: result.submittedAt.toISOString(),
          version: result.version,
        },
        { headers: { "cache-control": "no-store" } },
      );
    } catch (error) {
      if (error instanceof AttemptError) {
        if (error.code === "VERSION_CONFLICT") {
          return NextResponse.json(
            { ok: false, error: error.code, currentVersion: error.currentVersion },
            { status: 409, headers: { "cache-control": "no-store" } },
          );
        }
        return jsonError(error.code === "NOT_FOUND" ? 404 : error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 400, error.code);
      }
      if (error instanceof JudgeError) {
        if (error.code === "CONFLICT") {
          return NextResponse.json(
            { ok: false, error: "VERSION_CONFLICT", currentVersion: error.currentVersion },
            { status: 409, headers: { "cache-control": "no-store" } },
          );
        }
        return jsonError(error.code === "NOT_FOUND" ? 404 : 400, error.code);
      }
      console.error("authenticated exercise judge failed", error instanceof Error ? error.message : "unknown error");
      return jsonError(500, "INTERNAL");
    }
  }

  const parsed = judgeRequestSchema.safeParse({ ...bodyObject, exerciseId: rawExerciseId });
  if (!parsed.success) return jsonError(400, "INVALID_INPUT");
  try {
    const { exerciseId, ...input } = parsed.data;
    const result = await judgeExercise(exerciseId, input);
    return NextResponse.json(
      {
        ok: true,
        authenticated: false,
        persisted: false,
        replayed: false,
        correct: result.correct,
        explanationHtml: result.explanationHtml,
        submittedAt: result.submittedAt.toISOString(),
        version: result.version,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof JudgeError) {
      if (error.code === "CONFLICT") {
        return NextResponse.json(
          { ok: false, error: "VERSION_CONFLICT", currentVersion: error.currentVersion },
          { status: 409, headers: { "cache-control": "no-store" } },
        );
      }
      return jsonError(error.code === "NOT_FOUND" ? 404 : 400, error.code);
    }
    if (error instanceof ExerciseError) {
      return jsonError(error.code === "NOT_FOUND" ? 404 : 400, error.code);
    }
    console.error("exercise judge failed", error instanceof Error ? error.message : "unknown error");
    return jsonError(500, "INTERNAL");
  }
}
