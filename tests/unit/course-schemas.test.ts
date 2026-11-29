import { describe, expect, it } from "vitest";
import { parseAdminCourseQuery } from "@/lib/course-query";
import {
  courseCreateInputSchema,
  courseStatusSchema,
  lessonSaveInputSchema,
  sectionInputSchema,
} from "@/server/courses/schemas";

describe("课程输入校验", () => {
  it("课程 slug 只接受小写字母、数字与单连字符", () => {
    const valid = courseCreateInputSchema.safeParse({
      title: "软件架构设计入门",
      slug: "software-architecture",
      summary: "",
      description: "",
      difficulty: "BEGINNER",
      sortOrder: "0",
    });
    expect(valid.success).toBe(true);

    for (const slug of ["Software-Architecture", "software__architecture", "software-", "-software"]) {
      const result = courseCreateInputSchema.safeParse({
        title: "课程",
        slug,
        summary: "",
        description: "",
        difficulty: "BEGINNER",
        sortOrder: 0,
      });
      expect(result.success).toBe(false);
    }
  });

  it("课程状态只接受 DRAFT/PUBLISHED/ARCHIVED", () => {
    expect(courseStatusSchema.safeParse("PUBLISHED").success).toBe(true);
    expect(courseStatusSchema.safeParse("PUBLIC").success).toBe(false);
  });

  it("章节学习时间限制在 1–600 分钟，内容超过 200000 字节被拒绝", () => {
    const base = {
      id: "11111111-1111-4111-8111-111111111111",
      courseId: "22222222-2222-4222-8222-222222222222",
      sectionId: "33333333-3333-4333-8333-333333333333",
      expectedVersion: 1,
      title: "第七课：API 与网络通信",
      slug: "api-network",
      summary: "",
      content: "## API",
      learningObjectives: "理解请求与响应",
      estimatedMinutes: 15,
      operation: "save",
      csrfToken: "a".repeat(64),
    };
    expect(lessonSaveInputSchema.safeParse(base).success).toBe(true);
    expect(lessonSaveInputSchema.safeParse({ ...base, estimatedMinutes: 0 }).success).toBe(false);
    expect(lessonSaveInputSchema.safeParse({ ...base, estimatedMinutes: 601 }).success).toBe(false);
    expect(lessonSaveInputSchema.safeParse({ ...base, content: "x".repeat(200_001) }).success).toBe(false);
  });

  it("分组必须带课程 ID，摘要不能超过 500 字符", () => {
    const base = { courseId: "22222222-2222-4222-8222-222222222222", title: "模块一" };
    expect(sectionInputSchema.safeParse(base).success).toBe(true);
    expect(sectionInputSchema.safeParse({ ...base, courseId: "" }).success).toBe(false);
    expect(sectionInputSchema.safeParse({ ...base, summary: "x".repeat(501) }).success).toBe(false);
  });
});

describe("课程后台查询解析", () => {
  it("过滤非法状态与页码，回到安全默认值", () => {
    expect(parseAdminCourseQuery({ q: "  API  ", status: "PUBLISHED", page: "2" })).toEqual({
      q: "API",
      status: "PUBLISHED",
      page: 2,
    });
    expect(parseAdminCourseQuery({ status: "ALL", page: "0" })).toEqual({
      q: "",
      status: undefined,
      page: 1,
    });
  });
});
