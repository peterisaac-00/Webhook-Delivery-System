import type { ResolvedAddress, SsrfOptions } from "../../src/security/ssrf";

/**
 * Test-only policy for worker tests that deliberately deliver to loopback
 * receivers. Production always uses the real D14 classifier.
 */
export const PERMISSIVE_SSRF: SsrfOptions = {
  classifyAddress: () => null,
};

/** Deterministic public answer for endpoint-create tests; avoids real DNS. */
export const PUBLIC_LOOKUP = async (): Promise<ResolvedAddress[]> => [
  { address: "93.184.216.34", family: 4 },
];

/** Builds a resolver that returns the same fixed answer for every hostname. */
export function staticLookup(
  addresses: readonly ResolvedAddress[],
): NonNullable<SsrfOptions["lookup"]> {
  return async () => addresses;
}
