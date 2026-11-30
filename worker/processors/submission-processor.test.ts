import { expect, test } from "bun:test";
import { DelayedError, type Job } from "bullmq";
import type { Prisma } from "../../backend/generated/prisma/client";
import type { PrismaClient } from "../../backend/generated/prisma/client";
import type { DockerRunResult } from "../execution/docker-runner";
import {
  createSubmissionProcessor,
  type SubmissionJobData,
} from "./submission-processor";

function fixture() {
  const row: {
    id: string;
    problemId: string;
    code: string;
    language: string;
    status: string;
    executionToken: string | null;
    executionLeaseExpiresAt: Date | null;
  } = {
    id: "submission",
    problemId: "problem",
    code: "",
    language: "PYTHON",
    status: "PENDING",
    executionToken: null,
    executionLeaseExpiresAt: null,
  };

  const prisma = {
    submission: {
      findUnique: async () => ({ ...row }),
      async updateMany({ where, data }: {
        where: Prisma.SubmissionWhereInput;
        data: Prisma.SubmissionUpdateManyMutationInput;
      }) {
        function matches(filter: Prisma.SubmissionWhereInput): boolean {
          const expiry = filter.executionLeaseExpiresAt;
          const actual = row.executionLeaseExpiresAt;
          if (filter.id !== undefined && filter.id !== row.id) return false;
          if (filter.status !== undefined && filter.status !== row.status) return false;
          if (filter.executionToken !== undefined && filter.executionToken !== row.executionToken) return false;
          if (expiry === null && actual !== null) return false;
          if (expiry && typeof expiry === "object" && !(expiry instanceof Date)) {
            if (expiry.gt instanceof Date && (!actual || actual <= expiry.gt)) return false;
            if (expiry.lte instanceof Date && (!actual || actual > expiry.lte)) return false;
          }
          return !filter.OR || filter.OR.some(matches);
        }
        if (!matches(where)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    problem: {
      findUnique: async () => ({
        id: row.problemId,
        title: "Fixture",
        timeLimitMs: 1000,
        memoryLimitMb: 128,
        testCases: [{ input: "", expectedOutput: "ok", isHidden: false }],
      }),
    },
  } as unknown as PrismaClient;

  let calls = 0;
  const ok = {
    exitCode: 0,
    stdout: "ok",
    stderr: "",
    timedOut: false,
    outputLimitExceeded: false,
    memoryLimitExceeded: false,
  } as DockerRunResult;
  const run = (runner: () => Promise<DockerRunResult> = async () => ok) =>
    createSubmissionProcessor(prisma, {
      async runPythonTestCase() {
        calls++;
        return runner();
      },
      async runJavaScriptTestCase() { throw new Error("Unexpected JavaScript runner"); },
      async runCppSubmission() { throw new Error("Unexpected C++ runner"); },
    });

  function job(attemptsMade = 0) {
    return {
      data: { submissionId: row.id, problemId: row.problemId, language: row.language },
      opts: { attempts: 3 },
      attemptsMade,
      moveToDelayed: async () => undefined,
    } as unknown as Job<SubmissionJobData>;
  }

  return { row, run, job, ok, calls: () => calls };
}

test("two simultaneous jobs enter the runner once", async () => {
  const f = fixture();
  const entered = Promise.withResolvers<void>();
  const result = Promise.withResolvers<DockerRunResult>();
  const process = f.run(async () => {
    entered.resolve();
    return result.promise;
  });
  const first = process(f.job(), "first");
  await entered.promise;
  try {
    await expect(process(f.job(), "second")).rejects.toBeInstanceOf(DelayedError);
    expect(f.calls()).toBe(1);
  } finally {
    result.resolve(f.ok);
    await first;
  }
});

test("a new job reclaims an expired execution lease", async () => {
  const f = fixture();
  Object.assign(f.row, {
    status: "PROCESSING",
    executionToken: "crashed-worker",
    executionLeaseExpiresAt: new Date(0),
  });
  await f.run()(f.job(), "recovery");
  expect(f.row.status).toBe("ACCEPTED");
  expect(f.calls()).toBe(1);
});

test("a stale worker cannot overwrite a newer verdict", async () => {
  const f = fixture();
  const entered = Promise.withResolvers<void>();
  const result = Promise.withResolvers<DockerRunResult>();
  const first = f.run(async () => {
    entered.resolve();
    return result.promise;
  })(f.job(), "first");
  await entered.promise;
  try {
    f.row.executionLeaseExpiresAt = new Date(0);
    await f.run()(f.job(), "second");
  } finally {
    result.resolve({ ...f.ok, stdout: "wrong" });
    await expect(first).rejects.toBeInstanceOf(DelayedError);
  }
  expect(f.row.status).toBe("ACCEPTED");
});

test("a retryable runner failure releases the claim for the next attempt", async () => {
  const f = fixture();
  await expect(f.run(async () => {
    throw new Error("Docker unavailable");
  })(f.job(), "first")).rejects.toThrow("Docker unavailable");
  expect(f.row.status).toBe("PENDING");
  expect(f.row.executionToken).toBeNull();
  await f.run()(f.job(1), "retry");
  expect(f.row.status).toBe("ACCEPTED");
});

test("a final submission skips execution", async () => {
  const f = fixture();
  f.row.status = "ACCEPTED";
  await f.run()(f.job(), "duplicate");
  expect(f.calls()).toBe(0);
});

test("an exhausted owned attempt persists SYSTEM_ERROR", async () => {
  const f = fixture();
  await expect(f.run(async () => {
    throw new Error("Docker unavailable");
  })(f.job(2), "final-attempt")).rejects.toThrow("Docker unavailable");
  expect(f.row.status).toBe("SYSTEM_ERROR");
  expect(f.row.executionToken).toBeNull();
});
