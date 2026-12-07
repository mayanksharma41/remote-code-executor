import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { problems } from "./problems";

export async function seedProblems(prisma: PrismaClient) {
  await prisma.$transaction(async (tx) => {
    for (const { cases, statement, ...metadata } of problems) {
      const { id, difficulty, topics } = metadata;
      const problem = { ...metadata, statement: statement.join("\n\n") };
      const testCases = cases.map(({ name, input, output, public: example }, position) => ({
        id: id + "-" + name,
        input,
        position: position + 1,
        expectedOutput: output,
        isHidden: !example,
      }));

      if (id === "two-sum") {
        await tx.problem.upsert({
          where: { id },
          create: { ...problem, testCases: { create: testCases } },
          update: { difficulty, topics },
        });
        continue;
      }

      await tx.problem.upsert({ where: { id }, create: problem, update: problem });
      for (const testCase of testCases) {
        const data = { ...testCase, problemId: id };
        await tx.testCase.upsert({ where: { id: testCase.id }, create: data, update: data });
      }
    }
  }, { timeout: 60_000 });
}

if (import.meta.main) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set DATABASE_URL before seeding problems.");

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    await seedProblems(prisma);
    console.log("Seeded " + problems.length + " catalog problems.");
  } finally {
    await prisma.$disconnect();
  }
}
