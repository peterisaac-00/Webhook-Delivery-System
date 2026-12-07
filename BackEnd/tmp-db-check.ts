import { createPrismaClient } from "./src/db/client.js";

console.log("DATABASE_URL", process.env["DATABASE_URL"]);

const prisma = createPrismaClient(process.env["DATABASE_URL"]);
console.log(
  await prisma.$queryRawUnsafe(
    "select current_schema() as current_schema, current_setting('search_path') as search_path",
  ),
);
await prisma.$executeRawUnsafe(
  'TRUNCATE TABLE "delivery_attempts", "deliveries", "events", "endpoints", "api_keys", "users" RESTART IDENTITY CASCADE',
);
console.log("truncate ok");
await prisma.$disconnect();
