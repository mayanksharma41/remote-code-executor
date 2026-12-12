import { expect, test } from "bun:test";
import { once } from "node:events";
import { PrismaPg } from "@prisma/adapter-pg";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { createApp, type SubmissionDatabase } from "./app";
import { createAccessTokenVerifier, parseSubmissionAllowlist } from "./auth";
import { PrismaClient, type Prisma } from "./generated/prisma/client";
import type { SubmissionStatus } from "./generated/prisma/enums";
import { problems as seededProblems } from "./prisma/problems";
import { seedProblems } from "./prisma/seed";
import { getTestDatabaseUrl } from "../worker/integration/test-database";
// Use the worker's installed BullMQ version for both ends of the test queue.
import { Queue, Worker } from "../worker/node_modules/bullmq";
import Redis from "../worker/node_modules/ioredis";
import { createOutboxDispatcher } from "../worker/dispatchers/outbox-dispatcher";
import {
  createSubmissionProcessor,
  type SubmissionJobData,
} from "../worker/processors/submission-processor";

const payload = {
  problemId: "two-sum",
  code: "print(42)",
  language: "python",
};

const issuer = "https://judge-test.example/";
const audience = "https://judge-api.example/";
const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });
const verifyOwner = createAccessTokenVerifier(issuer, audience, keys);

function signToken(subject: string, options: { audience?: string; issuer?: string; expires?: number } = {}) {
  return new SignJWT({})
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(subject)
    .setIssuer(options.issuer ?? issuer)
    .setAudience(options.audience ?? audience)
    .setExpirationTime(options.expires ?? "5m")
    .sign(privateKey);
}

const ownerToken = await signToken("test-user");
const ownerId = `oidc:${JSON.stringify([issuer, "test-user"])}`;
const ownerHeaders = { authorization: `Bearer ${ownerToken}` };

const submission = {
  id: "ee89103f-5084-4e5e-babc-67e713f9f930",
  problemId: payload.problemId,
  status: "PENDING",
  code: payload.code,
  language: "PYTHON",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
};

async function withApi(
  database: SubmissionDatabase,
  run: (url: string) => Promise<void>,
  allowlist = new Set([ownerId]),
) {
  const server = createApp(database, verifyOwner, allowlist).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server has no TCP address");
    await run(`http://127.0.0.1:${address.port}/api/submission`);
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    }
  }
}

function submit(url: string, body: object = payload, token = ownerToken) {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

test("missing and empty allowlists deny execution before any database operation", async () => {
  const database = {} as SubmissionDatabase;
  for (const value of [undefined, "", " ,  "]) {
    await withApi(database, async (url) => {
      const access = await fetch(new URL("/api/me", url), { headers: ownerHeaders });
      expect(access.status).toBe(200);
      expect(await access.json()).toEqual({ canSubmit: false });
      const denied = await submit(url);
      expect(denied.status).toBe(403);
      expect(await denied.json()).toMatchObject({ code: "SUBMISSION_ACCESS_REQUIRED" });
    }, parseSubmissionAllowlist(value, issuer));
  }
});

test("permission lookup and submission agree and keep authentication separate", async () => {
  const { database, writes } = fakeDatabase();
  const other = await signToken("not-invited");
  const canonicalEntry = `oidc:${JSON.stringify([issuer, "canonical-user"])}`;
  const allowlist = parseSubmissionAllowlist(` ${canonicalEntry}, test-user `, issuer);
  expect(allowlist).toEqual(new Set([canonicalEntry, ownerId]));
  await withApi(database, async (url) => {
    const me = new URL("/api/me", url);
    for (const headers of [new Headers(), new Headers({ authorization: "Bearer invalid" })]) {
      const unauthenticated = await fetch(me, { headers });
      expect(unauthenticated.status).toBe(401);
    }
    const denied = await fetch(me, { headers: { authorization: `Bearer ${other}` } });
    expect(await denied.json()).toEqual({ canSubmit: false });
    expect((await submit(url, { ...payload, userId: ownerId }, other)).status).toBe(403);
    expect(writes).toEqual([]);
    const allowed = await fetch(me, { headers: ownerHeaders });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("cache-control")).toBe("private, no-store");
    expect(await allowed.json()).toEqual({ canSubmit: true });
    expect((await submit(url)).status).toBe(202);
    expect(writes).toHaveLength(2);
  }, allowlist);
});

