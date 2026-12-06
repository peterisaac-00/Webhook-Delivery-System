import { describe, expect, it } from "vitest";

import { parseCreateEventInput } from "../../src/events/create-event";

describe("parseCreateEventInput", () => {
  it("trims the type and accepts object and array payloads", () => {
    expect(
      parseCreateEventInput({
        type: "  order.created  ",
        payload: { amount: 10 },
      }),
    ).toEqual({ type: "order.created", payload: { amount: 10 } });

    expect(
      parseCreateEventInput({ type: "order.created", payload: [1, "two"] }),
    ).toEqual({ type: "order.created", payload: [1, "two"] });
  });

  it.each([
    ["a missing type", { payload: {} }],
    ["an empty type", { type: "   ", payload: {} }],
    ["an overlong type", { type: "a".repeat(101), payload: {} }],
    ["a missing payload", { type: "order.created" }],
    ["a null payload", { type: "order.created", payload: null }],
    ["a string payload", { type: "order.created", payload: "text" }],
    ["a numeric payload", { type: "order.created", payload: 42 }],
    ["a boolean payload", { type: "order.created", payload: true }],
  ])("rejects %s", (_label, body) => {
    expect(() => parseCreateEventInput(body)).toThrow();
  });

  it.each([
    "id",
    "event_id",
    "user_id",
    "created_at",
    "updated_at",
    "secret",
    "signing_secret",
    "signing_secret_ciphertext",
    "unknown",
  ])("rejects client-supplied %s", (field) => {
    expect(() =>
      parseCreateEventInput({
        type: "order.created",
        payload: {},
        [field]: "client-supplied",
      }),
    ).toThrow();
  });

  it("rejects non-object bodies", () => {
    for (const body of [null, [], "event", 42, true, undefined]) {
      expect(() => parseCreateEventInput(body)).toThrow();
    }
  });
});
