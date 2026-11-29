import { z } from "zod";
import { courseStatusSchema } from "@/server/courses/schemas";

export const adminCourseQuerySchema = z.object({
  q: z.string().trim().max(80).default(""),
  status: courseStatusSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export function parseAdminCourseQuery(input: Record<string, string | string[] | undefined>) {
  const raw = {
    q: typeof input.q === "string" ? input.q : undefined,
    status: typeof input.status === "string" && input.status !== "ALL" ? input.status : undefined,
    page: typeof input.page === "string" ? input.page : undefined,
  };
  const parsed = adminCourseQuerySchema.safeParse(raw);
  return parsed.success ? parsed.data : { q: "", status: undefined, page: 1 };
}
