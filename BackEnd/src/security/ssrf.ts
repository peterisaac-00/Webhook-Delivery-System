import { promises as dns } from "node:dns";
import type { LookupAddress, LookupOptions } from "node:dns";
import { isIP } from "node:net";

/**
 * D14 SSRF validation.
 *
 * Every A/AAAA record is classified before a connection is made. A hostname is
 * rejected if any record is loopback, private, link-local, unspecified, or not
 * a parseable address; there is no "pick the safe record" path. The validated
 * address list is then pinned into the HTTP client's lookup so the socket never
 * performs a second DNS resolution.
 */
export type BlockedAddressCategory =
  | "loopback"
  | "private"
  | "link-local"
  | "unspecified"
  | "invalid";

export interface ResolvedAddress {
  address: string;
  family: number;
}

export interface SsrfOptions {
  /**
   * Test seam for deterministic DNS. Production uses the system resolver with
   * `{ all: true, verbatim: true }` (D14).
   */
  lookup?: (hostname: string) => Promise<readonly ResolvedAddress[]>;
  /**
   * Test seam for local receivers. Production uses `classifyAddress`, which
   * implements the D14 blocked ranges.
   */
  classifyAddress?: (address: string) => BlockedAddressCategory | null;
}

export interface ValidatedTarget {
  url: URL;
  /** Hostname without IPv6 brackets. */
  hostname: string;
  isIpLiteral: boolean;
  addresses: ResolvedAddress[];
}

/** A resolved address is blocked by the D14 policy. */
export class SsrfBlockedError extends Error {
  readonly category: BlockedAddressCategory;

  constructor(category: BlockedAddressCategory) {
    super("Endpoint URL is not allowed");
    this.name = "SsrfBlockedError";
    this.category = category;
  }
}

/** DNS resolution failed; create/update maps this to validation_error. */
export class SsrfResolutionError extends Error {
  constructor(message = "DNS lookup failed") {
    super(message);
    this.name = "SsrfResolutionError";
  }
}

function parseIpv4Octets(address: string): [number, number, number, number] | null {
  const parts = address.split(".");

  if (parts.length !== 4) {
    return null;
  }

  const octets: number[] = [];

  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }

    const value = Number(part);

    if (value < 0 || value > 255) {
      return null;
    }

    octets.push(value);
  }

  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function classifyIpv4Octets(
  octets: readonly [number, number, number, number],
): BlockedAddressCategory | null {
  const value =
    ((octets[0] << 24) |
      (octets[1] << 16) |
      (octets[2] << 8) |
      octets[3]) >>>
    0;

  if (value === 0) {
    return "unspecified";
  }

  if ((value & 0xff000000) === 0x7f000000) {
    return "loopback";
  }

  if ((value & 0xff000000) === 0x0a000000) {
    return "private";
  }

  if (((value & 0xfff00000) >>> 0) === 0xac100000) {
    return "private";
  }

  if (((value & 0xffff0000) >>> 0) === 0xc0a80000) {
    return "private";
  }

  if (((value & 0xffff0000) >>> 0) === 0xa9fe0000) {
    return "link-local";
  }

  return null;
}

function expandIpv6(address: string): number[] | null {
  if (address.includes("%")) {
    return null;
  }

  let normalized = address.toLowerCase();
  const lastColon = normalized.lastIndexOf(":");
  const maybeIpv4 = normalized.slice(lastColon + 1);

  // Embedded IPv4 text, for example `::ffff:192.168.1.1`.
  if (maybeIpv4.includes(".")) {
    const octets = parseIpv4Octets(maybeIpv4);

    if (octets === null) {
      return null;
    }

    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const sides = normalized.split("::");

  if (sides.length > 2) {
    return null;
  }

  const parseGroups = (side: string): number[] | null => {
    if (side === "") {
      return [];
    }

    const bytes: number[] = [];

    for (const group of side.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) {
        return null;
      }

      const value = Number.parseInt(group, 16);
      bytes.push((value >> 8) & 0xff, value & 0xff);
    }

    return bytes;
  };

  const head = parseGroups(sides[0] ?? "");

  if (head === null) {
    return null;
  }

  if (sides.length === 1) {
    return head.length === 16 ? head : null;
  }

  const tail = parseGroups(sides[1] ?? "");

  if (tail === null) {
    return null;
  }

  // `::` must stand for at least one 16-bit group.
  if (head.length + tail.length >= 16) {
    return null;
  }

  return [
    ...head,
    ...new Array<number>(16 - head.length - tail.length).fill(0),
    ...tail,
  ];
}