function fakeDatabase({
  failOutbox = false,
  problemExists = true,
  status = "PENDING",
}: { failOutbox?: boolean; problemExists?: boolean; status?: SubmissionStatus } = {}) {
  const writes: unknown[] = [];
  const database = {
    async $transaction(run: (tx: Prisma.TransactionClient) => Promise<unknown>) {
      return run({
        problem: {
          async findUnique() {
            return problemExists ? { id: payload.problemId } : null;
          },
        },
        submission: {
          async create({ data }: { data: unknown }) {
            writes.push(data);
            return submission;
          },
        },
        outboxEvent: {
          async create({ data }: { data: unknown }) {
            writes.push(data);
            if (failOutbox) throw new Error("Simulated outbox failure");
          },
        },
      } as unknown as Prisma.TransactionClient);
    },
    submission: {
      async findUnique({ where }: { where: { id: string; userId: string } }) {
        return where.id === submission.id && where.userId === ownerId ? { ...submission, status } : null;
      },
    },
  } as unknown as SubmissionDatabase;
  return { database, writes };
}

test("POST returns 202 and creates the submission and outbox event in the transaction", async () => {
  const { database, writes } = fakeDatabase();
  await withApi(database, async (url) => {
    const response = await submit(url, { ...payload, userId: "spoofed-user" });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      message: "Submission received and queued for dispatch",
      submissionId: submission.id,
      status: "PENDING",
    });
    expect(writes).toEqual([
      { ...payload, userId: ownerId, language: "PYTHON", status: "PENDING" },
      { submissionId: submission.id, eventType: "SUBMISSION_CREATED", status: "PENDING" },
    ]);
  });
});

test("POST rejects invalid required fields or an unsupported language before writing", async () => {
  const { database, writes } = fakeDatabase();
  await withApi(database, async (url) => {
    for (const [body, error] of [
      [{ ...payload, code: " " }, "Missing or invalid required fields"],
      [{ ...payload, language: "ruby" }, "Unsupported programming language"],
      [{ ...payload, problemId: {} }, "Missing or invalid required fields"],
      [{ ...payload, language: [] }, "Missing or invalid required fields"],
      [{ ...payload, language: "  " }, "Missing or invalid required fields"],
      [{ ...payload, problemId: "  " }, "Missing or invalid required fields"],
    ] as const) {
      const response = await submit(url, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error });
    }
    expect(writes).toHaveLength(0);
  });
});

test("POST returns 404 and performs no writes for an unknown problem", async () => {
  const { database, writes } = fakeDatabase({ problemExists: false });
  await withApi(database, async (url) => {
    const response = await submit(url, { ...payload, problemId: "missing" });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Problem not found" });
    expect(writes).toHaveLength(0);
  });
});

test("POST accepts supported languages regardless of case and preserves code", async () => {
  const { database, writes } = fakeDatabase();
  await withApi(database, async (url) => {
    for (const language of ["pYtHoN", "jAvAsCrIpT", "cPp"]) {
      const code = "  print(42)\n";
      const response = await submit(url, { ...payload, language, code });
      expect(response.status).toBe(202);
      expect(writes[writes.length - 2]).toMatchObject({
        code,
        language: language.toUpperCase(),
      });
    }
  });
});

