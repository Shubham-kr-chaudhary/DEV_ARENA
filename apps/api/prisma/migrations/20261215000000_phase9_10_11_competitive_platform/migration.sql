-- Phases 9, 10 & 11: Profiles, Leaderboards & Contests (Additive Migration)
-- Preserves all existing tables, rows, foreign keys, and constraints.

-- AlterEnum
ALTER TYPE "ContestStatus" ADD VALUE IF NOT EXISTS 'ARCHIVED';

-- AlterTable: Profile privacy controls
ALTER TABLE "Profile"
  ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "showSubmissionHistory" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable: Contest registration, penalty, finalization, and archive metadata
ALTER TABLE "Contest"
  ADD COLUMN "registrationClosesAt" TIMESTAMP(3),
  ADD COLUMN "isRegistrationOpen" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "wrongSubmissionPenaltyMinutes" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN "standingsFinalizedAt" TIMESTAMP(3),
  ADD COLUMN "archivedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Contest_status_endsAt_idx" ON "Contest"("status", "endsAt");
