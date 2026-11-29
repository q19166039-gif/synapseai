-- P2-04 习题基础数据模型
-- 独立向前迁移：只新增习题、选项、章节关联三张表，
-- 并为 lessons 增加 (course_id, id) 唯一索引，用于章节关联复合外键。
-- 不修改 0001～0003 历史迁移，不触碰现有文章/课程数据。

-- CreateEnum
CREATE TYPE "ExerciseType" AS ENUM ('SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'TRUE_FALSE', 'FILL_BLANK');

-- CreateEnum
CREATE TYPE "ExerciseStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- 复合外键需要的候选键；现有主键 id 全局唯一，不会与数据冲突。
CREATE UNIQUE INDEX "lessons_course_id_id_key" ON "lessons"("course_id", "id");

-- CreateTable
CREATE TABLE "exercises" (
    "id" UUID NOT NULL,
    "type" "ExerciseType" NOT NULL,
    "prompt" TEXT NOT NULL,
    "explanation" TEXT NOT NULL DEFAULT '',
    "answer_data" JSONB,
    "status" "ExerciseStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "exercises_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exercises_version_positive_chk" CHECK ("version" >= 1),
    CONSTRAINT "exercises_published_at_chk" CHECK ("status" <> 'PUBLISHED' OR "published_at" IS NOT NULL)
);

-- CreateTable
CREATE TABLE "exercise_choices" (
    "id" UUID NOT NULL,
    "exercise_id" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "is_correct" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exercise_choices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exercise_choices_sort_order_nonnegative_chk" CHECK ("sort_order" >= 0)
);

-- CreateTable
CREATE TABLE "lesson_exercises" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "exercise_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lesson_exercises_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lesson_exercises_sort_order_nonnegative_chk" CHECK ("sort_order" >= 0)
);

-- CreateIndex
CREATE INDEX "exercises_status_type_updated_at_idx" ON "exercises"("status", "type", "updated_at");

CREATE UNIQUE INDEX "exercise_choices_exercise_id_sort_order_key" ON "exercise_choices"("exercise_id", "sort_order");
CREATE INDEX "exercise_choices_exercise_id_idx" ON "exercise_choices"("exercise_id");

CREATE UNIQUE INDEX "lesson_exercises_lesson_id_exercise_id_key" ON "lesson_exercises"("lesson_id", "exercise_id");
CREATE UNIQUE INDEX "lesson_exercises_lesson_id_sort_order_key" ON "lesson_exercises"("lesson_id", "sort_order");
CREATE INDEX "lesson_exercises_exercise_id_idx" ON "lesson_exercises"("exercise_id");
CREATE INDEX "lesson_exercises_course_id_lesson_id_idx" ON "lesson_exercises"("course_id", "lesson_id");

-- AddForeignKey
ALTER TABLE "exercise_choices"
  ADD CONSTRAINT "exercise_choices_exercise_id_fkey"
  FOREIGN KEY ("exercise_id") REFERENCES "exercises"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "lesson_exercises"
  ADD CONSTRAINT "lesson_exercises_course_id_lesson_id_fkey"
  FOREIGN KEY ("course_id", "lesson_id") REFERENCES "lessons"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "lesson_exercises"
  ADD CONSTRAINT "lesson_exercises_exercise_id_fkey"
  FOREIGN KEY ("exercise_id") REFERENCES "exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
