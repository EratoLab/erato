import { describe, expect, it, vi } from "vitest";

import { placeholderContext } from "../placeholderContext";

vi.mock("@erato/frontend/library", () => ({
  waitingForConnectionText: () => "Waiting for the connection…",
}));

describe("placeholderContext", () => {
  it("says it waits for the connection while the send does", () => {
    expect(placeholderContext("temp-assistant-1", null, true)).toBe(
      "Waiting for the connection…",
    );
    expect(
      placeholderContext("temp-assistant-1", "Reading the email", true),
    ).toBe("Waiting for the connection…");
  });

  it("names what the host prepares otherwise", () => {
    expect(
      placeholderContext("temp-assistant-1", "Reading the email", false),
    ).toBe("Reading the email");
    expect(placeholderContext("temp-assistant-1", null, false)).toBeNull();
  });

  it("leaves a saved answer without a note", () => {
    expect(
      placeholderContext("assistant-1", "Reading the email", true),
    ).toBeNull();
  });
});
