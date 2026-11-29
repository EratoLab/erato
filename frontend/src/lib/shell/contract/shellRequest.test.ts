import { describe, expect, it, vi } from "vitest";

import { requestShell } from "./shellRequest";

import type { HostShell } from "@/lib/hostShell";

type PieceRequest =
  | { method: "piece.set"; params: { label: string } }
  | { method: "piece.focus"; params?: { select: boolean } }
  | { method: "piece.hide" };

describe("requestShell", () => {
  it("sends each method with the parameters its contract gives it", () => {
    const request = vi.fn(() => Promise.resolve(null));
    const shell: HostShell = { capabilities: {}, request, on: () => () => {} };
    const requestPiece = requestShell<PieceRequest>();
    void requestPiece(shell, "piece.set", { label: "A" });
    void requestPiece(shell, "piece.focus");
    void requestPiece(shell, "piece.focus", { select: true });
    void requestPiece(shell, "piece.hide");
    // @ts-expect-error -- a method without parameters takes none
    void requestPiece(shell, "piece.hide", {});
    // @ts-expect-error -- a method's parameters are required where its contract has them
    void requestPiece(shell, "piece.set");
    expect(request.mock.calls).toEqual([
      ["piece.set", { label: "A" }],
      ["piece.focus"],
      ["piece.focus", { select: true }],
      ["piece.hide"],
      ["piece.hide", {}],
      ["piece.set"],
    ]);
  });
});
