import { loadEnvFile } from "node:process";
import { pathToFileURL } from "node:url";

import { BootstrapKeyError, readBootstrapApiKey } from "../auth/bootstrap-key.js";
import { createPrismaClient } from "../db/client.js";
import { createStderrLogger } from "../logging/logger.js";
import {
  provisionUserWithApiKey,
  UserAlreadyExistsError,
} from "../provisioning/provision-user.js";
import { redactSecrets } from "../security/redaction.js";
import {
  parseProvisionArgs,
  PROVISION_USAGE,
  ProvisionArgsError,
} from "./provision-args.js";

// CLI errors are structured JSON on stderr; the human-readable stdout below is
// the command's output (including the one-time plaintext key) and is never
// written through the logger (D19).
const errorLogger = createStderrLogger();

function printError(message: string): void {
  errorLogger.error(`Error: ${redactSecrets(message)}`);
}

async function main(): Promise<void> {
  try {
    loadEnvFile();
  } catch {
    // .env is optional; CI and production supply environment variables.
  }

  let args: ReturnType<typeof parseProvisionArgs>;

  try {
    args = parseProvisionArgs(process.argv.slice(2));
  } catch (error) {
    if (error instanceof ProvisionArgsError) {
      printError(error.message);
      process.stderr.write(`\n${PROVISION_USAGE}\n`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  if (args.help) {
    console.log(PROVISION_USAGE);
    return;
  }

  try {
    // Validate the admin key before writing anything so a missing bootstrap
    // configuration fails the whole provisioning run.
    readBootstrapApiKey();
  } catch (error) {
    if (error instanceof BootstrapKeyError) {
      printError(error.message);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const prisma = createPrismaClient();

  try {
    const result = await provisionUserWithApiKey(prisma, {
      email: args.email,
      name: args.name,
    });

    const nameLine = result.user.name === null ? "(none)" : result.user.name;

    console.log("User provisioned.");
    console.log(`  user_id:   ${result.user.id}`);
    console.log(`  email:     ${result.user.email}`);
    console.log(`  name:      ${nameLine}`);
    console.log("");
    console.log("API key (shown once; store it now and do not log it):");
    console.log(`  ${result.plaintextApiKey}`);
    console.log("");
    console.log(
      `API key metadata: prefix=${result.apiKey.prefix} last_four=${result.apiKey.lastFour}`,
    );
    console.log("Bootstrap admin key: configured via BOOTSTRAP_API_KEY.");
  } catch (error) {
    if (error instanceof UserAlreadyExistsError) {
      printError(error.message);
      printError("Provisioning only creates new users; use a different email.");
    } else {
      const message = error instanceof Error ? error.message : "Unknown error";
      printError(`provisioning failed: ${message}`);
    }
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

const entrypoint = process.argv[1];

if (entrypoint !== undefined && import.meta.url === pathToFileURL(entrypoint).href) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unknown error";
    printError(message);
    process.exitCode = 1;
  });
}
