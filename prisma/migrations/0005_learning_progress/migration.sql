-- P2-05/P2-06 学习闭环数据模型
-- 独立向前迁移：只新增学习进度、不可变答题记录与错题复习三张表，
-- 并为 Prisma 关系约束名做一次元数据对齐；不修改业务数据，不重放旧迁移。
-- 历史成绩由提交时快照保证，管理员后续改题不会改写过去记录。

-- CreateEnum
CREATE TYPE "LearningProgressStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "WrongAnswerStatus" AS ENUM ('PENDING', 'CORRECTED');

-- CreateTable
CREATE TABLE "learning_progress" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "status" "LearningProgressStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_viewed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "learning_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exercise_attempts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "exercise_id" UUID NOT NULL,
    "exercise_version" INTEGER NOT NULL,
    "prompt_snapshot" TEXT NOT NULL,
    "choices_snapshot" JSONB NOT NULL,
    "submitted_answer" JSONB NOT NULL,
    "correct_answer_snapshot" JSONB NOT NULL,
    "correct" BOOLEAN NOT NULL,
    "explanation_snapshot" TEXT NOT NULL DEFAULT '',
    "idempotency_key" VARCHAR(80) NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exercise_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wrong_answers" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "exercise_id" UUID NOT NULL,
    "wrong_count" INTEGER NOT NULL DEFAULT 1,
    "status" "WrongAnswerStatus" NOT NULL DEFAULT 'PENDING',
    "first_wrong_at" TIMESTAMPTZ(3) NOT NULL,
    "last_wrong_at" TIMESTAMPTZ(3) NOT NULL,
    "last_attempt_at" TIMESTAMPTZ(3) NOT NULL,
    "corrected_at" TIMESTAMPTZ(3),
    "last_attempt_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "wrong_answers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "learning_progress_user_id_last_viewed_at_idx" ON "learning_progress"("user_id", "last_viewed_at" DESC);

-- CreateIndex
CREATE INDEX "learning_progress_course_id_lesson_id_idx" ON "learning_progress"("course_id", "lesson_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_progress_user_id_lesson_id_key" ON "learning_progress"("user_id", "lesson_id");

-- CreateIndex
CREATE INDEX "exercise_attempts_user_id_submitted_at_idx" ON "exercise_attempts"("user_id", "submitted_at" DESC);

-- CreateIndex
CREATE INDEX "exercise_attempts_user_id_course_id_lesson_id_submitted_at_idx" ON "exercise_attempts"("user_id", "course_id", "lesson_id", "submitted_at" DESC);

-- CreateIndex
CREATE INDEX "exercise_attempts_exercise_id_idx" ON "exercise_attempts"("exercise_id");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_attempts_user_id_idempotency_key_key" ON "exercise_attempts"("user_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "exercise_attempts_user_id_course_id_lesson_id_exercise_id_i_key" ON "exercise_attempts"("user_id", "course_id", "lesson_id", "exercise_id", "id");

-- CreateIndex
CREATE INDEX "wrong_answers_user_id_status_last_wrong_at_idx" ON "wrong_answers"("user_id", "status", "last_wrong_at" DESC);

-- CreateIndex
CREATE INDEX "wrong_answers_exercise_id_idx" ON "wrong_answers"("exercise_id");

-- CreateIndex
CREATE UNIQUE INDEX "wrong_answers_user_id_course_id_lesson_id_exercise_id_key" ON "wrong_answers"("user_id", "course_id", "lesson_id", "exercise_id");

-- RenameForeignKey
ALTER TABLE "lessons" RENAME CONSTRAINT "lessons_course_section_fkey" TO "lessons_course_id_section_id_fkey";

-- AddForeignKey
ALTER TABLE "learning_progress" ADD CONSTRAINT "learning_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_progress" ADD CONSTRAINT "learning_progress_course_id_lesson_id_fkey" FOREIGN KEY ("course_id", "lesson_id") REFERENCES "lessons"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_attempts" ADD CONSTRAINT "exercise_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_attempts" ADD CONSTRAINT "exercise_attempts_course_id_lesson_id_fkey" FOREIGN KEY ("course_id", "lesson_id") REFERENCES "lessons"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exercise_attempts" ADD CONSTRAINT "exercise_attempts_exercise_id_fkey" FOREIGN KEY ("exercise_id") REFERENCES "exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrong_answers" ADD CONSTRAINT "wrong_answers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrong_answers" ADD CONSTRAINT "wrong_answers_course_id_lesson_id_fkey" FOREIGN KEY ("course_id", "lesson_id") REFERENCES "lessons"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrong_answers" ADD CONSTRAINT "wrong_answers_exercise_id_fkey" FOREIGN KEY ("exercise_id") REFERENCES "exercises"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
-- lastAttempt 必须与错题聚合属于同一用户、课程、章节和习题。
-- PostgreSQL 15+ 支持 SET NULL 列清单，只清空 last_attempt_id，保留其余归属列。
ALTER TABLE "wrong_answers" ADD CONSTRAINT "wrong_answers_user_id_course_id_lesson_id_exercise_id_last_fkey" FOREIGN KEY ("user_id", "course_id", "lesson_id", "exercise_id", "last_attempt_id") REFERENCES "exercise_attempts"("user_id", "course_id", "lesson_id", "exercise_id", "id") ON DELETE SET NULL ("last_attempt_id") ON UPDATE CASCADE;


-- 业务一致性约束（Prisma schema 无法表达的状态/计数约束）
ALTER TABLE "learning_progress"
  ADD CONSTRAINT "learning_progress_completed_at_chk"
  CHECK ("status" <> 'COMPLETED' OR "completed_at" IS NOT NULL);

ALTER TABLE "exercise_attempts"
  ADD CONSTRAINT "exercise_attempts_version_positive_chk"
  CHECK ("exercise_version" >= 1);

ALTER TABLE "wrong_answers"
  ADD CONSTRAINT "wrong_answers_count_positive_chk"
  CHECK ("wrong_count" >= 1);

ALTER TABLE "wrong_answers"
  ADD CONSTRAINT "wrong_answers_corrected_at_chk"
  CHECK ("status" <> 'CORRECTED' OR "corrected_at" IS NOT NULL);
