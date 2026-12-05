import { parseArgs } from "node:util";

export const PROVISION_USAGE = `Usage:
  npm run provision -- --email <email> [--name <name>]

Creates a user and their first API key in the configured database. The
plaintext API key is printed once and only its SHA-256 hash is stored.

Options:
  --email <email>  Required. Unique provisioning email for the new user.
  --name <name>    Optional display name.
  -h, --help       Show this help.

Required environment:
  DATABASE_URL       PostgreSQL connection string.
  BOOTSTRAP_API_KEY  Admin key for /api/v1/api-keys (at least 32 chars).`;

export interface ProvisionArgs {
  email: string;
  name?: string;
  help: boolean;
}

export class ProvisionArgsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProvisionArgsError";
  }
}

const EMAIL_MAX_LENGTH = 320;
const NAME_MAX_LENGTH = 200;

function normalizeEmail(value: string | undefined): string {
  if (value === undefined) {
    throw new ProvisionArgsError("--email is required");
  }

  const email = value.trim();

  if (email.length === 0) {
    throw new ProvisionArgsError("--email must not be empty");
  }

  if (email.length > EMAIL_MAX_LENGTH) {
    throw new ProvisionArgsError(`--email must be at most ${EMAIL_MAX_LENGTH} characters`);
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ProvisionArgsError("--email must be a valid email address");
  }

  return email;
}

function normalizeName(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const name = value.trim();

  if (name.length > NAME_MAX_LENGTH) {
    throw new ProvisionArgsError(`--name must be at most ${NAME_MAX_LENGTH} characters`);
  }

  return name.length === 0 ? undefined : name;
}

/**
 * Parses the provisioning CLI arguments. Kept separate from the entrypoint so
 * the validation rules can be unit tested without touching the database.
 */
export function parseProvisionArgs(argv: string[]): ProvisionArgs {
  let parsed: ReturnType<typeof parseArgs>;

  try {
    parsed = parseArgs({
      args: argv,
      options: {
        email: { type: "string" },
        name: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid arguments";
    throw new ProvisionArgsError(message);
  }

  if (parsed.values.help === true) {
    return { help: true, email: "", name: undefined };
  }

  const email = parsed.values.email;
  const name = parsed.values.name;

  return {
    help: false,
    email: normalizeEmail(typeof email === "string" ? email : undefined),
    name: normalizeName(typeof name === "string" ? name : undefined),
  };
}