const finalByStatus = {
  PENDING: false,
  PROCESSING: false,
  ACCEPTED: true,
  WRONG_ANSWER: true,
  TIME_LIMIT_EXCEEDED: true,
  MEMORY_LIMIT_EXCEEDED: true,
  OUTPUT_LIMIT_EXCEEDED: true,
  COMPILATION_ERROR: true,
  RUNTIME_ERROR: true,
  SYSTEM_ERROR: true,
} satisfies Record<SubmissionStatus, boolean>;

for (const status of Object.keys(finalByStatus) as SubmissionStatus[]) {
  test(`GET returns the result fields for ${status}`, async () => {
    await withApi(fakeDatabase({ status }).database, async (url) => {
      const response = await fetch(`${url}/${submission.id}?view=status`, { headers: ownerHeaders });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        submissionId: submission.id,
        problemId: payload.problemId,
        status,
        isFinal: finalByStatus[status],
        language: "PYTHON",
        createdAt: submission.createdAt.toISOString(),
      });
    });
  });
}

test("GET returns 404 for an unknown submission ID", async () => {
  await withApi(fakeDatabase().database, async (url) => {
    const response = await fetch(`${url}/d91f64f0-cf63-4b76-af8a-656f0c5d729a`, { headers: ownerHeaders });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Submission not found" });
  });
});

test("submission routes reject missing and invalid access tokens", async () => {
  await withApi({} as SubmissionDatabase, async (url) => {
    const tokenWithBadSignature = ownerToken.replace(/\.[^.]+$/, ".AA");
    for (const token of [
      undefined,
      tokenWithBadSignature,
      await signToken("test-user", { expires: 1 }),
      await signToken("test-user", { audience: "other-api" }),
      await signToken("test-user", { issuer: "https://other.example/" }),
      await signToken("service@clients"),
    ]) {
      const headers = token ? { authorization: `Bearer ${token}` } : undefined;
      for (const response of [
        await fetch(url, { method: "POST", headers }),
        await fetch(url, { headers }),
        await fetch(`${url}/${submission.id}`, { headers }),
      ]) {
        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toBe("Bearer");
        expect(await response.json()).toEqual({ error: "Unauthorized" });
      }
    }
  });
});

test("GET returns 404 for another user's submission", async () => {
  await withApi(fakeDatabase().database, async (url) => {
    const otherToken = await signToken("other-user");
    const response = await fetch(`${url}/${submission.id}`, {
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Submission not found" });
  });
});

test("POST returns a generic 500 when the outbox write fails", async () => {
  const { database, writes } = fakeDatabase({ failOutbox: true });
  await withApi(database, async (url) => {
    const response = await submit(url);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
    expect(writes).toHaveLength(2);
  });
});

test("GET /api/problems serves bounded pages ordered by ID", async () => {
  const problems = [
    { id: "a", title: "First", difficulty: null, topics: [] },
    { id: "b", title: "Second", difficulty: null, topics: [] },
    { id: "c", title: "Third", difficulty: null, topics: [] },
  ];
  const database = {
    $transaction(run: (tx: unknown) => Promise<unknown>) { return run(this); },
    problem: {
      async findMany(query: Prisma.ProblemFindManyArgs) {
        expect(query.select).toEqual({ id: true, title: true, difficulty: true, topics: true });
        expect(query.orderBy).toEqual({ id: "asc" });
        const { skip = 0, take = 0 } = query;
        return problems.slice(skip, skip + take);
      },
      async count() { return problems.length; },
    },
  } as unknown as SubmissionDatabase;
  await withApi(database, async (url) => {
    for (const [query, expectedProblems, nextOffset] of [
      ["", problems, null],
      ["?limit=2", problems.slice(0, 2), 2],
      ["?limit=2&offset=2", problems.slice(2), null],
      ["?offset=3", [], null],
    ] as const) {
      const response = await fetch(new URL(`/api/problems${query}`, url));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ problems: expectedProblems, nextOffset, total: problems.length });
    }
  });
});

