import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { useDescribedPiece } from "./useDescribedPiece";

import type { DescribedPieceOptions } from "./useDescribedPiece";
import type { ShellIcon } from "@/lib/shell/icons/shellIcon";

// Icons draw at once here, as their name; `late` ones only when let go.
const drawing = vi.hoisted(() => ({
  late: new Set<string>(),
  release: (): void => {},
}));
vi.mock("@/lib/shell/icons/drawShellIcon", () => {
  const named = (icon: ShellIcon) => ("name" in icon ? icon.name : icon.iconId);
  let waiting: (() => void)[] = [];
  drawing.release = () => {
    drawing.late.clear();
    waiting.forEach((done) => done());
    waiting = [];
  };
  return {
    ICON_WAIT_MS: 0,
    drawnShellIcon: (icon: ShellIcon) =>
      drawing.late.has(named(icon)) ? undefined : { png: named(icon) },
    drawShellIcon: (icon: ShellIcon) =>
      drawing.late.has(named(icon))
        ? new Promise((done) => waiting.push(() => done({ png: named(icon) })))
        : Promise.resolve({ png: named(icon) }),
    drawShellIcons: () => Promise.resolve(),
  };
});

type Piece = { label: string; icon?: ShellIcon };
const piece = (label: string): Piece => ({ label, icon: { name: "pin" } });

const render = (initial: DescribedPieceOptions<Piece>) =>
  renderHook(
    (options: DescribedPieceOptions<Piece>) => useDescribedPiece(options),
    { initialProps: initial },
  );

const options = (
  described: Piece | null,
  more: Partial<DescribedPieceOptions<Piece>> = {},
): DescribedPieceOptions<Piece> => ({
  capability: "piece",
  version: 1,
  described,
  ...more,
});

describe("useDescribedPiece", () => {
  afterEach(() => {
    removeHostShell();
    drawing.late.clear();
  });

  it("keeps the web piece where the app offers none", () => {
    const { result } = render(options(piece("A")));
    expect(result.current).toEqual({
      drawn: false,
      drawnAs: null,
      shell: null,
      refused: false,
      answered: false,
    });
  });

  it.each([
    ["draws it", () => ({ set: true })],
    ["does not draw it", () => ({ set: false, unsupported: ["badge"] })],
    [
      "fails",
      () => {
        throw new Error("unavailable");
      },
    ],
  ])("says the app answered once it %s, and not before", async (_, answer) => {
    let reply: () => void = () => {};
    installHostShell(
      { piece: 1 },
      shellAnswers({
        "piece.set": () =>
          new Promise((resolve, reject) => {
            reply = () => {
              try {
                resolve(answer());
              } catch (error) {
                reject(error);
              }
            };
          }),
      }),
    );
    const { result } = render(options(piece("A")));
    await act(() => Promise.resolve());
    expect(result.current.answered).toBe(false);
    act(() => reply());
    await waitFor(() => expect(result.current.answered).toBe(true));
  });

  it("sends the piece with its icons drawn, once for the same drawing", async () => {
    const request = installHostShell(
      { piece: 1 },
      shellAnswers({ "piece.set": { set: true } }),
    );
    const a = piece("A");
    const { result, rerender } = render(options(a));
    await waitFor(() => expect(result.current.drawn).toBe(true));
    // What the app said it draws: the piece as the page described it.
    expect(result.current.drawnAs).toBe(a);
    expect(request).toHaveBeenCalledWith("piece.set", {
      label: "A",
      icon: { png: "pin" },
    });
    rerender(options({ ...a }));
    await act(() => Promise.resolve());
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("sends the piece again once an icon drawn late is there", async () => {
    drawing.late.add("pin");
    const request = installHostShell(
      { piece: 1 },
      shellAnswers({ "piece.set": { set: true } }),
    );
    render(options(piece("A")));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("piece.set", { label: "A" }),
    );
    act(() => drawing.release());
    await waitFor(() =>
      expect(request).toHaveBeenLastCalledWith("piece.set", {
        label: "A",
        icon: { png: "pin" },
      }),
    );
  });

  it("keeps the web piece for good once the app does not draw it", async () => {
    const request = installHostShell(
      { piece: 1 },
      shellAnswers({ "piece.set": { set: false, unsupported: ["badge"] } }),
    );
    const { result, rerender } = render(options(piece("A")));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    rerender(options(piece("B")));
    await act(() => Promise.resolve());
    expect(result.current.drawn).toBe(false);
    expect(result.current.refused).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("tries again with the next description after a refusal", async () => {
    let refuse = true;
    const request = installHostShell(
      { piece: 1 },
      shellAnswers({
        "piece.set": () => {
          if (refuse) throw new Error("unavailable");
          return { set: true };
        },
      }),
    );
    const { result, rerender } = render(options(piece("A")));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    refuse = false;
    rerender(options(piece("B")));
    await waitFor(() => expect(result.current.drawn).toBe(true));
  });

  it("hides the piece when the page shows its own, and when it leaves", async () => {
    const request = installHostShell(
      { piece: 1 },
      shellAnswers({ "piece.set": { set: true }, "piece.hide": null }),
    );
    const { result, rerender, unmount } = render(options(piece("A")));
    await waitFor(() => expect(result.current.drawn).toBe(true));
    rerender(options(null));
    await waitFor(() => expect(result.current.drawn).toBe(false));
    expect(request).toHaveBeenLastCalledWith("piece.hide");
    rerender(options(piece("B")));
    await waitFor(() => expect(result.current.drawn).toBe(true));
    unmount();
    expect(request).toHaveBeenLastCalledWith("piece.hide");
  });

  it("hands each event to its handler", () => {
    installHostShell(
      { piece: 1 },
      shellAnswers({ "piece.set": { set: true } }),
    );
    const chosen = vi.fn();
    render(options(piece("A"), { events: { "piece.chosen": chosen } }));
    emitHostShellEvent("piece.chosen", { menu: "row", itemId: "pin" });
    expect(chosen).toHaveBeenCalledWith({ menu: "row", itemId: "pin" });
  });
});
