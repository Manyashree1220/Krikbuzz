-- Safe, non-destructive migration introducing simulation cycle isolation.
-- All existing historical rows receive cycle = 1 automatically via DEFAULT 1.

-- 1. Match current cycle counter
ALTER TABLE "matches"
  ADD COLUMN "current_cycle" INTEGER NOT NULL DEFAULT 1;

-- 2. Balls scoped by cycle
ALTER TABLE "balls"
  ADD COLUMN "cycle" INTEGER NOT NULL DEFAULT 1;

DROP INDEX IF EXISTS "balls_match_id_innings_seq_idx";
CREATE INDEX "balls_match_id_cycle_innings_seq_idx"
  ON "balls"("match_id", "cycle", "innings", "seq");
CREATE INDEX "balls_match_id_cycle_innings_over_number_idx"
  ON "balls"("match_id", "cycle", "innings", "over_number");

-- 3. Overs scoped by cycle
ALTER TABLE "overs"
  ADD COLUMN "cycle" INTEGER NOT NULL DEFAULT 1;

DROP INDEX IF EXISTS "overs_match_id_innings_over_number_key";
DROP INDEX IF EXISTS "overs_match_id_innings_status_idx";

CREATE UNIQUE INDEX "overs_match_id_cycle_innings_over_number_key"
  ON "overs"("match_id", "cycle", "innings", "over_number");
CREATE INDEX "overs_match_id_cycle_innings_status_idx"
  ON "overs"("match_id", "cycle", "innings", "status");

-- 4. Predictions scoped by cycle (enables predictions across cycles)
ALTER TABLE "predictions"
  ADD COLUMN "cycle" INTEGER NOT NULL DEFAULT 1;

DROP INDEX IF EXISTS "predictions_user_id_match_id_innings_over_number_key";
DROP INDEX IF EXISTS "predictions_match_id_innings_over_number_idx";

CREATE UNIQUE INDEX "predictions_user_id_match_id_cycle_innings_over_number_key"
  ON "predictions"("user_id", "match_id", "cycle", "innings", "over_number");
CREATE INDEX "predictions_match_id_cycle_innings_over_number_idx"
  ON "predictions"("match_id", "cycle", "innings", "over_number");