test("GET /api/problems rejects invalid pagination", async () => {
  const database = {} as SubmissionDatabase;
  await withApi(database, async (url) => {
    for (const query of [
      "limit=0", "limit=101", "limit=1.5", "limit=1&limit=2",
      "offset=-1", "offset=9007199254740991", "offset=abc", "offset=",
    ]) {
      const response = await fetch(new URL(`/api/problems?${query}`, url));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid pagination" });
    }
  });
});

test("GET /api/problems rejects invalid filters", async () => {
  await withApi({} as SubmissionDatabase, async (url) => {
    for (const query of ["difficulty=UNKNOWN", "topic=UNKNOWN", "q=a&q=b", "q=%00", "q=" + "a".repeat(101)]) {
      const response = await fetch(new URL("/api/problems?" + query, url));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid catalog filters" });
    }
  });
});

test("GET /api/problems/:id selects public examples and returns 404 for a missing problem", async () => {
  const details = {
    id: "a",
    title: "First",
    statement: "Solve this problem.",
    timeLimitMs: 1000,
    memoryLimitMb: 128,
  };
  const database = {
    problem: {
      async findUnique(query: Prisma.ProblemFindUniqueArgs) {
        expect(query.select?.testCases).toEqual({
          where: { isHidden: false },
          orderBy: [{ position: "asc" }, { id: "asc" }],
          select: { input: true, expectedOutput: true },
        });
        return query.where.id === details.id ? { ...details, testCases: [] } : null;
      },
    },
  } as unknown as SubmissionDatabase;
  await withApi(database, async (url) => {
    const found = await fetch(new URL("/api/problems/a", url));
    expect(found.status).toBe(200);
    expect(await found.json()).toEqual({ ...details, examples: [] });
    const missing = await fetch(new URL("/api/problems/missing", url));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "Problem not found" });
  });
});

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "PostgreSQL supports public examples, atomic submission writes, and rollback",
  async () => {
    const url = getTestDatabaseUrl(process.env.TEST_DATABASE_URL);
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
    const token = await signToken(crypto.randomUUID());
    const userId = await verifyOwner(token);
    const missingToken = await signToken(crypto.randomUUID());
    const missingUserId = await verifyOwner(missingToken);
    try {
      const [database] = await prisma.$queryRaw<{ name: string; cluster: string }[]>`
        SELECT current_database() AS name, current_setting('cluster_name') AS cluster
      `;
      if (database?.name !== url.pathname.slice(1) || database.cluster !== database.name) {
        throw new Error("Expected this run's disposable PostgreSQL cluster");
      }
      const problemId = `rce-test-${crypto.randomUUID()}`;
      await prisma.problem.create({
        data: {
          id: problemId,
          title: "Test problem",
          statement: "Fixture",
          testCases: {
            create: [
              { position: 3, input: "second", expectedOutput: "2", isHidden: false },
              { position: 2, input: "hidden fixture", expectedOutput: "hidden answer" },
              { position: 1, input: "first", expectedOutput: "1", isHidden: false },
            ],
          },
        },
      });
      await withApi(prisma, async (apiUrl) => {
        const list = await fetch(new URL("/api/problems", apiUrl));
        expect(list.status).toBe(200);
        expect(await list.json()).toEqual({
          problems: [{ id: problemId, title: "Test problem", difficulty: null, topics: [] }],
          nextOffset: null,
          total: 1,
        });
        const detail = await fetch(new URL(`/api/problems/${problemId}`, apiUrl));
        expect(detail.status).toBe(200);
        expect(await detail.json()).toEqual({
          id: problemId,
          title: "Test problem",
          statement: "Fixture",
          timeLimitMs: 2000,
          memoryLimitMb: 256,
          examples: [
            { input: "first", expectedOutput: "1" },
            { input: "second", expectedOutput: "2" },
          ],
        });
        const submissionCount = await prisma.submission.count();
        const outboxCount = await prisma.outboxEvent.count();
        expect((await submit(apiUrl)).status).toBe(403);
        expect(await prisma.submission.count()).toBe(submissionCount);
        expect(await prisma.outboxEvent.count()).toBe(outboxCount);
        const missing = await submit(apiUrl, { ...payload, problemId: crypto.randomUUID() }, missingToken);
        expect(missing.status).toBe(404);
        expect(await prisma.submission.count({ where: { userId: missingUserId } })).toBe(0);
        const response = await submit(apiUrl, { ...payload, problemId }, token);
        expect(response.status).toBe(202);
        const { submissionId } = await response.json() as { submissionId: string };
        const row = await prisma.submission.findUniqueOrThrow({
          where: { id: submissionId },
          include: { outboxEvents: true },
        });
        expect(row.userId).toBe(userId);
        expect(row.outboxEvents).toMatchObject([{ eventType: "SUBMISSION_CREATED", status: "PENDING" }]);
        const ownedUrl = `${apiUrl}/${submissionId}`;
        const headers = { authorization: `Bearer ${token}` };
        const pending = await fetch(ownedUrl, { headers });
        expect(pending.status).toBe(200);
        expect(await pending.json()).toMatchObject({ problemId, status: "PENDING", isFinal: false });
        await prisma.submission.update({
          where: { id: submissionId },
          data: { status: "SYSTEM_ERROR" },
        });
        const finished = await fetch(ownedUrl, { headers });
        expect(finished.status).toBe(200);
        expect(await finished.json()).toMatchObject({ problemId, status: "SYSTEM_ERROR", isFinal: true });
        expect((await fetch(ownedUrl, { headers: { authorization: `Bearer ${missingToken}` } })).status).toBe(404);
      }, new Set([userId, missingUserId]));

      const failingToken = await signToken(crypto.randomUUID());
      const failingUserId = await verifyOwner(failingToken);
      let outboxErrorCode: unknown;
      const failingDatabase = {
        problem: prisma.problem,
        submission: prisma.submission,
        $transaction(run: (tx: Prisma.TransactionClient) => Promise<unknown>) {
          return prisma.$transaction((tx) => run({
            problem: tx.problem,
            submission: tx.submission,
            outboxEvent: {
              async create({ data }: { data: Prisma.OutboxEventUncheckedCreateInput }) {
                try {
                  // A non-existent parent forces the real foreign-key constraint to reject the insert.
                  return await tx.outboxEvent.create({
                    data: { ...data, submissionId: crypto.randomUUID() },
                  });
                } catch (error) {
                  if (error && typeof error === "object" && "code" in error) {
                    outboxErrorCode = error.code;
                  }
                  throw error;
                }
              },
            },
          } as unknown as Prisma.TransactionClient));
        },
      } as SubmissionDatabase;
      await withApi(failingDatabase, async (apiUrl) => {
        const response = await submit(apiUrl, { ...payload, problemId }, failingToken);
        expect(response.status).toBe(500);
        expect(await response.json()).toEqual({ error: "Internal server error" });
      }, new Set([failingUserId]));
      expect(outboxErrorCode).toBe("P2003");
      expect(await prisma.submission.count({ where: { userId: failingUserId } })).toBe(0);
    } finally {
      await prisma.$disconnect();
    }
  },
);

