import { expect, test } from "bun:test";
import { DelayedError, type Job, type Queue } from "bullmq";
import type { DockerRunResult } from "../execution/docker-runner";
import {
  createSubmissionProcessor,
  type SubmissionJobData,
} from "../processors/submission-processor";
import { recoverTerminalOrphans } from "../recovery/orphan-terminal-recovery";
import { withSubmissionFixture } from "./submission-fixture";

const integrationTest = process.env.TEST_DATABASE_URL === undefined ? test.skip : test;

integrationTest("real PostgreSQL grants one concurrent processor claim", async () => {
  await withSubmissionFixture(async (first, second, data) => {
    const entered = Promise.withResolvers<void>();
    const delayed = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let runnerCalls = 0;
    let delayCalls = 0;
    const runners = {
      async runPythonTestCase() {
        runnerCalls++;
        entered.resolve();
        await release.promise;
        return {
          exitCode: 0,
          stdout: "ok",
          stderr: "",
          timedOut: false,
          outputLimitExceeded: false,
          memoryLimitExceeded: false,
        } as DockerRunResult;
      },
      async runJavaScriptTestCase() { throw new Error("Unexpected JavaScript runner"); },
      async runCppSubmission() { throw new Error("Unexpected C++ runner"); },
    };
    function job(): Job<SubmissionJobData> {
      return {
        id: data.submissionId,
        data,
        opts: { attempts: 3 },
        attemptsMade: 0,
        async moveToDelayed() {
          delayCalls++;
          delayed.resolve();
        },
      } as unknown as Job<SubmissionJobData>;
    }
    const attempts = [
      createSubmissionProcessor(first, runners)(job(), "first"),
      createSubmissionProcessor(second, runners)(job(), "second"),
    ].map(async (attempt) => {
      try {
        return await attempt;
      } catch (error) {
        if (error instanceof DelayedError) return "delayed";
        throw error;
      }
    });
    try {
      const signal = await Promise.race([
        Promise.all([entered.promise, delayed.promise]).then(() => "claimed"),
        ...attempts.map((attempt) => attempt.then(async (result) => {
          if (result === "delayed") {
            await entered.promise;
            return "claimed";
          }
          throw new Error("Attempt finished before the winning runner was released");
        })),
        Bun.sleep(5_000).then(() => { throw new Error("Concurrent claim signals timed out"); }),
      ]);
      expect(signal).toBe("claimed");
      expect(runnerCalls).toBe(1);
      expect(delayCalls).toBe(1);
      const row = await first.submission.findUniqueOrThrow({ where: { id: data.submissionId } });
      expect(row.status).toBe("PROCESSING");
      expect(row.executionToken).toBeTruthy();
      expect(row.executionLeaseExpiresAt?.getTime()).toBeGreaterThan(Date.now());
    } finally {
      release.resolve();
      await Promise.allSettled(attempts);
    }
    const outcomes = await Promise.all(attempts);
    expect(outcomes.filter((result) => result === "delayed")).toHaveLength(1);
    expect(outcomes.filter((result) => result.startsWith("ACCEPTED:"))).toHaveLength(1);
    expect(runnerCalls).toBe(1);
  });
}, 15_000);

integrationTest("real PostgreSQL revisits a failed job after the lease expires", async () => {
  await withSubmissionFixture(async (prisma, _second, data) => {
    const where = { id: data.submissionId };
    const job = { id: data.submissionId, data } as Job<SubmissionJobData>;
    let state: Awaited<ReturnType<Queue<SubmissionJobData>["getJobState"]>> = "failed";
    const queue: Pick<Queue<SubmissionJobData>, "getFailed" | "getJobState"> = {
      getFailed: async () => [job],
      getJobState: async () => state,
    };
    await prisma.submission.update({
      where,
      data: {
        status: "PROCESSING",
        executionToken: "orphan",
        executionLeaseExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    await recoverTerminalOrphans(prisma, queue);
    let row = await prisma.submission.findUniqueOrThrow({ where });
    expect(row.status).toBe("PROCESSING");
    expect(row.executionToken).toBe("orphan");

    await prisma.submission.update({
      where,
      data: { executionLeaseExpiresAt: new Date(0) },
    });
    for (const nonterminal of ["delayed", "unknown"] as const) {
      state = nonterminal;
      await recoverTerminalOrphans(prisma, queue);
      row = await prisma.submission.findUniqueOrThrow({ where });
      expect(row.status).toBe("PROCESSING");
      expect(row.executionToken).toBe("orphan");
    }

    state = "failed";
    await recoverTerminalOrphans(prisma, queue);
    row = await prisma.submission.findUniqueOrThrow({ where });
    expect(row.status).toBe("SYSTEM_ERROR");
    expect(row.executionToken).toBeNull();
    expect(row.executionLeaseExpiresAt).toBeNull();

    await prisma.submission.update({ where, data: { status: "ACCEPTED" } });
    await recoverTerminalOrphans(prisma, queue);
    expect((await prisma.submission.findUniqueOrThrow({ where })).status).toBe("ACCEPTED");

    await prisma.submission.update({ where, data: { status: "PENDING" } });
    await recoverTerminalOrphans(prisma, queue);
    expect((await prisma.submission.findUniqueOrThrow({ where })).status).toBe("SYSTEM_ERROR");
  });
}, 15_000);
