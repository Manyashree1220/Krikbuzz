-- CreateEnum
CREATE TYPE "OverStatus" AS ENUM ('UPCOMING', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "PredictionBucket" AS ENUM ('0-5', '6-10', '11+');

-- CreateEnum
CREATE TYPE "CommentaryJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "overs" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "innings" INTEGER NOT NULL,
    "over_number" INTEGER NOT NULL,
    "status" "OverStatus" NOT NULL DEFAULT 'UPCOMING',
    "total_runs" INTEGER NOT NULL DEFAULT 0,
    "legal_balls" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "scored_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "overs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "predictions" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "innings" INTEGER NOT NULL,
    "over_number" INTEGER NOT NULL,
    "bucket" "PredictionBucket" NOT NULL,
    "points_awarded" INTEGER,
    "actual_runs" INTEGER,
    "actual_bucket" "PredictionBucket",
    "is_correct" BOOLEAN,
    "scored_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "predictions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "moderation_provider" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commentary_jobs" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "ball_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "status" "CommentaryJobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "last_error" TEXT,
    "provider" TEXT,
    "commentary" TEXT,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "commentary_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "overs_match_id_innings_status_idx" ON "overs"("match_id", "innings", "status");

-- CreateIndex
CREATE UNIQUE INDEX "overs_match_id_innings_over_number_key" ON "overs"("match_id", "innings", "over_number");

-- CreateIndex
CREATE INDEX "predictions_match_id_innings_over_number_idx" ON "predictions"("match_id", "innings", "over_number");

-- CreateIndex
CREATE INDEX "predictions_match_id_user_id_idx" ON "predictions"("match_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "predictions_user_id_match_id_innings_over_number_key" ON "predictions"("user_id", "match_id", "innings", "over_number");

-- CreateIndex
CREATE INDEX "chat_messages_match_id_created_at_idx" ON "chat_messages"("match_id", "created_at");

-- CreateIndex
CREATE INDEX "chat_messages_match_id_user_id_created_at_idx" ON "chat_messages"("match_id", "user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "commentary_jobs_ball_id_key" ON "commentary_jobs"("ball_id");

-- CreateIndex
CREATE INDEX "commentary_jobs_status_next_attempt_at_idx" ON "commentary_jobs"("status", "next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "commentary_jobs_match_id_seq_key" ON "commentary_jobs"("match_id", "seq");

-- AddForeignKey
ALTER TABLE "overs" ADD CONSTRAINT "overs_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commentary_jobs" ADD CONSTRAINT "commentary_jobs_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commentary_jobs" ADD CONSTRAINT "commentary_jobs_ball_id_fkey" FOREIGN KEY ("ball_id") REFERENCES "balls"("id") ON DELETE CASCADE ON UPDATE CASCADE;