type HistoryPage = {
  submissions: {
    id: string; status: string; problemId: string; problemTitle: string;
    isFinal: boolean; language: string; createdAt: string;
  }[];
  total: number;
  nextOffset: number | null;
};

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "submission history scopes rows and source to their owner, orders ties, and filters before paging",
  async () => {
    const url = getTestDatabaseUrl(process.env.TEST_DATABASE_URL);
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
    try {
      const [database] = await prisma.$queryRaw<{ name: string; cluster: string }[]>`
        SELECT current_database() AS name, current_setting('cluster_name') AS cluster
      `;
      if (database?.name !== url.pathname.slice(1) || database.cluster !== database.name) {
        throw new Error("Expected this run's disposable PostgreSQL cluster");
      }
      const prefix = crypto.randomUUID();
      const problemId = prefix + "-problem";
      const missingProblemId = prefix + "-removed";
      const otherToken = await signToken(prefix);
      const otherUserId = await verifyOwner(otherToken);
      const otherHeaders = { authorization: "Bearer " + otherToken };
      const newer = new Date("2026-02-01T00:00:00Z");
      const older = new Date("2026-01-01T00:00:00Z");
      const code = "<script>private source</script>";
      const tied = prefix + "-b";
      const first = prefix + "-a";
      await prisma.problem.create({ data: { id: problemId, title: "History fixture", statement: "Fixture" } });
      await prisma.submission.createMany({ data: [
        { id: first, userId: ownerId, problemId, code, language: "PYTHON", status: "PENDING", createdAt: newer },
        { id: tied, userId: ownerId, problemId: missingProblemId, code, language: "CPP", status: "ACCEPTED", createdAt: newer },
        { id: prefix + "-other", userId: otherUserId, problemId, code: "other source", language: "CPP", status: "ACCEPTED", createdAt: newer },
        ...Array.from({ length: 50 }, (_, i) => ({
          id: prefix + "-older-" + i, userId: ownerId, problemId, code, language: "CPP" as const,
          status: "ACCEPTED" as const, createdAt: older,
        })),
      ] });

      await withApi(prisma, async (apiUrl) => {
        const list = await fetch(apiUrl + "?userId=" + encodeURIComponent(otherUserId), { headers: ownerHeaders });
        expect(list.status).toBe(200);
        const page = await list.json() as HistoryPage;
        expect(page.total).toBe(52);
        expect(page.nextOffset).toBe(20);
        expect(page.submissions).toHaveLength(20);
        expect(page.submissions.slice(0, 2)).toEqual([
          { id: tied, problemId: missingProblemId, problemTitle: "Unavailable problem", status: "ACCEPTED", isFinal: true, language: "CPP", createdAt: newer.toISOString() },
          { id: first, problemId, problemTitle: "History fixture", status: "PENDING", isFinal: false, language: "PYTHON", createdAt: newer.toISOString() },
        ]);
        expect(page.submissions.every((row: object) => !("code" in row) && !("userId" in row))).toBe(true);
        const clamped = await fetch(apiUrl + "?limit=100&status=ACCEPTED", { headers: ownerHeaders });
        const filtered = await clamped.json() as HistoryPage;
        expect(filtered.total).toBe(51);
        expect(filtered.nextOffset).toBe(50);
        expect(filtered.submissions).toHaveLength(50);
        expect(filtered.submissions.every((row: { status: string }) => row.status === "ACCEPTED")).toBe(true);
        const last = await fetch(apiUrl + "?limit=100&status=ACCEPTED&offset=50", { headers: ownerHeaders });
        const lastPage = await last.json() as HistoryPage;
        expect(lastPage.submissions).toHaveLength(1);
        expect(lastPage.nextOffset).toBeNull();
        const other = await fetch(apiUrl, { headers: otherHeaders });
        expect((await other.json() as HistoryPage).submissions.map((row: { id: string }) => row.id)).toEqual([prefix + "-other"]);
        const detail = await fetch(apiUrl + "/" + first, { headers: ownerHeaders });
        expect(detail.headers.get("cache-control")).toBe("private, no-store");
        expect(await detail.json()).toMatchObject({ submissionId: first, problemId, code, status: "PENDING", isFinal: false });
        for (const id of [first, prefix + "-missing"]) {
          const response = await fetch(apiUrl + "/" + id, { headers: otherHeaders });
          expect(response.status).toBe(404);
          expect(await response.json()).toEqual({ error: "Submission not found" });
        }
        const invalid = await fetch(apiUrl + "?status=invalid", { headers: ownerHeaders });
        expect(invalid.status).toBe(400);
      });
    } finally {
      await prisma.$disconnect();
    }
  },
);

