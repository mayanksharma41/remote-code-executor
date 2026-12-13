import express, { type Request, type Response } from "express";
import cors from "cors";
import { Prisma, type PrismaClient } from "./generated/prisma/client";
import { ProblemDifficulty, ProblemTopic, SubmissionStatus, type Language } from "./generated/prisma/enums";
import type { VerifySubmissionOwner } from "./auth";

export type SubmissionDatabase = Pick<PrismaClient, "$transaction" | "submission" | "problem">;

function parsePaginationValue(value: unknown, defaultValue: number): number {
  if (value === undefined) return defaultValue;
  return typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : NaN;
}

function isFinal(status: SubmissionStatus) {
  return status !== "PENDING" && status !== "PROCESSING";
}

export function createApp(
  prisma: SubmissionDatabase,
  verifyOwner: VerifySubmissionOwner,
  allowedSubmitters: ReadonlySet<string> = new Set(),
) {
  const app = express();
  const canSubmit = (owner: string) => allowedSubmitters.has(owner);

  app.use(cors());
  app.use(express.json());

  app.get("/api/problems", async (req, res) => {
    const limit = parsePaginationValue(req.query.limit, 20);
    const offset = parsePaginationValue(req.query.offset, 0);
    if (
      !Number.isInteger(limit) || limit < 1 || limit > 100 ||
      !Number.isSafeInteger(offset + limit)
    ) {
      return res.status(400).json({ error: "Invalid pagination" });
    }

    const { q, difficulty, topic } = req.query;
    if (
      (q !== undefined && (typeof q !== "string" || q.length > 100 || q.includes("\0"))) ||
      (difficulty !== undefined && (typeof difficulty !== "string" || !Object.hasOwn(ProblemDifficulty, difficulty))) ||
      (topic !== undefined && (typeof topic !== "string" || !Object.hasOwn(ProblemTopic, topic)))
    ) {
      return res.status(400).json({ error: "Invalid catalog filters" });
    }

    const search = q?.trim();
    const where: Prisma.ProblemWhereInput = {
      ...(search && { title: { contains: search.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } }),
      ...(difficulty && { difficulty: difficulty as ProblemDifficulty }),
      ...(topic && { topics: { has: topic as ProblemTopic } }),
    };

    try {
      const { problems, total } = await prisma.$transaction(async (tx) => {
        const problems = await tx.problem.findMany({
          where,
          select: { id: true, title: true, difficulty: true, topics: true },
          orderBy: { id: "asc" },
          skip: offset,
          take: limit,
        });
        const total = await tx.problem.count({ where });
        return { problems, total };
      }, {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: 10_000,
        timeout: 15_000,
      });
      return res.status(200).json({
        problems,
        total,
        nextOffset: offset + limit < total ? offset + limit : null,
      });
    } catch (error) {
      console.error("Error listing problems:", error);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  app.get("/api/problems/:id", async (req, res) => {
    try {
      const problem = await prisma.problem.findUnique({
        where: { id: req.params.id },
        select: {
          id: true,
          title: true,
          statement: true,
          timeLimitMs: true,
          memoryLimitMb: true,
          testCases: {
            where: { isHidden: false },
            orderBy: [{ position: "asc" }, { id: "asc" }],
            select: { input: true, expectedOutput: true },
          },
        },
      });
      if (!problem) {
        return res.status(404).json({ error: "Problem not found" });
      }

      const { testCases, ...details } = problem;
      return res.status(200).json({ ...details, examples: testCases });
    } catch (error) {
      console.error("Error loading problem:", error);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  app.use(["/api/me", "/api/submission"], async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const token = /^Bearer ([^\s,]+)$/i.exec(req.get("authorization") ?? "")?.[1];
    if (token) {
      try {
        res.locals.submissionOwner = await verifyOwner(token);
        return next();
      } catch {
        // Token verification errors can contain sensitive context.
      }
    }
    res.set("WWW-Authenticate", "Bearer");
    return res.status(401).json({ error: "Unauthorized" });
  });

  app.get("/api/me", (_req, res) => {
    res.json({ canSubmit: canSubmit(res.locals.submissionOwner) });
  });

  app.get("/api/submission", async (req, res) => {
    const limit = Math.min(parsePaginationValue(req.query.limit, 20), 50);
    const offset = parsePaginationValue(req.query.offset, 0);
    const { status } = req.query;
    if (!(limit >= 1) || !Number.isSafeInteger(offset + limit)) {
      return res.status(400).json({ error: "Invalid pagination" });
    }
    if (status !== undefined && (typeof status !== "string" || !Object.hasOwn(SubmissionStatus, status))) {
      return res.status(400).json({ error: "Invalid status filter" });
    }

    const where: Prisma.SubmissionWhereInput = {
      userId: res.locals.submissionOwner as string,
      ...(status && { status: status as SubmissionStatus }),
    };
    try {
      const { submissions, total } = await prisma.$transaction(async (tx) => {
        const rows = await tx.submission.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: offset,
          take: limit,
          select: { id: true, status: true, language: true, createdAt: true, problemId: true },
        });
        const total = await tx.submission.count({ where });
        const titles = rows.length ? await tx.problem.findMany({
          where: { id: { in: [...new Set(rows.map((row) => row.problemId))] } },
          select: { id: true, title: true },
        }) : [];
        const titlesById = new Map(titles.map(({ id, title }) => [id, title]));
        const submissions = rows.map((row) => ({
          ...row,
          isFinal: isFinal(row.status),
          problemTitle: titlesById.get(row.problemId) ?? "Unavailable problem",
        }));
        return { submissions, total };
      }, {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: 10_000,
        timeout: 15_000,
      });
      return res.json({ submissions, total, nextOffset: offset + limit < total ? offset + limit : null });
    } catch (error) {
      console.error("Error listing submissions:", error);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // POST endpoint: Submit code for evaluation
  app.post("/api/submission", async (req: Request, res: Response) => {
    try {
      const userId = res.locals.submissionOwner as string;
      if (!canSubmit(userId)) {
        return res.status(403).json({
          error: "Code execution is invite-only.",
          code: "SUBMISSION_ACCESS_REQUIRED",
        });
      }
      const { problemId, code, language } = req.body ?? {};

      // 1. Verify required payload parameters exist
      if (
        typeof problemId !== "string" ||
        !problemId.trim() ||
        typeof code !== "string" ||
        !code.trim() ||
        typeof language !== "string" ||
        !language.trim()
      ) {
        return res.status(400).json({ error: "Missing or invalid required fields" });
      }

      // 2. Normalize and validate supported languages
      const normalizedLanguage = language.toUpperCase();
      const validLanguages = ["CPP", "PYTHON", "JAVASCRIPT"];

      if (!validLanguages.includes(normalizedLanguage)) {
        return res.status(400).json({
          error: "Unsupported programming language",
        });
      }

      const enumLanguage = normalizedLanguage as Language;

      // 3. Atomically create the submission and its outbox event.
      // Both records commit together, or neither record is created.
      const submission = await prisma.$transaction(async (tx) => {
        const problem = await tx.problem.findUnique({
          where: { id: problemId },
          select: { id: true },
        });
        if (!problem) return null;

        const createdSubmission = await tx.submission.create({
          data: {
            userId,
            problemId,
            code,
            language: enumLanguage,
            status: "PENDING",
          },
        });

        await tx.outboxEvent.create({
          data: {
            submissionId: createdSubmission.id,
            eventType: "SUBMISSION_CREATED",
            status: "PENDING",
          },
        });

        return createdSubmission;
      }, {
        maxWait: 10_000,
        timeout: 15_000,
      });

      if (!submission) {
        return res.status(404).json({ error: "Problem not found" });
      }

      return res.status(202).json({
        message: "Submission received and queued for dispatch",
        submissionId: submission.id,
        status: submission.status,
      });
    } catch (error) {
      console.error("Error processing submission:", error);
      return res.status(500).json({
        error: "Internal server error",
      });
    }
  });

  // GET endpoint: Check submission status and verdict
  app.get("/api/submission/:id", async (req: Request, res: Response) => {
    try {
      const { id } = req.params;

      if (!id || typeof id !== "string") {
        return res.status(400).json({ error: "Invalid submission ID" });
      }

      const includeCode = req.query.view !== "status";
      const submission = await prisma.submission.findUnique({
        where: { id, userId: res.locals.submissionOwner as string },
        select: { id: true, problemId: true, status: true, language: true, createdAt: true, code: includeCode },
      });

      if (!submission) {
        return res.status(404).json({
          error: "Submission not found",
        });
      }

      return res.status(200).json({
        submissionId: submission.id,
        problemId: submission.problemId,
        status: submission.status,
        isFinal: isFinal(submission.status),
        language: submission.language,
        createdAt: submission.createdAt,
        ...(includeCode && { code: submission.code }),
      });
    } catch (error) {
      console.error("Error checking submission status:", error);
      return res.status(500).json({
        error: "Internal server error",
      });
    }
  });

  return app;
}
