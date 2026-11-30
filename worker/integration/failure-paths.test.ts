import { expect, test } from "bun:test";
import { Queue, Worker } from "bullmq";
import Redis from "ioredis";
import { createOutboxDispatcher } from "../dispatchers/outbox-dispatcher";
import { runPythonTestCase } from "../execution/python-runner";
import type { DockerRunResult } from "../execution/docker-runner";
import { createSubmissionProcessor, type SubmissionJobData } from "../processors/submission-processor";
import { withSubmissionFixture } from "./submission-fixture";

const failureTest = process.env.TEST_DATABASE_URL && process.env.RCE_TEST_FAILURE_PATHS === "1"
  ? test : test.skip;

function freePort(): number {
  const listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  });
  const port = listener.port;
  listener.stop(true);
  return port;
}

function connectRedis(port: number, options: { publisher?: boolean; retry?: boolean } = {}) {
  const client = new Redis({
    host: "127.0.0.1",
    port,
    maxRetriesPerRequest: options.publisher ? 1 : null,
    enableOfflineQueue: !options.publisher,
    connectTimeout: 1_000,
    retryStrategy: options.retry ? () => 100 : () => null,
  });
  client.on("error", () => {});
  return client;
}

failureTest("outbox recovers from a Redis outage and BullMQ retries a Docker startup failure", async () => {
  if (
    !/^unix:\/\/\/tmp\/rce-test-unavailable-[0-9a-f]{12}\.sock$/.test(process.env.DOCKER_HOST ?? "") ||
    process.env.DOCKER_CONTEXT
  ) {
    throw new Error("Use the isolated failure test launcher");
  }

  await withSubmissionFixture(async (prisma, _second, data) => {
    const event = await prisma.outboxEvent.create({ data: { submissionId: data.submissionId } });
    const port = freePort();
    const queueName = `submission-${data.submissionId}`;
    const unavailable = connectRedis(port, { publisher: true });
    const unavailableQueue = new Queue<SubmissionJobData>(queueName, { connection: unavailable });
    unavailableQueue.on("error", () => {});
    try {
      await createOutboxDispatcher(prisma, unavailableQueue).runPass();
    } finally {
      await unavailableQueue.close();
      unavailable.disconnect();
    }

    const retry = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(retry.status).toBe("PENDING");
    expect(retry.attempts).toBe(1);
    expect(retry.lastError).toBeTruthy();
    expect(retry.claimToken).toBeNull();
    expect(retry.publishedAt).toBeNull();

    const server = Bun.spawn(
      ["redis-server", "--bind", "127.0.0.1", "--port", String(port), "--save", "", "--appendonly", "no"],
      { stdout: "ignore", stderr: "ignore" },
    );
    const publisher = connectRedis(port, { publisher: true, retry: true });
    const consumer = connectRedis(port, { retry: true });
    const queue = new Queue<SubmissionJobData>(queueName, { connection: publisher });
    queue.on("error", () => {});
    let worker: Worker<SubmissionJobData> | undefined;
    let runnerCalls = 0;
    let firstRunnerFailed = false;
    try {
      // Wait for both Redis startup and the actual database retry deadline.
      let ready = false;
      for (let attempt = 0; attempt < 50 && server.exitCode === null; attempt++) {
        if (publisher.status === "ready") {
          ready = true;
          break;
        }
        await Bun.sleep(50);
      }
      expect(ready).toBeTrue();
      await Bun.sleep(Math.max(0, retry.nextAttemptAt.getTime() - Date.now()) + 20);
      await createOutboxDispatcher(prisma, queue).runPass();
      const published = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
      expect(published.status).toBe("PUBLISHED");
      expect(published.attempts).toBe(1);
      expect(published.lastError).toBeNull();
      expect(await queue.getJobState(data.submissionId)).toBe("waiting");

      const completed = Promise.withResolvers<void>();
      const processor = createSubmissionProcessor(prisma, {
        async runPythonTestCase(input) {
          runnerCalls++;
          if (runnerCalls === 1) {
            try {
              return await runPythonTestCase(input);
            } catch (error) {
              firstRunnerFailed = true;
              throw error;
            }
          }
          return {
            exitCode: 0, stdout: "ok", stderr: "",
            timedOut: false, outputLimitExceeded: false, memoryLimitExceeded: false,
          } as DockerRunResult;
        },
        async runJavaScriptTestCase() { throw new Error("Unexpected JavaScript runner"); },
        async runCppSubmission() { throw new Error("Unexpected C++ runner"); },
      });
      worker = new Worker(queueName, processor, { connection: consumer, autorun: false });
      worker.on("completed", () => completed.resolve());
      worker.on("error", () => {});
      void worker.run().catch(completed.reject);
      await Promise.race([
        completed.promise,
        Bun.sleep(12_000).then(() => { throw new Error("BullMQ job did not complete on retry"); }),
      ]);

      expect(firstRunnerFailed).toBeTrue();
      expect(runnerCalls).toBe(2);
      const submission = await prisma.submission.findUniqueOrThrow({ where: { id: data.submissionId } });
      expect(submission.status).toBe("ACCEPTED");
      expect(submission.executionToken).toBeNull();
      expect((await queue.getJob(data.submissionId))?.attemptsMade).toBe(2);
    } finally {
      try {
        await worker?.close();
        await queue.close();
      } finally {
        publisher.disconnect();
        consumer.disconnect();
        server.kill();
        await server.exited;
      }
    }
  });
}, 25_000);