const catalogSolutions = [
  {
    problemId: "maximum-of-an-array",
    correct: "input()\nprint(max(map(int, input().split())))",
    incorrect: "input()\nprint(max(0, *map(int, input().split())))",
  },
  {
    problemId: "count-vowels",
    correct: "print(sum(c in 'aeiou' for c in input().lower()))",
    incorrect: "print(sum(c in 'aeiou' for c in input()))",
  },
  {
    problemId: "balanced-brackets",
    correct: [
      "stack = []",
      "pairs = {')': '(', ']': '[', '}': '{'}",
      "for bracket in input():",
      "    if bracket not in pairs:",
      "        stack.append(bracket)",
      "    elif not stack or stack.pop() != pairs[bracket]:",
      "        print('NO')",
      "        break",
      "else:",
      "    print('NO' if stack else 'YES')",
    ].join("\n"),
    incorrect: "s = input()\nprint('YES' if all(s.count(a) == s.count(b) for a,b in ['()', '[]', '{}']) else 'NO')",
  },
  {
    problemId: "first-occurrence",
    correct: [
      "from bisect import bisect_left",
      "input()",
      "a = list(map(int, input().split()))",
      "target = int(input())",
      "i = bisect_left(a, target)",
      "print(i if i < len(a) and a[i] == target else -1)",
    ].join("\n"),
    incorrect: "input()\na = list(map(int, input().split()))\nt = int(input())\nprint(max((i for i, x in enumerate(a) if x == t), default=-1))",
  },
  {
    problemId: "range-sum-queries",
    correct: [
      "from itertools import accumulate",
      "_, q = map(int, input().split())",
      "prefix = list(accumulate(map(int, input().split()), initial=0))",
      "for _ in range(q):",
      "    l, r = map(int, input().split())",
      "    print(prefix[r] - prefix[l-1])",
    ].join("\n"),
    incorrect: [
      "from itertools import accumulate",
      "_, q = map(int, input().split())",
      "prefix = list(accumulate(map(int, input().split()), initial=0))",
      "for _ in range(q):",
      "    l, r = map(int, input().split())",
      "    print(abs(prefix[r] - prefix[l-1]))",
    ].join("\n"),
  },
];

