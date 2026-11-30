
import { randomUUID } from "node:crypto";
import type { Queue } from "bullmq";
import type { PrismaClient } from "../../backend/generated/prisma/client";
import { logEvent } from "../logging";
import type { SubmissionJobData } from "../processors/submission-processor";

const BATCH_SIZE = 10;
const POLL_INTERVAL_MS = 1_000;
const PUBLISH_TIMEOUT_MS = 5_000;

// A claimed event can be reclaimed if its dispatcher disappears.
const CLAIM_LEASE_MS = 60_000;
const PUBLISH_FAILURE_ALERT_THRESHOLD = 10;

// Retry failed publishing with exponential backoff, capped at 5 minutes.
const BASE_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 5 * 60 * 1_000;

type DispatcherEvent = {
  id: string;
  submissionId: string;
  eventType: string;
  attempts: number;
  claimToken: string;
};

function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  description: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`${description} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    void operation.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

export function createOutboxDispatcher(
  prisma: PrismaClient,
  submissionQueue: Pick<Queue<SubmissionJobData>, "add">,
) {
  let pollingInterval: ReturnType<typeof setInterval> | undefined;
  let activePass: Promise<void> | undefined;
  let stopping = false;

  async function claimEvent(
    eventId: string,
    expectedStatus: "PENDING" | "PROCESSING",
  ): Promise<string | null> {
    const now = new Date();
    const leaseCutoff = new Date(now.getTime() - CLAIM_LEASE_MS);
    const claimToken = randomUUID();

    const result =
      expectedStatus === "PENDING"
        ? await prisma.outboxEvent.updateMany({
            where: {
              id: eventId,
              status: "PENDING",
              nextAttemptAt: { lte: now },
            },
            data: {
              status: "PROCESSING",
              claimedAt: now,
              claimToken,
            },
          })
        : await prisma.outboxEvent.updateMany({
            where: {
              id: eventId,
              status: "PROCESSING",
              claimedAt: { lt: leaseCutoff },
            },
            data: {
              claimedAt: now,
              claimToken,
            },
          });

    return result.count === 1 ? claimToken : null;
  }

  function eventContext(event: DispatcherEvent) {
    return {
      eventId: event.id,
      submissionId: event.submissionId,
      jobId: event.submissionId,
      attempt: event.attempts + 1,
      claimTokenPrefix: event.claimToken.slice(0, 8),
    };
  }

  async function markPublished(
    event: DispatcherEvent,
  ): Promise<void> {
    const result = await prisma.outboxEvent.updateMany({
      where: {
        id: event.id,
        status: "PROCESSING",
        claimToken: event.claimToken,
      },
      data: {
        status: "PUBLISHED",
        publishedAt: new Date(),
        claimedAt: null,
        claimToken: null,
        lastError: null,
      },
    });

    if (result.count === 1) {
      logEvent("info", "outbox.published", eventContext(event));
    } else {
      logEvent("warn", "outbox.publish_claim_lost", eventContext(event));
    }
  }

  async function scheduleRetry(
    event: DispatcherEvent,
    error: unknown,
  ): Promise<void> {
    const nextAttempt = event.attempts + 1;

    const delayMs = Math.min(
      MAX_RETRY_DELAY_MS,
      BASE_RETRY_DELAY_MS *
        2 ** Math.min(event.attempts, 16),
    );

    const message =
      error instanceof Error ? error.message : String(error);

    try {
      const result = await prisma.outboxEvent.updateMany({
        where: {
          id: event.id,
          status: "PROCESSING",
          claimToken: event.claimToken,
        },
        data: {
          status: "PENDING",
          attempts: { increment: 1 },
          nextAttemptAt: new Date(Date.now() + delayMs),
          claimedAt: null,
          claimToken: null,
          lastError: message.slice(0, 4000),
        },
      });

      if (result.count === 1) {
        const context = eventContext(event);
        if (nextAttempt === PUBLISH_FAILURE_ALERT_THRESHOLD) {
          logEvent("error", "outbox.publish_failure_threshold", context);
        }
        logEvent("error", "outbox.retry_scheduled", { ...context, delayMs });
      } else {
        logEvent("warn", "outbox.retry_claim_lost", eventContext(event));
      }
    } catch {
      // Leave the lease in place so another pass can reclaim the event.
      logEvent("error", "outbox.retry_update_failed", eventContext(event));
    }
  }

  async function publishClaimedEvent(
    event: DispatcherEvent,
  ): Promise<void> {
    try {
      const outboxEvent = await prisma.outboxEvent.findFirst({
        where: {
          id: event.id,
          status: "PROCESSING",
          claimToken: event.claimToken,
        },
        include: {
          submission: true,
        },
      });

      if (!outboxEvent) {
        return;
      }

      if (outboxEvent.eventType !== "SUBMISSION_CREATED") {
        throw new Error(
          `Unsupported outbox event type: ${outboxEvent.eventType}`,
        );
      }

      const submission = outboxEvent.submission;

      // Do not resurrect a submission that has already reached a final
      // verdict, for example after a previous successful delivery.
      const finalStatuses = [
        "ACCEPTED",
        "WRONG_ANSWER",
        "TIME_LIMIT_EXCEEDED",
        "MEMORY_LIMIT_EXCEEDED",
        "OUTPUT_LIMIT_EXCEEDED",
        "COMPILATION_ERROR",
        "RUNTIME_ERROR",
        "SYSTEM_ERROR",
      ];

      if (finalStatuses.includes(submission.status)) {
        await markPublished(event);
        return;
      }

      await withTimeout(
        submissionQueue.add(
          "submit-code",
          {
            submissionId: submission.id,
            problemId: submission.problemId,
            code: submission.code,
            language: submission.language,
          },
          {
            jobId: submission.id,
            attempts: 3,
            backoff: {
              type: "exponential",
              delay: 1_000,
            },
            removeOnComplete: {
              age: 3_600,
              count: 1_000,
            },
            // Terminal orphan recovery needs the failed job after lease expiry.
            removeOnFail: false,
          },
        ),
        PUBLISH_TIMEOUT_MS,
        `Publishing outbox event ${event.id}`,
      );

      // Mark only after BullMQ accepts the job.
      await markPublished(event);
    } catch (error) {
      await scheduleRetry(event, error);
    }
  }

  async function runPass(): Promise<void> {
    const now = new Date();
    const leaseCutoff = new Date(now.getTime() - CLAIM_LEASE_MS);

    const candidates = await prisma.outboxEvent.findMany({
      where: {
        OR: [
          {
            status: "PENDING",
            nextAttemptAt: { lte: now },
          },
          {
            status: "PROCESSING",
            claimedAt: { lt: leaseCutoff },
          },
        ],
      },
      select: {
        id: true,
        status: true,
        submissionId: true,
        eventType: true,
        attempts: true,
      },
      orderBy: {
        createdAt: "asc",
      },
      take: BATCH_SIZE,
    });

    for (const candidate of candidates) {
      if (stopping) {
        break;
      }

      try {
        if (
          candidate.status !== "PENDING" &&
          candidate.status !== "PROCESSING"
        ) {
          continue;
        }

        const claimToken = await claimEvent(candidate.id, candidate.status);

        if (!claimToken) {
          // Another dispatcher may already own this event.
          continue;
        }

        await publishClaimedEvent({
          id: candidate.id,
          submissionId: candidate.submissionId,
          eventType: candidate.eventType,
          attempts: candidate.attempts,
          claimToken,
        });
      } catch {
        logEvent("error", "outbox.candidate_failed", {
          eventId: candidate.id,
          submissionId: candidate.submissionId,
          jobId: candidate.submissionId,
          attempt: candidate.attempts + 1,
        });
      }
    }
  }

  function start(): void {
    if (pollingInterval || stopping) {
      return;
    }

    logEvent("info", "outbox.started");

    const poll = () => {
      if (stopping || activePass) {
        return;
      }

      const pass = runPass()
        .catch(() => {
          logEvent("error", "outbox.pass_failed");
        })
        .finally(() => {
          if (activePass === pass) {
            activePass = undefined;
          }
        });

      activePass = pass;
    };

    // Process existing events immediately, then poll periodically.
    poll();

    pollingInterval = setInterval(poll, POLL_INTERVAL_MS);
  }

  async function stop(): Promise<void> {
    stopping = true;

    if (pollingInterval) {
      clearInterval(pollingInterval);
      pollingInterval = undefined;
    }

    if (activePass) {
      await activePass;
    }

    logEvent("info", "outbox.stopped");
  }

  return { start, stop, runPass };
}
