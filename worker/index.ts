
import {
  Queue,
  UnrecoverableError,
  Worker,
} from "bullmq";
import dotenv from "dotenv";
import Redis from "ioredis";
import { PrismaClient } from "../backend/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  createSubmissionProcessor,
  type SubmissionJobData,
} from "./processors/submission-processor";
import { createOutboxDispatcher } from "./dispatchers/outbox-dispatcher";
import { logEvent } from "./logging";
import { recoverTerminalOrphans } from "./recovery/orphan-terminal-recovery";

dotenv.config();

const QUEUE_NAME = "submissionQueue";

// ----- Database configuration -----

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is missing from worker/.env");
}

const adapter = new PrismaPg({
  connectionString: databaseUrl,
});

const prisma = new PrismaClient({ adapter });

await prisma.$connect();

logEvent("info", "worker.database_connected");

// ----- Redis configuration -----

const redisHost = process.env.REDIS_HOST || "localhost";
const redisPort = Number(process.env.REDIS_PORT) || 6379;

const redisConnection = new Redis({
  host: redisHost,
  port: redisPort,
  maxRetriesPerRequest: null,
});

redisConnection.on("error", () => {
  logEvent("error", "worker.redis_connection_error");
});

// The execution worker may wait for Redis to reconnect. The outbox publisher
// must fail promptly instead, so it can return the event to PENDING and let
// the database-backed retry policy take over.
const outboxRedisConnection = new Redis({
  host: redisHost,
  port: redisPort,
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  connectTimeout: 2_000,
  commandTimeout: 4_000,
  retryStrategy: (attempt) => Math.min(attempt * 200, 1_000),
});

outboxRedisConnection.on("error", () => {
  logEvent("error", "outbox.redis_connection_error");
});

// ----- BullMQ queue and worker -----

const outboxSubmissionQueue = new Queue<SubmissionJobData>(
  QUEUE_NAME,
  {
    connection: outboxRedisConnection,
  },
);

const worker = new Worker<SubmissionJobData>(
  QUEUE_NAME,
  createSubmissionProcessor(prisma),
  {
    connection: redisConnection,
    concurrency: 1,
  },
);

// ----- Transactional outbox dispatcher -----

const outboxDispatcher = createOutboxDispatcher(
  prisma,
  outboxSubmissionQueue,
);

outboxDispatcher.start();

// ----- Worker event handlers -----

worker.on("completed", (job) => {
  logEvent("info", "job.completed", {
    jobId: job.id,
    submissionId: job.data.submissionId,
    attempt: job.attemptsMade,
  });
});

worker.on("failed", (job, error) => {
  const maxAttempts = job?.opts.attempts ?? 1;
  const unrecoverable = error instanceof UnrecoverableError || error.name === "UnrecoverableError";
  logEvent("error", "job.failed", {
    jobId: job?.id,
    submissionId: job?.data.submissionId,
    attempt: job?.attemptsMade,
    maxAttempts,
    unrecoverable,
    attemptsExhausted: job ? job.attemptsMade >= maxAttempts : undefined,
  });
});

worker.on("error", () => {
  logEvent("error", "worker.queue_error");
});

// ----- Terminal orphan recovery -----

let orphanRecoveryStopped = false;
let orphanRecoveryPass: Promise<void> | undefined;

function startOrphanRecoveryPass(): void {
  if (
    orphanRecoveryStopped ||
    orphanRecoveryPass ||
    outboxRedisConnection.status !== "ready"
  ) return;

  orphanRecoveryPass = recoverTerminalOrphans(
    prisma,
    outboxSubmissionQueue,
    () => orphanRecoveryStopped,
  ).catch(() => {
    logEvent("error", "orphan_recovery.pass_failed");
  }).finally(() => {
    orphanRecoveryPass = undefined;
  });
}

const orphanRecoveryInterval = setInterval(startOrphanRecoveryPass, 15_000);
startOrphanRecoveryPass();

logEvent("info", "worker.started");

// ----- Graceful shutdown -----

let shutdownStarted = false;

async function shutdown(signal: string): Promise<void> {
  if (shutdownStarted) {
    return;
  }

  shutdownStarted = true;
  orphanRecoveryStopped = true;
  clearInterval(orphanRecoveryInterval);

  logEvent("info", "worker.shutdown_started", { signal });

  let shutdownFailed = false;

  // Stop the dispatcher before closing its shared connections.
  try {
    await outboxDispatcher.stop();
  } catch {
    shutdownFailed = true;
    logEvent("error", "worker.shutdown_dispatcher_failed");
  }

  try {
    // Stop accepting new work and wait for active jobs.
    await worker.close();
  } catch {
    shutdownFailed = true;
    logEvent("error", "worker.shutdown_consumer_failed");
  }

  await orphanRecoveryPass;

  try {
    await outboxSubmissionQueue.close();
  } catch {
    shutdownFailed = true;
    logEvent("error", "worker.shutdown_queue_failed");
  }

  // Both shared connections have finished their owners' work. Disconnect
  // directly so shutdown does not queue QUIT during a Redis outage.
  redisConnection.disconnect();
  outboxRedisConnection.disconnect();

  try {
    await prisma.$disconnect();
  } catch {
    shutdownFailed = true;
    logEvent("error", "worker.shutdown_database_failed");
  }

  if (shutdownFailed) {
    process.exitCode = 1;
    logEvent("error", "worker.shutdown_finished_with_errors");
  } else {
    logEvent("info", "worker.shutdown_finished");
  }
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});
