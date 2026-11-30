import express, { type Request, type Response } from "express";
import cors from "cors";
import type { PrismaClient } from "./generated/prisma/client";
import type { Language } from "./generated/prisma/enums";
import type { VerifySubmissionOwner } from "./auth";

export type SubmissionDatabase = Pick<PrismaClient, "$transaction" | "submission" | "problem">;

function parsePaginationValue(value: unknown, defaultValue: number): number {
  if (value === undefined) return defaultValue;
  return typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : NaN;
}

export function createApp(prisma: SubmissionDatabase, verifyOwner: VerifySubmissionOwner) {
  const app = express();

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

    try {
      const problems = await prisma.problem.findMany({
        select: { id: true, title: true },
        orderBy: { id: "asc" },
        skip: offset,
        take: limit + 1,
      });
      return res.status(200).json({
        problems: problems.slice(0, limit),
        nextOffset: problems.length > limit ? offset + limit : null,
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

  app.use("/api/submission", async (req, res, next) => {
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

  // POST endpoint: Submit code for evaluation
  app.post("/api/submission", async (req: Request, res: Response) => {
    try {
      const userId = res.locals.submissionOwner as string;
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

      const submission = await prisma.submission.findUnique({
        where: { id, userId: res.locals.submissionOwner as string },
        select: { id: true, problemId: true, status: true, language: true, createdAt: true },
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
        isFinal: submission.status !== "PENDING" && submission.status !== "PROCESSING",
        language: submission.language,
        createdAt: submission.createdAt,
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
