import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import path from "node:path";
import { stableContentId, loadCourseManifest } from "@/server/content-import/course";
import { courseImportManifestSchema } from "@/server/content-import/schema";

const MANIFEST = path.resolve("tests/fixtures/course-import/sample-v1/course.json");

describe("课程导入稳定标识与清单校验", () => {
  it("同一 contentId 生成稳定 UUID，不同 kind/内容生成不同 UUID", () => {
    const first = stableContentId("lesson", "sample:lesson:reading");
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(stableContentId("lesson", "sample:lesson:reading")).toBe(first);
    expect(stableContentId("exercise", "sample:lesson:reading")).not.toBe(first);
    expect(stableContentId("lesson", "sample:lesson:other")).not.toBe(first);
  });

  it("离线解析隔离样本，统计四类习题与正文，不连接数据库", async () => {
    const prepared = await loadCourseManifest({ manifestPath: MANIFEST });
    expect(prepared.slug).toBe("sample-learning-loop");
    expect(prepared.counts).toEqual({ sections: 2, lessons: 3, exercises: 4, choices: 6, links: 4 });
    expect(prepared.contentFiles).toEqual(["lessons/01-reading.md", "lessons/02-choice.md", "lessons/03-fill.md"]);
    expect(prepared.sections[0]?.lessons[0]?.content).toContain("阅读会更新最近学习时间");
    expect(createHash("sha256").update(JSON.stringify(prepared)).digest("hex")).toHaveLength(64);
  });

  it("拒绝重复 contentId", () => {
    const result = courseImportManifestSchema.safeParse({
      format: "synapseai-course/v1",
      course: {
        contentId: "c:1",
        slug: "dup",
        title: "重复",
        sections: [
          { contentId: "s:1", title: "组", lessons: [{ contentId: "c:1", slug: "l", title: "章", learningObjectives: "-", estimatedMinutes: 5, contentFile: "x.md" }] },
        ],
      },
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.some((issue) => issue.message.includes("重复"))).toBe(true);
  });

  it.each([
    ["单选题两个正确选项", { type: "SINGLE_CHOICE", choices: [{ content: "A", isCorrect: true }, { content: "B", isCorrect: true }] }],
    ["多选题一个正确选项", { type: "MULTIPLE_CHOICE", choices: [{ content: "A", isCorrect: true }, { content: "B", isCorrect: false }] }],
    ["判断题缺答案", { type: "TRUE_FALSE" }],
    ["填空题缺答案", { type: "FILL_BLANK" }],
    ["选择题携带填空答案", { type: "SINGLE_CHOICE", choices: [{ content: "A", isCorrect: true }, { content: "B", isCorrect: false }], fillAnswers: ["x"] }],
  ])("拒绝非法习题：%s", (_label, exercise) => {
    const result = courseImportManifestSchema.safeParse({
      format: "synapseai-course/v1",
      course: {
        contentId: "c:ex",
        slug: "exercise-check",
        title: "习题校验",
        sections: [{
          contentId: "s:ex",
          title: "组",
          lessons: [{
            contentId: "l:ex",
            slug: "lesson",
            title: "章",
            learningObjectives: "- 目标",
            estimatedMinutes: 5,
            contentFile: "x.md",
            exercises: [{ contentId: "e:ex", prompt: "题干", explanation: "解析", ...exercise }],
          }],
        }],
      },
    });
    expect(result.success).toBe(false);
  });

  it("清单 schema 拒绝 contentFile 路径逃逸", () => {
    const result = courseImportManifestSchema.safeParse({
      format: "synapseai-course/v1",
      course: {
        contentId: "c:path",
        slug: "path-check",
        title: "路径校验",
        sections: [{
          contentId: "s:path",
          title: "组",
          lessons: [{
            contentId: "l:path",
            slug: "lesson",
            title: "章",
            learningObjectives: "- 目标",
            estimatedMinutes: 5,
            contentFile: "../secret.md",
          }],
        }],
      },
    });
    expect(result.success).toBe(false);
  });

  it("正文缺失时抛出 INVALID_CONTENT，而不是静默导入空正文", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "course-import-"));
    try {
      await writeFile(path.join(dir, "course.json"), JSON.stringify({
        format: "synapseai-course/v1",
        course: {
          contentId: "c:missing",
          slug: "missing-body",
          title: "缺失正文",
          sections: [{
            contentId: "s:missing",
            title: "组",
            lessons: [{
              contentId: "l:missing",
              slug: "lesson",
              title: "章",
              learningObjectives: "- 目标",
              estimatedMinutes: 5,
              contentFile: "missing.md",
            }],
          }],
        },
      }));
      await expect(loadCourseManifest({ manifestPath: path.join(dir, "course.json") }))
        .rejects.toMatchObject({ code: "INVALID_CONTENT" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

});
