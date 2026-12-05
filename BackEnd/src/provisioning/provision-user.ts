import { generateApiKey } from "../auth/api-key.js";
import type { PrismaClient } from "../generated/prisma/client.js";

export interface ProvisionUserInput {
  email: string;
  name?: string;
}

export interface ProvisionedUser {
  user: {
    id: string;
    email: string;
    name: string | null;
  };
  apiKey: {
    id: string;
    prefix: string;
    lastFour: string;
  };
  /** Plaintext key. Only returned here; callers must print it once. */
  plaintextApiKey: string;
}

export class UserAlreadyExistsError extends Error {
  constructor(email: string) {
    super(`A user with email "${email}" already exists`);
    this.name = "UserAlreadyExistsError";
  }
}

/**
 * Creates a user and their first API key in one transaction. Only the key hash
 * and identification metadata are persisted (D3); the plaintext key exists in
 * the returned value and must never be stored.
 */
export async function provisionUserWithApiKey(
  prisma: PrismaClient,
  input: ProvisionUserInput,
): Promise<ProvisionedUser> {
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });

  if (existing) {
    throw new UserAlreadyExistsError(input.email);
  }

  const generated = generateApiKey();

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: input.email,
        ...(input.name === undefined ? {} : { name: input.name }),
      },
    });

    const apiKey = await tx.apiKey.create({
      data: {
        userId: user.id,
        keyHash: generated.keyHash,
        prefix: generated.prefix,
        lastFour: generated.lastFour,
      },
    });

    return {
      user: { id: user.id, email: user.email, name: user.name },
      apiKey: { id: apiKey.id, prefix: apiKey.prefix, lastFour: apiKey.lastFour },
      plaintextApiKey: generated.key,
    };
  });
}
