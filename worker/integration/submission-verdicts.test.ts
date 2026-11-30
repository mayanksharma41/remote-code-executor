import { expect, test } from "bun:test";
import type { Job } from "bullmq";
import type { Language, SubmissionStatus } from "../../backend/generated/prisma/enums";
import { createSubmissionProcessor, type SubmissionJobData } from "../processors/submission-processor";
import { withSubmissionFixture } from "./submission-fixture";

const verdictTest = process.env.TEST_DATABASE_URL && process.env.RCE_TEST_DOCKER_VERDICTS === "1"
  ? test : test.skip;

const cases: {
  verdict: SubmissionStatus;
  language: Language;
  code: string;
  timeLimitMs?: number;
  memoryLimitMb?: number;
}[] = [
  { verdict: "ACCEPTED", language: "PYTHON", code: 'print("ok")' },
  { verdict: "WRONG_ANSWER", language: "PYTHON", code: 'print("different")' },
  { verdict: "RUNTIME_ERROR", language: "PYTHON", code: "raise ValueError()" },
  {
    verdict: "TIME_LIMIT_EXCEEDED",
    language: "PYTHON",
    code: "import time\ntime.sleep(3)",
    timeLimitMs: 500,
  },
  {
    verdict: "MEMORY_LIMIT_EXCEEDED",
    language: "PYTHON",
    code: "data = bytearray(96 * 1024 * 1024)\nfor i in range(0, len(data), 4096): data[i] = 1",
    memoryLimitMb: 32,
  },
  {
    verdict: "OUTPUT_LIMIT_EXCEEDED",
    language: "CPP",
    code: "#include <iostream>\nint main() { for (int i = 0; i < 100000; ++i) std::cout.put(120); }",
  },
  {
    verdict: "COMPILATION_ERROR",
    language: "CPP",
    code: "int main() { this is invalid C++; }",
  },
];

for (const fixture of cases) {
  verdictTest(`${fixture.language} persists ${fixture.verdict} with the real runner`, async () => {
    await withSubmissionFixture(async (prisma, _second, data) => {
      const where = { id: data.submissionId };
      await prisma.problem.update({
        where: { id: data.problemId },
        data: {
          timeLimitMs: fixture.timeLimitMs ?? 2_000,
          memoryLimitMb: fixture.memoryLimitMb ?? 256,
        },
      });
      await prisma.submission.update({
        where,
        data: { language: fixture.language, code: fixture.code },
      });
      const job = {
        id: data.submissionId,
        data: { ...data, language: fixture.language },
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as Job<SubmissionJobData>;
      await createSubmissionProcessor(prisma)(job, "verdict-test");
      const row = await prisma.submission.findUniqueOrThrow({ where });
      expect(row.status).toBe(fixture.verdict);
      expect(row.executionToken).toBeNull();
      expect(row.executionLeaseExpiresAt).toBeNull();
    });
  }, 30_000);
}
