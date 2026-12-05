import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

/**
 * Creates a Prisma Client backed by the PostgreSQL driver adapter required by
 * Prisma 7. Callers own the client lifecycle and must call `$disconnect()`.
 *
 * Prisma CLI reads the `schema` query parameter from `DATABASE_URL`, but the
 * driver adapter does not; it must receive the schema separately. The pool
 * also sets `search_path` so raw SQL (for example, test truncation) targets the
 * same schema instead of always resolving against `public`.
 */
export function createPrismaClient(databaseUrl = process.env["DATABASE_URL"]): PrismaClient {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to create a Prisma client");
  }

  const schema = new URL(databaseUrl).searchParams.get("schema") ?? undefined;

  if (schema !== undefined && !/^[a-z_][a-z0-9_]*$/.test(schema)) {
    throw new Error("DATABASE_URL schema must be a lowercase PostgreSQL identifier");
  }

  return new PrismaClient({
    adapter: new PrismaPg(
      {
        connectionString: databaseUrl,
        ...(schema === undefined ? {} : { options: `-c search_path=${schema}` }),
      },
      schema === undefined ? undefined : { schema },
    ),
  });
}
