import { act, render, renderHook, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePageCovered } from "./usePageCovered";

/** jsdom lays nothing out: an element counts as shown unless hidden. */
const shown = () =>
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
    this: Element,
  ) {
    const hidden = this.closest("[hidden]") !== null;
    return (hidden ? [] : [new DOMRect()]) as unknown as DOMRectList;
  });

function Composer({
  dialog,
  inert,
  seen,
}: {
  dialog?: "dialog" | "overlay" | "hidden";
  inert?: boolean;
  seen: (covered: boolean) => void;
}) {
  const composer = useRef<HTMLDivElement>(null);
  seen(usePageCovered(true, composer));
  return (
    <div inert={inert}>
      <div ref={composer} />
      {dialog &&
        createPortal(
          dialog === "overlay" ? (
            <div data-ui="modal-overlay" />
          ) : (
            <div role="dialog" hidden={dialog === "hidden"}>
              Preferences
            </div>
          ),
          document.body,
        )}
    </div>
  );
}

describe("usePageCovered", () => {
  beforeEach(() => {
    shown();
  });
  afterEach(() => vi.restoreAllMocks());

  it("is covered while a dialog or a page's overlay is shown, and not after", async () => {
    const seen = vi.fn();
    const { rerender } = render(<Composer seen={seen} />);
    expect(seen).toHaveBeenLastCalledWith(false);

    rerender(<Composer dialog="dialog" seen={seen} />);
    await waitFor(() => expect(seen).toHaveBeenLastCalledWith(true));

    rerender(<Composer seen={seen} />);
    await waitFor(() => expect(seen).toHaveBeenLastCalledWith(false));

    rerender(<Composer dialog="overlay" seen={seen} />);
    await waitFor(() => expect(seen).toHaveBeenLastCalledWith(true));
  });

  it("counts no hidden dialog, and the composer's own dialog does not cover it", async () => {
    const seen = vi.fn();
    const { unmount } = render(<Composer dialog="hidden" seen={seen} />);
    await act(() => new Promise((done) => setTimeout(done, 30)));
    expect(seen).toHaveBeenLastCalledWith(false);
    unmount();

    const inside = vi.fn();
    function Inside() {
      const composer = useRef<HTMLDivElement>(null);
      inside(usePageCovered(true, composer));
      return (
        <div role="dialog">
          <div ref={composer} />
        </div>
      );
    }
    render(<Inside />);
    await act(() => new Promise((done) => setTimeout(done, 30)));
    expect(inside).toHaveBeenLastCalledWith(false);
  });

  it("is not covered by menus, pickers, tooltips or toasts", async () => {
    const seen = vi.fn();
    render(<Composer seen={seen} />);
    const popups = ["menu", "listbox", "tooltip", "status", "alert"].map(
      (role) => {
        const popup = document.createElement("div");
        popup.setAttribute("role", role);
        document.body.append(popup);
        return popup;
      },
    );
    try {
      await act(() => new Promise((done) => setTimeout(done, 30)));
      expect(seen).toHaveBeenLastCalledWith(false);
    } finally {
      for (const popup of popups) popup.remove();
    }
  });

  it("is covered while the composer sits in an inert part of the page", async () => {
    const seen = vi.fn();
    const { rerender } = render(<Composer seen={seen} />);
    rerender(<Composer inert seen={seen} />);
    await waitFor(() => expect(seen).toHaveBeenLastCalledWith(true));
  });

  it("watches nothing where no native piece is drawn", () => {
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    const { result } = renderHook(() => usePageCovered(false));
    expect(result.current).toBe(false);
    expect(observe).not.toHaveBeenCalled();
  });
});
