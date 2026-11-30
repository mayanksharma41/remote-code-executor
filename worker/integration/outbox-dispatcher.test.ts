import { expect, test } from "bun:test";
import type { Queue } from "bullmq";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../backend/generated/prisma/client";
import { createOutboxDispatcher } from "../dispatchers/outbox-dispatcher";
import type { SubmissionJobData } from "../processors/submission-processor";
import { getTestDatabaseUrl } from "./test-database";

const integrationTest = process.env.TEST_DATABASE_URL === undefined ? test.skip : test;

integrationTest("competing dispatchers publish each eligible event once", async () => {
  const url = getTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  const connect = () => new PrismaClient({
    adapter: new PrismaPg({ connectionString: url.href, connectionTimeoutMillis: 3000 }),
  });
  const first = connect();
  const second = connect();
  const prefix = `rce-test-${crypto.randomUUID()}`;
  const ids = [`${prefix}-pending`, `${prefix}-expired`];
  let verified = false;

  try {
    const [identity] = await first.$queryRaw<{ database: string; cluster: string }[]>`
      SELECT current_database() AS database, current_setting('cluster_name') AS cluster
    `;
    const database = url.pathname.slice(1);
    if (identity?.database !== database || identity.cluster !== database) {
      throw new Error("Disposable test cluster identity did not match");
    }
    verified = true;
    for (const [index, id] of ids.entries()) {
      await first.submission.create({
        data: {
          id, userId: prefix, problemId: prefix, code: "", language: "PYTHON",
          outboxEvents: {
            create: index === 0 ? { id } : {
              id,
              status: "PROCESSING",
              claimedAt: new Date(0),
              claimToken: "expired-owner",
            },
          },
        },
      });
    }

    const publishes: string[] = [];
    const queue = {
      async add(_name: string, data: SubmissionJobData) {
        publishes.push(data.submissionId);
      },
    } as unknown as Pick<Queue<SubmissionJobData>, "add">;

    await Promise.all([
      createOutboxDispatcher(first, queue).runPass(),
      createOutboxDispatcher(second, queue).runPass(),
    ]);

    expect(publishes.sort()).toEqual([...ids].sort());
    const events = await first.outboxEvent.findMany({ where: { id: { in: ids } } });
    expect(events).toHaveLength(ids.length);
    for (const event of events) {
      expect(event.status).toBe("PUBLISHED");
      expect(event.claimToken).toBeNull();
      expect(event.publishedAt).toBeInstanceOf(Date);
    }
    // Replace the token after the dispatcher reaches Redis, before its write.
    for (const [index, id] of ids.entries()) {
      await first.outboxEvent.update({
        where: { id },
        data: { status: "PENDING", publishedAt: null, nextAttemptAt: new Date(0) },
      });
      const supersedingQueue = {
        async add() {
          await second.outboxEvent.update({
            where: { id },
            data: { claimToken: "new-owner", claimedAt: new Date() },
          });
          if (index === 1) throw new Error("Simulated queue failure");
        },
      } as unknown as Pick<Queue<SubmissionJobData>, "add">;
      await createOutboxDispatcher(first, supersedingQueue).runPass();
      const event = await first.outboxEvent.findUniqueOrThrow({ where: { id } });
      expect(event.status).toBe("PROCESSING");
      expect(event.claimToken).toBe("new-owner");
      expect(event.publishedAt).toBeNull();
      expect(event.attempts).toBe(0);
    }
  } finally {
    try {
      if (verified) {
        await first.submission.deleteMany({ where: { userId: prefix, id: { in: ids } } });
      }
    } finally {
      await Promise.all([first.$disconnect(), second.$disconnect()]);
    }
  }
}, 15_000);
