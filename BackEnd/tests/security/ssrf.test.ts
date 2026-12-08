import { describe, expect, it } from "vitest";

import {
  classifyAddress,
  createPinnedLookup,
  resolveAndValidateTarget,
  SsrfBlockedError,
  SsrfResolutionError,
} from "../../src/security/ssrf";

describe("classifyAddress", () => {
  it.each([
    ["127.0.0.1", "loopback"],
    ["127.255.255.255", "loopback"],
    ["10.1.2.3", "private"],
    ["172.16.0.1", "private"],
    ["172.31.255.255", "private"],
    ["192.168.1.1", "private"],
    ["169.254.10.10", "link-local"],
    ["0.0.0.0", "unspecified"],
    ["::1", "loopback"],
    ["::", "unspecified"],
    ["fc00::1", "private"],
    ["fd12:3456:789a::1", "private"],
    ["fe80::1", "link-local"],
    ["febf::1", "link-local"],
    ["::ffff:127.0.0.1", "loopback"],
    ["::ffff:10.0.0.1", "private"],
    ["::ffff:169.254.1.1", "link-local"],
    ["::ffff:0.0.0.0", "unspecified"],
    ["::127.0.0.1", "loopback"],
    ["::10.0.0.1", "private"],
    ["::ffff:7f00:1", "loopback"],
    ["fe80::1%eth0", "invalid"],
    ["not-an-ip", "invalid"],
  ] as const)("classifies %s as %s", (address, expected) => {
    expect(classifyAddress(address)).toBe(expected);
  });

  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "172.15.255.255",
    "172.32.0.1",
    "192.169.0.1",
    "169.255.0.1",
    "2001:4860:4860::8888",
    "2606:4700::1111",
    "::ffff:8.8.8.8",
  ])("allows public address %s", (address) => {
    expect(classifyAddress(address)).toBeNull();
  });
});

describe("resolveAndValidateTarget", () => {
  it("returns the normalized URL and every validated address", async () => {
    const target = await resolveAndValidateTarget("https://example.com:8443/hook", {
      lookup: async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "2606:2800:220::1", family: 6 },
      ],
    });

    expect(target.hostname).toBe("example.com");
    expect(target.isIpLiteral).toBe(false);
    expect(target.url.href).toBe("https://example.com:8443/hook");
    expect(target.addresses).toEqual([
      { address: "93.184.216.34", family: 4 },
      { address: "2606:2800:220::1", family: 6 },
    ]);
  });

  it("fails closed when any record is blocked", async () => {
    await expect(
      resolveAndValidateTarget("https://mixed.example/hook", {
        lookup: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "192.168.1.5", family: 4 },
        ],
      }),
    ).rejects.toMatchObject({
      name: "SsrfBlockedError",
      category: "private",
    });
  });

  it("classifies an IP literal without using the resolver", async () => {
    let lookups = 0;

    await expect(
      resolveAndValidateTarget("https://[::1]/hook", {
        lookup: async () => {
          lookups += 1;
          return [];
        },
      }),
    ).rejects.toBeInstanceOf(SsrfBlockedError);

    expect(lookups).toBe(0);
  });

  it("rejects a zone ID", async () => {
    await expect(
      resolveAndValidateTarget("https://[fe80::1%25eth0]/hook"),
    ).rejects.toMatchObject({ name: "SsrfBlockedError", category: "invalid" });
  });

  it("rejects an invalid shape even though create validation normally runs first", async () => {
    for (const url of [
      "ftp://example.com/hook",
      "https://user:password@example.com/hook",
      "https://example.com/hook#fragment",
      "not a url",
    ]) {
      await expect(resolveAndValidateTarget(url)).rejects.toBeInstanceOf(
        SsrfBlockedError,
      );
    }
  });

  it("reports DNS failure separately from a blocked address", async () => {
    await expect(
      resolveAndValidateTarget("https://missing.example/hook", {
        lookup: async () => {
          throw new Error("ENOTFOUND");
        },
      }),
    ).rejects.toBeInstanceOf(SsrfResolutionError);

    await expect(
      resolveAndValidateTarget("https://empty.example/hook", {
        lookup: async () => [],
      }),
    ).rejects.toBeInstanceOf(SsrfResolutionError);
  });

  it("rejects malformed addresses returned by a resolver", async () => {
    await expect(
      resolveAndValidateTarget("https://malformed.example/hook", {
        lookup: async () => [{ address: "not-an-ip", family: 4 }],
      }),
    ).rejects.toMatchObject({ name: "SsrfBlockedError", category: "invalid" });
  });
});

describe("createPinnedLookup", () => {
  const addresses = [
    { address: "93.184.216.34", family: 4 },
    { address: "2606:2800:220::1", family: 6 },
  ];

  it("returns every validated address when Node asks for all", () => {
    const lookup = createPinnedLookup(addresses);
    let result: { address: string; family: number }[] | undefined;

    lookup("example.com", { all: true }, (error, value) => {
      expect(error).toBeNull();
      result = value as { address: string; family: number }[];
    });

    expect(result).toEqual(addresses);
  });

  it("returns one address for the single-address callback shape", () => {
    const lookup = createPinnedLookup(addresses);
    let address: string | undefined;
    let family: number | undefined;

    lookup("example.com", {}, (error, value, valueFamily) => {
      expect(error).toBeNull();
      address = value as string;
      family = valueFamily;
    });

    expect(address).toBe("93.184.216.34");
    expect(family).toBe(4);
  });
});
