import { z } from "zod";
import { slugSchema } from "@/lib/validation";

export const lessonLearningInputSchema = z.object({
  courseSlug: slugSchema,
  lessonSlug: slugSchema,
});

export type LessonLearningInput = z.infer<typeof lessonLearningInputSchema>;

export const wrongAnswerFilterSchema = z.object({
  course: slugSchema.optional(),
  lesson: slugSchema.optional(),
});
