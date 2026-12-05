import { describe, expect, it } from "vitest";

import {
  parseProvisionArgs,
  ProvisionArgsError,
} from "../../src/cli/provision-args";

describe("parseProvisionArgs", () => {
  it("parses email and name", () => {
    expect(
      parseProvisionArgs(["--email", " owner@example.com ", "--name", " Owner "]),
    ).toEqual({
      help: false,
      email: "owner@example.com",
      name: "Owner",
    });
  });

  it("treats a blank name as absent", () => {
    expect(
      parseProvisionArgs(["--email", "owner@example.com", "--name", "   "]),
    ).toEqual({
      help: false,
      email: "owner@example.com",
      name: undefined,
    });
  });

  it("returns help without requiring other arguments", () => {
    expect(parseProvisionArgs(["--help"])).toEqual({
      help: true,
      email: "",
      name: undefined,
    });
  });

  it("requires an email", () => {
    expect(() => parseProvisionArgs([])).toThrow(ProvisionArgsError);
  });

  it("rejects an invalid email", () => {
    expect(() => parseProvisionArgs(["--email", "not-an-email"])).toThrow(
      ProvisionArgsError,
    );
  });

  it("rejects names longer than the database column", () => {
    expect(() =>
      parseProvisionArgs([
        "--email",
        "owner@example.com",
        "--name",
        "x".repeat(201),
      ]),
    ).toThrow(ProvisionArgsError);
  });

  it("rejects unknown options and positional arguments", () => {
    expect(() =>
      parseProvisionArgs(["--email", "owner@example.com", "--admin"]),
    ).toThrow(ProvisionArgsError);
    expect(() => parseProvisionArgs(["owner@example.com"])).toThrow(
      ProvisionArgsError,
    );
  });
});
