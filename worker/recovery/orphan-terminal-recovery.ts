import type { Queue } from "bullmq";
import type { PrismaClient } from "../../backend/generated/prisma/client";
import { logEvent } from "../logging";
import type { SubmissionJobData } from "../processors/submission-processor";

const PAGE_SIZE = 100;

export async function recoverTerminalOrphans(
  prisma: PrismaClient,
  queue: Pick<Queue<SubmissionJobData>, "getFailed" | "getJobState">,
  shouldStop: () => boolean = () => false,
): Promise<void> {
  for (let offset = 0; !shouldStop(); offset += PAGE_SIZE) {
    const jobs = await queue.getFailed(offset, offset + PAGE_SIZE - 1);
    for (const job of jobs) {
      if (shouldStop()) return;
      const submissionId = job?.id;
      if (!submissionId || submissionId !== job.data?.submissionId) continue;
      if (await queue.getJobState(submissionId) !== "failed") continue;

      const updated = await prisma.$executeRaw`
        UPDATE "Submission"
        SET "status" = 'SYSTEM_ERROR',
            "executionToken" = NULL,
            "executionLeaseExpiresAt" = NULL,
            "updatedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
        WHERE "id" = ${submissionId}
          AND "status" IN ('PENDING', 'PROCESSING')
          AND (
            "executionLeaseExpiresAt" IS NULL
            OR "executionLeaseExpiresAt" <= CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
          )
      `;
      if (updated === 1) {
        logEvent("warn", "submission.orphan_finalized", {
          submissionId,
          jobId: job.id,
          attempt: job.attemptsMade,
          verdict: "SYSTEM_ERROR",
        });
      }
    }
    if (jobs.length < PAGE_SIZE) return;
  }
}
