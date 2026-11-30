import dotenv from "dotenv";
import { PrismaClient } from "./generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { createApp } from "./app";
import { createAuth0Verifier } from "./auth";

dotenv.config();

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is missing from backend/.env");
}

const adapter = new PrismaPg({
  connectionString: databaseUrl,
});

const prisma = new PrismaClient({ adapter });
const verifyOwner = createAuth0Verifier(process.env.AUTH0_ISSUER_URL, process.env.AUTH0_AUDIENCE);
const app = createApp(prisma, verifyOwner);
const port = Number(process.env.PORT) || 3000;

const server = app.listen(port, () => {
  console.log(`Server is running on port ${port}`);
});

// Graceful shutdown
let shutdownStarted = false;

async function shutdown(signal: string): Promise<void> {
  if (shutdownStarted) return;
  shutdownStarted = true;

  console.log(`${signal} received. Shutting down backend...`);

  server.close(async () => {
    try {
      await prisma.$disconnect();
      console.log("Backend shut down cleanly");
    } catch (error) {
      console.error("Failed to disconnect Prisma:", error);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});
