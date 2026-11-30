import { expect, test } from "bun:test";
import { once } from "node:events";
import { PrismaPg } from "@prisma/adapter-pg";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { createApp, type SubmissionDatabase } from "./app";
import { createAccessTokenVerifier } from "./auth";
import { PrismaClient, type Prisma } from "./generated/prisma/client";
import { getTestDatabaseUrl } from "../worker/integration/test-database";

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
  status: "PENDING",
  language: "PYTHON",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
};

async function withApi(database: SubmissionDatabase, run: (url: string) => Promise<void>) {
  const server = createApp(database, verifyOwner).listen(0, "127.0.0.1");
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

function fakeDatabase({ failOutbox = false, problemExists = true } = {}) {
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
        return where.id === submission.id && where.userId === ownerId ? submission : null;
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

test("GET returns the current public submission fields", async () => {
  await withApi(fakeDatabase().database, async (url) => {
    const response = await fetch(`${url}/${submission.id}`, { headers: ownerHeaders });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      submissionId: submission.id,
      status: "PENDING",
      language: "PYTHON",
      createdAt: submission.createdAt.toISOString(),
    });
  });
});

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
    { id: "a", title: "First" },
    { id: "b", title: "Second" },
    { id: "c", title: "Third" },
  ];
  const database = {
    problem: {
      async findMany(query: Prisma.ProblemFindManyArgs) {
        expect(query.select).toEqual({ id: true, title: true });
        expect(query.orderBy).toEqual({ id: "asc" });
        const { skip = 0, take = 0 } = query;
        return problems.slice(skip, skip + take);
      },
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
      expect(await response.json()).toEqual({ problems: expectedProblems, nextOffset });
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
          problems: [{ id: problemId, title: "Test problem" }],
          nextOffset: null,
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
        const missingToken = await signToken(crypto.randomUUID());
        const missingUserId = await verifyOwner(missingToken);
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
        expect((await fetch(ownedUrl, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
        expect((await fetch(ownedUrl, { headers: { authorization: `Bearer ${missingToken}` } })).status).toBe(404);
      });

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
      });
      expect(outboxErrorCode).toBe("P2003");
      expect(await prisma.submission.count({ where: { userId: failingUserId } })).toBe(0);
    } finally {
      await prisma.$disconnect();
    }
  },
);
