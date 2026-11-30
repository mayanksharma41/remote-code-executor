ALTER TABLE "Submission"
ADD COLUMN "executionToken" TEXT,
ADD COLUMN "executionLeaseExpiresAt" TIMESTAMP(3);
