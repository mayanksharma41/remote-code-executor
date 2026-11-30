
import { DelayedError, UnrecoverableError, type Job } from "bullmq";
import type { PrismaClient } from "../../backend/generated/prisma/client";
import { runPythonTestCase } from "../execution/python-runner";
import { runJavaScriptTestCase } from "../execution/js-runner";
import { runCppSubmission } from "../execution/cpp-runner";
import { logEvent } from "../logging";
import type { DockerRunResult } from "../execution/docker-runner";

export interface SubmissionJobData {
  submissionId: string;
  problemId: string;
  code: string;
  language: string;
}

type FinalVerdict =
  | "ACCEPTED"
  | "WRONG_ANSWER"
  | "TIME_LIMIT_EXCEEDED"
  | "MEMORY_LIMIT_EXCEEDED"
  | "OUTPUT_LIMIT_EXCEEDED"
  | "COMPILATION_ERROR"
  | "RUNTIME_ERROR"
  | "SYSTEM_ERROR";

const FINAL_STATUSES = new Set<string>([
  "ACCEPTED",
  "WRONG_ANSWER",
  "TIME_LIMIT_EXCEEDED",
  "MEMORY_LIMIT_EXCEEDED",
  "OUTPUT_LIMIT_EXCEEDED",
  "COMPILATION_ERROR",
  "RUNTIME_ERROR",
  "SYSTEM_ERROR",
]);

const MAX_OUTPUT_BYTES = 64 * 1024;

