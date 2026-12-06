import { describe, expect, it } from "vitest";

import { extractJsonMemberRawValue } from "../../src/events/raw-payload";

describe("extractJsonMemberRawValue", () => {
  it("returns the exact object text, including its whitespace", () => {
    const raw = `\n{ "type" : "order.created" , "payload" : { "amount" : 10, "note": "a,b" } }\n`;

    expect(extractJsonMemberRawValue(raw, "payload")).toBe(
      `{ "amount" : 10, "note": "a,b" }`,
    );
  });

  it("returns the exact array text", () => {
    const raw = `{"payload":[1, 2, {"nested": [true, null, "x"]}],"type":"x"}`;

    expect(extractJsonMemberRawValue(raw, "payload")).toBe(
      `[1, 2, {"nested": [true, null, "x"]}]`,
    );
  });

  it("handles escapes, braces, and brackets inside strings", () => {
    const raw = String.raw`{"payload":{"text":"a \"quote\" } ]","path":"C:\\tmp"},"type":"x"}`;

    expect(extractJsonMemberRawValue(raw, "payload")).toBe(
      String.raw`{"text":"a \"quote\" } ]","path":"C:\\tmp"}`,
    );
  });

  it("matches escaped member names", () => {
    const raw = String.raw`{"pay\u006coad": {"ok": true}}`;

    expect(extractJsonMemberRawValue(raw, "payload")).toBe(`{"ok": true}`);
  });

  it("uses the last duplicate member, matching JSON.parse", () => {
    const raw = `{"payload":{"first":true},"type":"x","payload":[1,2]}`;

    expect(extractJsonMemberRawValue(raw, "payload")).toBe("[1,2]");
    expect(JSON.parse(raw).payload).toEqual([1, 2]);
  });

  it("tolerates a leading byte-order mark", () => {
    const raw = `\uFEFF{"type":"x","payload":[]}`;

    expect(extractJsonMemberRawValue(raw, "payload")).toBe("[]");
  });

  it("returns undefined when the member or an object document is missing", () => {
    expect(extractJsonMemberRawValue(`{"type":"x"}`, "payload")).toBeUndefined();
    expect(extractJsonMemberRawValue(`[1,2,3]`, "payload")).toBeUndefined();
    expect(extractJsonMemberRawValue(`{}`, "payload")).toBeUndefined();
  });
});
