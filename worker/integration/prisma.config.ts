import { getTestDatabaseUrl } from "./test-database";

export default {
  schema: "../../backend/prisma/schema.prisma",
  migrations: { path: "../../backend/prisma/migrations" },
  datasource: { url: getTestDatabaseUrl(process.env.TEST_DATABASE_URL).href },
};