function normalizeOutput(output: string): string {
  return output
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

function isSyntaxError(stderr: string): boolean {
  return /\b(?:SyntaxError|IndentationError|TabError):/.test(
    stderr,
  );
}

function isDockerInfrastructureFailure(
  result: DockerRunResult,
): boolean {
  const patterns = [
    /cannot connect to the docker daemon/i,
    /failed to connect to the docker api/i,
    /error during connect/i,
    /error response from daemon/i,
    /failed to create shim task/i,
    /invalid mount config/i,
    /mounts denied/i,
    /pull access denied/i,
    /unable to find image/i,
    /dial unix .*docker\.sock/i,
    /is the docker daemon running/i,
  ];

  return patterns.some((pattern) => pattern.test(result.stderr));
}

const LEASE_MS = 60_000;
const HEARTBEAT_MS = 10_000;

class ExecutionLeaseLost extends Error {}

function throwIfInfrastructureFailure(
  result: DockerRunResult,
  submissionId: string,
): void {
  if (isDockerInfrastructureFailure(result)) {
    throw new Error(
      `Docker infrastructure failure while executing submission ${submissionId}`,
    );
  }
}

export function createSubmissionProcessor(
  prisma: PrismaClient,
  runners = { runPythonTestCase, runJavaScriptTestCase, runCppSubmission },
) {
  return async (job: Job<SubmissionJobData>, jobToken?: string): Promise<string> => {
    const { submissionId } = job.data;

    const context = { submissionId, jobId: job.id, attempt: job.attemptsMade + 1 };
    logEvent("info", "submission.received", context);

    // Load the authoritative submission from PostgreSQL.
    const submission = await prisma.submission.findUnique({
      where: { id: submissionId },
      select: {
        status: true,
        problemId: true,
        code: true,
        language: true,
      },
    });

    if (!submission) {
      throw new UnrecoverableError(
        `Submission ${submissionId} was not found`,
      );
    }

    if (FINAL_STATUSES.has(submission.status)) {
      logEvent("info", "submission.already_final", { ...context, status: submission.status });

      return `Submission already finalized: ${submission.status}`;
    }

    const executionToken = crypto.randomUUID();
    const now = new Date();
    const claim = await prisma.submission.updateMany({
      where: {
        id: submissionId,
        OR: [
          { status: "PENDING" },
          { status: "PROCESSING", executionLeaseExpiresAt: null },
          { status: "PROCESSING", executionLeaseExpiresAt: { lte: now } },
        ],
      },
      data: {
        status: "PROCESSING",
        executionToken,
        executionLeaseExpiresAt: new Date(now.getTime() + LEASE_MS),
      },
    });

    async function delayJob(until: number): Promise<never> {
      if (!jobToken) throw new Error("BullMQ job lock token is missing");
      await job.moveToDelayed(Math.max(Date.now() + 250, until), jobToken);
      throw new DelayedError();
    }

    if (claim.count !== 1) {
      const latest = await prisma.submission.findUnique({
        where: { id: submissionId },
        select: { status: true, executionLeaseExpiresAt: true },
      });
      if (!latest) throw new UnrecoverableError(`Submission ${submissionId} was not found`);
      if (FINAL_STATUSES.has(latest.status)) {
        logEvent("info", "submission.already_final", { ...context, status: latest.status });
        return `Submission already finalized: ${latest.status}`;
      }
      logEvent("info", "submission.claim_contended", context);
      return delayJob(latest.executionLeaseExpiresAt?.getTime() ?? Date.now());
    }

    const claimContext = { ...context, executionTokenPrefix: executionToken.slice(0, 8) };
    logEvent("info", "submission.claimed", claimContext);

    function ownedClaim() {
      return {
        id: submissionId,
        status: "PROCESSING" as const,
        executionToken,
        executionLeaseExpiresAt: { gt: new Date() },
      };
    }

    const clearedClaim = { executionToken: null, executionLeaseExpiresAt: null };
    let leaseUntil = now.getTime() + LEASE_MS;
    let leaseLost = false;
    let renewal: Promise<void> | undefined;
    function checkLease() {
      if (leaseLost || Date.now() >= leaseUntil) {
        throw new ExecutionLeaseLost(`Execution lease lost for ${submissionId}`);
      }
    }

    const heartbeat = setInterval(() => {
      if (renewal || leaseLost) return;
      const newExpiry = Date.now() + LEASE_MS;
      renewal = prisma.submission.updateMany({
        where: ownedClaim(),
        data: { executionLeaseExpiresAt: new Date(newExpiry) },
      }).then(({ count }) => {
        if (count === 1) leaseUntil = newExpiry;
        else leaseLost = true;
      }).catch(() => {
        leaseLost = true;
        logEvent("warn", "submission.lease_renewal_failed", claimContext);
      }).finally(() => {
        renewal = undefined;
      });
    }, HEARTBEAT_MS);

    async function finishSubmission(verdict: FinalVerdict, reason: string) {
      const result = await prisma.submission.updateMany({
        where: ownedClaim(),
        data: { status: verdict, ...clearedClaim },
      });
      if (result.count !== 1) throw new ExecutionLeaseLost();
      logEvent("info", "submission.finalized", { ...claimContext, verdict, reason });
      return `${verdict}: ${reason}`;
    }

    try {
      return await execute(submission);
    } catch (error) {
      if (error instanceof ExecutionLeaseLost) {
        logEvent("warn", "submission.ownership_recheck_scheduled", claimContext);
        return delayJob(leaseUntil);
      }
      const terminal = error instanceof UnrecoverableError ||
        job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      const result = await prisma.submission.updateMany({
        where: ownedClaim(),
        data: { status: terminal ? "SYSTEM_ERROR" : "PENDING", ...clearedClaim },
      });
      if (result.count !== 1) {
        logEvent("warn", "submission.ownership_recheck_scheduled", claimContext);
        return delayJob(leaseUntil);
      }
      if (terminal) {
        logEvent("error", "submission.finalized", { ...claimContext, verdict: "SYSTEM_ERROR" });
      } else {
        logEvent("warn", "submission.claim_released", claimContext);
      }
      throw error;
    } finally {
      clearInterval(heartbeat);
    }

    async function execute(current: NonNullable<typeof submission>): Promise<string> {
      if (
        job.data.problemId !== current.problemId ||
        job.data.language.toUpperCase() !== current.language
      ) {
        logEvent("warn", "submission.queue_metadata_mismatch", claimContext);
      }

      const language = current.language;

      if (
        language !== "PYTHON" &&
        language !== "JAVASCRIPT" &&
        language !== "CPP"
      ) {
        return finishSubmission(
          "SYSTEM_ERROR",
          `No execution adapter is implemented for ${language}`,
        );
      }

      const problem = await prisma.problem.findUnique({
        where: { id: current.problemId },
        select: {
          id: true,
          title: true,
          timeLimitMs: true,
          memoryLimitMb: true,
          testCases: {
            orderBy: { position: "asc" },
            select: {
              id: true,
              input: true,
              expectedOutput: true,
              isHidden: true,
              position: true,
            },
          },
        },
      });

      if (!problem) {
        throw new UnrecoverableError(
          `Problem ${current.problemId} was not found`,
        );
      }

      if (problem.testCases.length === 0) {
        throw new UnrecoverableError(
          `Problem ${problem.id} has no test cases`,
        );
      }

      const publicCount = problem.testCases.filter(
        (testCase) => !testCase.isHidden,
      ).length;

      logEvent("info", "submission.problem_loaded", {
        ...claimContext,
        problemId: problem.id,
        language,
        timeLimitMs: problem.timeLimitMs,
        memoryLimitMb: problem.memoryLimitMb,
        publicTestCases: publicCount,
        hiddenTestCases: problem.testCases.length - publicCount,
      });

      // C++ has a separate compilation phase. Compile only once before
      // entering the common testcase evaluation loop.
      let cppResults: DockerRunResult[] | undefined;

      if (language === "CPP") {
        checkLease();
        const cppSubmission = await runners.runCppSubmission({
          sourceCode: current.code,
          testCases: problem.testCases.map((testCase, index) => ({
            input: testCase.input,
            position: index,
          })),
          timeoutMs: problem.timeLimitMs,
          memoryLimitMb: problem.memoryLimitMb,
          maxOutputBytes: MAX_OUTPUT_BYTES,
        });

        const compilation = cppSubmission.compilation;

        throwIfInfrastructureFailure(compilation, submissionId);

        if (compilation.timedOut) {
          return finishSubmission(
            "TIME_LIMIT_EXCEEDED",
            "C++ compilation exceeded its time limit",
          );
        }

        if (compilation.outputLimitExceeded) {
          return finishSubmission(
            "OUTPUT_LIMIT_EXCEEDED",
            "Compiler output exceeded the output limit",
          );
        }

        if (compilation.memoryLimitExceeded) {
          return finishSubmission(
            "MEMORY_LIMIT_EXCEEDED",
            "C++ compilation exceeded its memory limit",
          );
        }

        if (compilation.exitCode !== 0) {
          return finishSubmission(
            "COMPILATION_ERROR",
            "C++ compilation failed",
          );
        }

        cppResults = cppSubmission.testCases.map(
          (entry) => entry.result,
        );
      }

      // Python and JavaScript execute each testcase here; C++ reuses
      // the binary compiled above and runs it in fresh containers.
      for (const [index, testCase] of problem.testCases.entries()) {
        checkLease();
        let result: DockerRunResult;

        if (language === "PYTHON") {
          result = await runners.runPythonTestCase({
            sourceCode: current.code,
            input: testCase.input,
            timeoutMs: problem.timeLimitMs,
            memoryLimitMb: problem.memoryLimitMb,
            maxOutputBytes: MAX_OUTPUT_BYTES,
          });
        } else if (language === "JAVASCRIPT") {
          result = await runners.runJavaScriptTestCase({
            sourceCode: current.code,
            input: testCase.input,
            timeoutMs: problem.timeLimitMs,
            memoryLimitMb: problem.memoryLimitMb,
            maxOutputBytes: MAX_OUTPUT_BYTES,
          });
        } else {
          const cppResult = cppResults?.[index];

          if (!cppResult) {
            throw new Error(
              `C++ runner returned no result for testcase ${index}`,
            );
          }

          result = cppResult;
        }

        // Infrastructure failures must reach BullMQ's retry logic,
        // not be classified as errors caused by the submitted program.
        throwIfInfrastructureFailure(result, submissionId);

        if (result.timedOut) {
          return finishSubmission(
            "TIME_LIMIT_EXCEEDED",
            "Execution exceeded the time limit",
          );
        }

        if (result.outputLimitExceeded) {
          return finishSubmission(
            "OUTPUT_LIMIT_EXCEEDED",
            "Execution exceeded the output limit",
          );
        }

        if (result.memoryLimitExceeded) {
          return finishSubmission(
            "MEMORY_LIMIT_EXCEEDED",
            "Execution exceeded the memory limit",
          );
        }

        if (result.exitCode !== 0) {
          return finishSubmission(
            "RUNTIME_ERROR",
            "Program exited unsuccessfully",
          );
        }

        const actualOutput = normalizeOutput(result.stdout);
        const expectedOutput = normalizeOutput(
          testCase.expectedOutput,
        );

        if (actualOutput !== expectedOutput) {
          return finishSubmission(
            "WRONG_ANSWER",
            "Output did not match the expected result",
          );
        }
      }

      return finishSubmission(
        "ACCEPTED",
        `All ${problem.testCases.length} test cases passed`,
      );
    }
  };
}
