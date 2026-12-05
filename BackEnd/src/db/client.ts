import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

/**
 * Creates a Prisma Client backed by the PostgreSQL driver adapter required by
 * Prisma 7. Callers own the client lifecycle and must call `$disconnect()`.
 */
export function createPrismaClient(databaseUrl = process.env["DATABASE_URL"]): PrismaClient {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to create a Prisma client");
  }

  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
}