test.skipIf(!process.env.TEST_DATABASE_URL || process.env.RCE_TEST_BACKEND_E2E !== "1")(
  "the catalog filters seeded problems and the real judge accepts and rejects their solutions",
  async () => {
    const url = getTestDatabaseUrl(process.env.TEST_DATABASE_URL);
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
    try {
      const [database] = await prisma.$queryRaw<{ name: string; cluster: string }[]>`
        SELECT current_database() AS name, current_setting('cluster_name') AS cluster
      `;
      if (database?.name !== url.pathname.slice(1) || database.cluster !== database.name) {
        throw new Error("Expected this run's disposable PostgreSQL cluster");
      }
      const runId = crypto.randomUUID();
      const queueName = `rce-e2e-${runId}`;
      const socket = `/tmp/${queueName}.sock`;
      const redisServer = Bun.spawn([
        "redis-server", "--port", "0", "--unixsocket", socket, "--unixsocketperm", "700",
        "--save", "", "--appendonly", "no",
      ], { stdout: "ignore", stderr: "inherit" });
      const connection = new Redis(socket, {
        maxRetriesPerRequest: null,
        retryStrategy: (attempt) => attempt <= 50 ? 50 : null,
      });
      connection.on("error", () => {});
      const queue = new Queue<SubmissionJobData>(queueName, { connection });
      queue.on("error", () => {});
      let worker: Worker<SubmissionJobData> | undefined;
      try {
        await queue.waitUntilReady();
        await seedProblems(prisma);
        await seedProblems(prisma);
        await withApi(prisma, async (apiUrl) => {
          const problemsUrl = new URL("problems", apiUrl);
          for (const [query, ids, total, nextOffset] of [
            ["?q=mAxImUm", ["maximum-of-an-array"], 1, null],
            ["?q=%25", [], 0, null],
            ["?topic=ARRAYS&limit=2", ["first-occurrence", "maximum-of-an-array"], 4, 2],
            ["?topic=ARRAYS&limit=2&offset=2", ["range-sum-queries", "two-sum"], 4, null],
            ["?difficulty=MEDIUM&topic=ARRAYS", ["range-sum-queries"], 1, null],
            ["?difficulty=MEDIUM&topic=ARRAYS&q=maximum", [], 0, null],
          ] as const) {
            const response = await fetch(problemsUrl.href + query);
            expect(response.status).toBe(200);
            const catalog = await response.json() as { problems: { id: string }[]; total: number; nextOffset: number | null };
            expect(catalog.problems.map(({ id }) => id)).toEqual([...ids]);
            expect(catalog.total).toBe(total);
            expect(catalog.nextOffset).toBe(nextOffset);
          }

          const submissions = new Map<string, { problemId: string; status: SubmissionStatus }>();
          for (const { id, cases, title, statement } of seededProblems) {
            expect(await prisma.testCase.count({ where: { problemId: id } })).toBe(cases.length);
            const details = await fetch(problemsUrl.href + "/" + id);
            expect(details.status).toBe(200);
            expect(await details.json()).toEqual({
              id, title, statement: statement.join("\n\n"),
              timeLimitMs: 2000,
              memoryLimitMb: 256,
              examples: cases.filter((entry) => entry.public)
                .map(({ input, output }) => ({ input, expectedOutput: output })),
            });
          }
          for (const { problemId, correct, incorrect } of catalogSolutions) {
            for (const [code, status] of [[correct, "ACCEPTED"], [incorrect, "WRONG_ANSWER"]] as const) {
              const submitted = await submit(apiUrl, { ...payload, problemId, code });
              expect(submitted.status).toBe(202);
              const { submissionId } = await submitted.json() as { submissionId: string };
              submissions.set(submissionId, { problemId, status });
              const pending = await fetch(apiUrl + "/" + submissionId, { headers: ownerHeaders });
              expect(pending.status).toBe(200);
              expect(await pending.json()).toMatchObject({ status: "PENDING", isFinal: false });
            }
          }
          const dispatcher = createOutboxDispatcher(prisma, queue);
          await dispatcher.runPass();
          // The earlier transaction test can leave one additional pending event in this database.
          await dispatcher.runPass();
          for (const submissionId of submissions.keys()) {
            const job = await queue.getJob(submissionId);
            expect(await job?.getState()).toBe("waiting");
            const published = await prisma.outboxEvent.count({
              where: { submissionId, status: "PUBLISHED" },
            });
            expect(published).toBe(1);
          }

          worker = new Worker(queueName, createSubmissionProcessor(prisma), {
            connection,
          });
          worker.on("error", (error) => console.error("Regression worker error:", error));
          const deadline = Date.now() + 45_000;
          while (submissions.size > 0 && Date.now() < deadline) {
            for (const [submissionId, { problemId, status }] of submissions) {
              const response = await fetch(`${apiUrl}/${submissionId}`, { headers: ownerHeaders });
              expect(response.status).toBe(200);
              const result = await response.json() as { status: SubmissionStatus; isFinal: boolean };
              if (result.isFinal) {
                expect(result).toMatchObject({ submissionId, problemId, status, isFinal: true });
                submissions.delete(submissionId);
              }
            }
            if (submissions.size > 0) await Bun.sleep(100);
          }
          expect(submissions.size).toBe(0);
        });
      } finally {
        try {
          await worker?.close();
          await queue.close();
        } finally {
          connection.disconnect();
          redisServer.kill();
          await redisServer.exited;
        }
      }
    } finally {
      await prisma.$disconnect();
    }
  },
  65_000,
);
