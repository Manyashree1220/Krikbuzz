-- CreateTable
CREATE TABLE "ai_daily_usage" (
    "usage_date" TEXT NOT NULL,
    "total_requests" INTEGER NOT NULL DEFAULT 0,
    "commentary_requests" INTEGER NOT NULL DEFAULT 0,
    "interactive_requests" INTEGER NOT NULL DEFAULT 0,
    "moderation_requests" INTEGER NOT NULL DEFAULT 0,
    "ask_requests" INTEGER NOT NULL DEFAULT 0,
    "circuit_state" TEXT NOT NULL DEFAULT 'CLOSED',
    "circuit_reason" TEXT,
    "circuit_open_until" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_daily_usage_pkey" PRIMARY KEY ("usage_date")
);