function classifyIpv6(bytes: readonly number[]): BlockedAddressCategory | null {
  if (bytes.every((byte) => byte === 0)) {
    return "unspecified";
  }

  // ::1
  if (
    bytes.slice(0, 15).every((byte) => byte === 0) &&
    bytes[15] === 1
  ) {
    return "loopback";
  }

  // IPv4-mapped IPv6, ::ffff:0:0/96.
  if (
    bytes.slice(0, 10).every((byte) => byte === 0) &&
    bytes[10] === 0xff &&
    bytes[11] === 0xff
  ) {
    return classifyIpv4Octets([
      bytes[12]!,
      bytes[13]!,
      bytes[14]!,
      bytes[15]!,
    ]);
  }

  // IPv4-compatible IPv6, ::/96 (excluding :: and ::1, handled above).
  if (bytes.slice(0, 12).every((byte) => byte === 0)) {
    return classifyIpv4Octets([
      bytes[12]!,
      bytes[13]!,
      bytes[14]!,
      bytes[15]!,
    ]);
  }

  // fc00::/7
  if ((bytes[0]! & 0xfe) === 0xfc) {
    return "private";
  }

  // fe80::/10
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) {
    return "link-local";
  }

  return null;
}

/**
 * Classifies one normalized address. `null` means allowed. Anything that does
 * not parse as an IP is treated as blocked so the validator fails closed.
 */
export function classifyAddress(
  address: string,
): BlockedAddressCategory | null {
  if (typeof address !== "string" || address.length === 0) {
    return "invalid";
  }

  if (address.includes("%")) {
    return "invalid";
  }

  const family = isIP(address);

  if (family === 4) {
    const octets = parseIpv4Octets(address);

    return octets === null ? "invalid" : classifyIpv4Octets(octets);
  }

  if (family === 6) {
    const bytes = expandIpv6(address);

    return bytes === null ? "invalid" : classifyIpv6(bytes);
  }

  return "invalid";
}

function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }

  return hostname;
}

interface ParsedTargetUrl {
  url: URL;
  hostname: string;
  isIpLiteral: boolean;
}

function parseTargetUrl(value: string): ParsedTargetUrl {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new SsrfBlockedError("invalid");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfBlockedError("invalid");
  }

  if (url.hostname === "") {
    throw new SsrfBlockedError("invalid");
  }

  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    throw new SsrfBlockedError("invalid");
  }

  const hostname = stripIpv6Brackets(url.hostname);

  // D14 rejects zone IDs; the URL parser can retain `%eth0` from `%25eth0`.
  if (hostname === "" || hostname.includes("%")) {
    throw new SsrfBlockedError("invalid");
  }

  return {
    url,
    hostname,
    isIpLiteral: isIP(hostname) !== 0,
  };
}

async function lookupAll(hostname: string): Promise<LookupAddress[]> {
  return dns.lookup(hostname, { all: true, verbatim: true });
}

function normalizeResolvedAddress(
  record: ResolvedAddress,
): ResolvedAddress | null {
  if (typeof record.address !== "string" || isIP(record.address) === 0) {
    return null;
  }

  const family = isIP(record.address);

  return { address: record.address, family };
}

/**
 * Parses the URL, resolves every A/AAAA record, and rejects the whole target if
 * any record is blocked (D14). DNS failures are surfaced separately so
 * create/update can return `validation_error`.
 */
export async function resolveAndValidateTarget(
  targetUrl: string,
  options: SsrfOptions = {},
): Promise<ValidatedTarget> {
  const parsed = parseTargetUrl(targetUrl);
  let records: readonly ResolvedAddress[];

  if (parsed.isIpLiteral) {
    records = [
      {
        address: parsed.hostname,
        family: isIP(parsed.hostname),
      },
    ];
  } else {
    try {
      records = await (options.lookup ?? lookupAll)(parsed.hostname);
    } catch {
      throw new SsrfResolutionError();
    }
  }

  if (records.length === 0) {
    throw new SsrfResolutionError("DNS lookup returned no addresses");
  }

  const classify = options.classifyAddress ?? classifyAddress;
  const addresses: ResolvedAddress[] = [];

  for (const record of records) {
    const normalized = normalizeResolvedAddress(record);

    if (normalized === null) {
      throw new SsrfBlockedError("invalid");
    }

    const category = classify(normalized.address);

    if (category !== null) {
      throw new SsrfBlockedError(category);
    }

    addresses.push(normalized);
  }

  return {
    url: parsed.url,
    hostname: parsed.hostname,
    isIpLiteral: parsed.isIpLiteral,
    addresses,
  };
}

/**
 * D14 custom `lookup`: returns only pre-validated addresses and never touches
 * DNS. Node may ask for `all: true` when happy-eyeballs is active, so both
 * callback shapes are honored.
 */
export function createPinnedLookup(addresses: readonly ResolvedAddress[]) {
  return (
    _hostname: string,
    options: LookupOptions,
    callback: (
      error: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void,
  ): void => {
    if (options.all === true) {
      callback(
        null,
        addresses.map((address) => ({
          address: address.address,
          family: address.family,
        })),
      );
      return;
    }

    const [first] = addresses;

    if (first === undefined) {
      callback(new Error("No validated address available"), "");
      return;
    }

    callback(null, first.address, first.family);
  };
}
