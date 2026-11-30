import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../backend/generated/prisma/client";
import type { SubmissionJobData } from "../processors/submission-processor";
import { getTestDatabaseUrl } from "./test-database";

export async function withSubmissionFixture(
  run: (first: PrismaClient, second: PrismaClient, data: SubmissionJobData) => Promise<void>,
) {
  const url = getTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  const connect = () => new PrismaClient({
    adapter: new PrismaPg({ connectionString: url.href, connectionTimeoutMillis: 3000 }),
  });
  const first = connect();
  const second = connect();
  const id = `rce-test-${crypto.randomUUID()}`;
  const data = { submissionId: id, problemId: id, code: "", language: "PYTHON" };
  let databaseVerified = false;
  try {
    const [identity] = await first.$queryRaw<{ database: string; cluster: string }[]>`
      SELECT current_database() AS database, current_setting('cluster_name') AS cluster
    `;
    const database = url.pathname.slice(1);
    if (identity?.database !== database || identity.cluster !== database) {
      throw new Error("Disposable test cluster identity did not match");
    }
    databaseVerified = true;
    await first.problem.create({
      data: {
        id,
        title: "Concurrency fixture",
        statement: "Fixture",
        testCases: { create: { input: "", expectedOutput: "ok" } },
      },
    });
    await first.submission.create({
      data: { id, problemId: id, userId: id, code: "", language: "PYTHON" },
    });
    await run(first, second, data);
  } finally {
    try {
      if (databaseVerified) {
        await first.submission.deleteMany({ where: { id, userId: id, problemId: id } });
        await first.problem.deleteMany({ where: { id } });
      }
    } finally {
      await Promise.all([first.$disconnect(), second.$disconnect()]);
    }
  }
}

