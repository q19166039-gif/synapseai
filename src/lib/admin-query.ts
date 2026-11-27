import { z } from "zod";
import { postStatusSchema, slugSchema } from "@/lib/validation";

export const adminPostQuerySchema = z.object({
  q: z.string().trim().max(80).default(""),
  status: postStatusSchema.optional(),
  category: slugSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export const adminAuditQuerySchema = z.object({
  q: z.string().trim().max(80).default(""),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export function parseAdminPostQuery(input: Record<string, string | string[] | undefined>) {
  const raw = {
    q: typeof input.q === "string" ? input.q : undefined,
    status: typeof input.status === "string" && input.status !== "ALL" ? input.status : undefined,
    category: typeof input.category === "string" && input.category !== "ALL" ? input.category : undefined,
    page: typeof input.page === "string" ? input.page : undefined,
  };
  const parsed = adminPostQuerySchema.safeParse(raw);
  return parsed.success ? parsed.data : { q: "", status: undefined, category: undefined, page: 1 };
}

export function parseAdminAuditQuery(input: Record<string, string | string[] | undefined>) {
  const raw = {
    q: typeof input.q === "string" ? input.q : undefined,
    page: typeof input.page === "string" ? input.page : undefined,
  };
  const parsed = adminAuditQuerySchema.safeParse(raw);
  return parsed.success ? parsed.data : { q: "", page: 1 };
}
