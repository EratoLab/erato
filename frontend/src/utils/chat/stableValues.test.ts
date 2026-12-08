import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { isSameMessage, shallowEqual, useStableEntries } from "./stableValues";

import type { ChatMessage } from "@/components/ui/MessageList/MessageList";

const message: ChatMessage = {
  id: "m1",
  role: "assistant",
  content: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  sender: "assistant",
  authorId: "assistant",
  loading: { state: "typing" },
};
const missing = undefined as unknown as ChatMessage;

describe("stableValues", () => {
  it("never matches a missing key with an undefined value", () => {
    expect(
      shallowEqual(
        { canEdit: true, dialogOwnerId: undefined },
        { canEdit: true, isSharedDialog: true },
      ),
    ).toBe(false);
  });

  it("matches a message whose loading object was rebuilt unchanged", () => {
    expect(
      isSameMessage(message, { ...message, loading: { state: "typing" } }),
    ).toBe(true);
    expect(
      isSameMessage(message, { ...message, loading: { state: "done" } }),
    ).toBe(false);
  });

  it("treats a message replaced by a missing entry as changed", () => {
    expect(isSameMessage(message, missing)).toBe(false);
    expect(isSameMessage(missing, message)).toBe(false);
  });

  it("keeps a key such as __proto__ its own across updates", () => {
    const record = (entries: [string, { n: number }][]) =>
      Object.assign(
        Object.create(null) as Record<string, { n: number }>,
        Object.fromEntries(entries),
      );
    const { result, rerender } = renderHook(
      ({ value }) => useStableEntries(value, shallowEqual),
      { initialProps: { value: record([["__proto__", { n: 1 }]]) } },
    );
    rerender({
      value: record([
        ["__proto__", { n: 1 }],
        ["b", { n: 2 }],
      ]),
    });
    expect(Object.hasOwn(result.current, "__proto__")).toBe(true);
    expect(Object.keys(result.current)).toEqual(["__proto__", "b"]);

    const settled = result.current;
    rerender({
      value: record([
        ["__proto__", { n: 1 }],
        ["b", { n: 2 }],
      ]),
    });
    expect(result.current).toBe(settled);
  });
});
