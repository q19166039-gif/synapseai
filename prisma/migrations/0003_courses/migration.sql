-- P2-01 课程基础数据模型
-- 独立向前迁移：只新增课程、分组、章节三张表，不修改任何 P1 既有表。
-- 设计要点：
--   1. 章节同时保存 section_id 与 course_id，用 (course_id, slug) 唯一约束落实“章节 slug 在所属课程内唯一”，
--      并用 (course_id, section_id) 复合外键强制“分组必须属于同一课程”，不能只靠服务层校验。
--   2. 排序位置分别用 (course_id, sort_order) 与 (section_id, sort_order) 唯一约束兜底；
--      服务层交换位置时先写入临时位置，再落最终位置。
--   3. version 为整数乐观锁；正式修改必须带 expectedVersion。
--   4. 不提供课程/章节硬删除入口，外键统一 RESTRICT，避免误删结构。

-- CreateEnum
CREATE TYPE "CourseStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "courses" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(160) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "summary" VARCHAR(500),
    "description" TEXT NOT NULL DEFAULT '',
    "difficulty" VARCHAR(40) NOT NULL DEFAULT 'BEGINNER',
    "status" "CourseStatus" NOT NULL DEFAULT 'DRAFT',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "courses_sort_order_nonnegative_chk" CHECK ("sort_order" >= 0),
    CONSTRAINT "courses_version_positive_chk" CHECK ("version" >= 1),
    CONSTRAINT "courses_published_at_chk" CHECK ("status" <> 'PUBLISHED' OR "published_at" IS NOT NULL),
    CONSTRAINT "courses_slug_format_chk" CHECK ("slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')
);

-- CreateTable
CREATE TABLE "course_sections" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "summary" VARCHAR(500),
    "sort_order" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "course_sections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "course_sections_sort_order_nonnegative_chk" CHECK ("sort_order" >= 0),
    CONSTRAINT "course_sections_version_positive_chk" CHECK ("version" >= 1)
);

-- CreateTable
CREATE TABLE "lessons" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "slug" VARCHAR(160) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "summary" VARCHAR(500),
    "content" TEXT NOT NULL DEFAULT '',
    "learning_objectives" TEXT,
    "estimated_minutes" INTEGER NOT NULL DEFAULT 15,
    "sort_order" INTEGER NOT NULL,
    "status" "CourseStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "lessons_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lessons_sort_order_nonnegative_chk" CHECK ("sort_order" >= 0),
    CONSTRAINT "lessons_version_positive_chk" CHECK ("version" >= 1),
    CONSTRAINT "lessons_estimated_minutes_chk" CHECK ("estimated_minutes" >= 1 AND "estimated_minutes" <= 600),
    CONSTRAINT "lessons_published_at_chk" CHECK ("status" <> 'PUBLISHED' OR "published_at" IS NOT NULL),
    CONSTRAINT "lessons_slug_format_chk" CHECK ("slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')
);

-- CreateIndex
CREATE UNIQUE INDEX "courses_slug_key" ON "courses"("slug");
CREATE INDEX "courses_status_sort_order_idx" ON "courses"("status", "sort_order");
CREATE INDEX "courses_updated_at_idx" ON "courses"("updated_at");

CREATE UNIQUE INDEX "course_sections_course_id_id_key" ON "course_sections"("course_id", "id");
CREATE UNIQUE INDEX "course_sections_course_id_sort_order_key" ON "course_sections"("course_id", "sort_order");
CREATE INDEX "course_sections_course_id_idx" ON "course_sections"("course_id");

CREATE UNIQUE INDEX "lessons_course_id_slug_key" ON "lessons"("course_id", "slug");
CREATE UNIQUE INDEX "lessons_section_id_sort_order_key" ON "lessons"("section_id", "sort_order");
CREATE INDEX "lessons_course_id_status_idx" ON "lessons"("course_id", "status");
CREATE INDEX "lessons_section_id_status_sort_order_idx" ON "lessons"("section_id", "status", "sort_order");

-- AddForeignKey
ALTER TABLE "course_sections"
  ADD CONSTRAINT "course_sections_course_id_fkey"
  FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "lessons"
  ADD CONSTRAINT "lessons_course_id_fkey"
  FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "lessons"
  ADD CONSTRAINT "lessons_course_section_fkey"
  FOREIGN KEY ("course_id", "section_id") REFERENCES "course_sections"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
