import { loadEnvFile } from "node:process";
import { defineConfig } from "prisma/config";

// Prisma 7 does not load .env automatically. `loadEnvFile` is a Node 24
// built-in and keeps the project free of an extra runtime dependency.
try {
  loadEnvFile();
} catch {
  // .env is optional; CI supplies DATABASE_URL directly.
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
  },
});
