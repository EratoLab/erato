import { act, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { resetStartHolds, startHolds } from "@/lib/startHolds";
import { expectStartReport, resetStartPhase } from "@/lib/startPhase";
import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { useNativeTopBarButtons, useTopBarButton } from "./useTopBarButtons";

import type { TopBarButtonOptions } from "./useTopBarButtons";
import type { TopBarButtonKind } from "@/lib/shell/contract/topBarButtons";

vi.mock("@/lib/shell/useThemeColors", () => ({
  useAccentColors: (wanted: boolean) =>
    wanted ? { accent: "#0b5b6b", onAccent: "#ffffff" } : null,
}));

let frames: FrameRequestCallback[] = [];
const flushFrames = () =>
  act(() => {
    for (let i = 0; frames.length > 0 && i < 100; i += 1) {
      const next = frames;
      frames = [];
      for (const frame of next) frame(0);
    }
  });

function PageButton({
  kind,
  button,
}: {
  kind: TopBarButtonKind;
  button: TopBarButtonOptions | null;
}) {
  const element = useRef<HTMLButtonElement>(null);
  const appDraws = useTopBarButton(kind, element, button);
  return (
    <button ref={element} data-testid={kind} data-app-draws={appDraws}>
      {kind}
    </button>
  );
}

function Row({
  kitRow = false,
  panel,
  share,
}: {
  kitRow?: boolean;
  panel: TopBarButtonOptions | null;
  share: TopBarButtonOptions | null;
}) {
  useNativeTopBarButtons({ kitRow });
  return (
    <>
      <PageButton kind="share" button={share} />
      <PageButton kind="panel" button={panel} />
    </>
  );
}

const panel = (onTap = vi.fn()): TopBarButtonOptions => ({
  label: "expand sidebar, 2 chats need attention",
  badge: 2,
  onTap,
});
const share = (onTap = vi.fn()): TopBarButtonOptions => ({
  label: "Shared",
  active: true,
  onTap,
});

const sets = (request: ReturnType<typeof installHostShell>) =>
  request.mock.calls.filter(([method]) => method === "topBarButtons.set");

describe("the page's round buttons over its top", () => {
  beforeEach(() => {
    frames = [];
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => DOMRect.fromRect({ x: 16, y: 67, width: 40, height: 40 }),
    );
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
      frames.push(frame);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });
  afterEach(() => {
    removeHostShell();
    vi.restoreAllMocks();
  });

  it("go to an app that draws them, in the row's order, and its taps come back", async () => {
    const request = installHostShell(
      { topBarButtons: 1 },
      shellAnswers({ "topBarButtons.set": { set: true } }),
    );
    const tapPanel = vi.fn();
    const tapShare = vi.fn();
    render(<Row panel={panel(tapPanel)} share={share(tapShare)} />);
    flushFrames();

    await waitFor(() => expect(sets(request).length).toBeGreaterThan(0));
    const [, described] = sets(request).at(-1) as [
      string,
      { buttons: Record<string, unknown>[] },
    ];
    expect(described.buttons.map(({ kind }) => kind)).toEqual([
      "panel",
      "share",
    ]);
    expect(described.buttons[0]).toMatchObject({
      label: "expand sidebar, 2 chats need attention",
      badge: 2,
      box: { x: 16, y: 67, width: 40, height: 40 },
    });
    expect(described.buttons[1]).toMatchObject({ active: true });
    // Drawn by the app, the page's own keep their place unseen.
    await waitFor(() =>
      expect(screen.getByTestId("panel")).toHaveAttribute(
        "data-app-draws",
        "true",
      ),
    );

    act(() => emitHostShellEvent("topBarButtons.tapped", { kind: "share" }));
    expect(tapShare).toHaveBeenCalledTimes(1);
    expect(tapPanel).not.toHaveBeenCalled();
  });

  it("hold a covering app's start until the app draws each button the page shows", async () => {
    resetStartPhase();
    expectStartReport();
    onTestFinished(() => {
      resetStartHolds();
      resetStartPhase();
    });
    const answers: ((answer: unknown) => void)[] = [];
    const request = installHostShell(
      { topBarButtons: 1 },
      shellAnswers({
        "topBarButtons.set": () =>
          new Promise((resolve) => answers.push(resolve)),
      }),
    );
    const view = render(<Row panel={panel()} share={null} />);
    // From before the button's place has stood.
    expect(startHolds()).toEqual(["topBarButtons"]);
    flushFrames();
    await waitFor(() => expect(sets(request)).toHaveLength(1));
    expect(startHolds()).toEqual(["topBarButtons"]);
    await act(async () => answers[0]({ set: true }));
    await waitFor(() => expect(startHolds()).toEqual([]));

    // A button the page shows later (a resumed chat's Share) holds it too.
    view.rerender(<Row panel={panel()} share={share()} />);
    expect(startHolds()).toEqual(["topBarButtons"]);
    flushFrames();
    await waitFor(() => expect(sets(request)).toHaveLength(2));
    expect(startHolds()).toEqual(["topBarButtons"]);
    await act(async () => answers[1]({ set: true }));
    await waitFor(() => expect(startHolds()).toEqual([]));
  });

  it("hold no start for an app that cannot draw them, or a kit's row", async () => {
    resetStartPhase();
    expectStartReport();
    onTestFinished(() => {
      resetStartHolds();
      resetStartPhase();
    });
    const request = installHostShell(
      { topBarButtons: 1 },
      shellAnswers({ "topBarButtons.set": { set: false } }),
    );
    const view = render(<Row kitRow panel={panel()} share={share()} />);
    expect(startHolds()).toEqual([]);

    view.rerender(<Row panel={panel()} share={share()} />);
    flushFrames();
    await waitFor(() => expect(sets(request).length).toBeGreaterThan(0));
    await waitFor(() => expect(startHolds()).toEqual([]));
  });

  it("describe only the buttons the page shows", async () => {
    const request = installHostShell(
      { topBarButtons: 1 },
      shellAnswers({ "topBarButtons.set": { set: true } }),
    );
    render(<Row panel={panel()} share={null} />);
    flushFrames();
    await waitFor(() => expect(sets(request).length).toBeGreaterThan(0));
    const [, described] = sets(request).at(-1) as [
      string,
      { buttons: { kind: string }[] },
    ];
    expect(described.buttons.map(({ kind }) => kind)).toEqual(["panel"]);
    expect(screen.getByTestId("share")).toHaveAttribute(
      "data-app-draws",
      "false",
    );
  });

  it("stay the page's where a kit fills the row", async () => {
    const request = installHostShell(
      { topBarButtons: 1 },
      shellAnswers({ "topBarButtons.set": { set: true } }),
    );
    render(<Row kitRow panel={panel()} share={share()} />);
    flushFrames();
    await act(async () => {});
    expect(sets(request)).toEqual([]);
    expect(screen.getByTestId("panel")).toHaveAttribute(
      "data-app-draws",
      "false",
    );
  });

  it("stay the page's where the app answers that it cannot draw them", async () => {
    const request = installHostShell(
      { topBarButtons: 1 },
      shellAnswers({
        "topBarButtons.set": { set: false, unsupported: ["buttons[0].badge"] },
      }),
    );
    render(<Row panel={panel()} share={share()} />);
    flushFrames();
    await waitFor(() => expect(sets(request).length).toBeGreaterThan(0));
    await act(async () => {});
    expect(screen.getByTestId("panel")).toHaveAttribute(
      "data-app-draws",
      "false",
    );
  });

  it("step aside while a dialog of the page's covers them", async () => {
    // jsdom lays nothing out; a dialog in the document counts as shown.
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      new DOMRect(0, 0, 1, 1),
    ] as unknown as DOMRectList);
    const request = installHostShell(
      { topBarButtons: 1 },
      shellAnswers({
        "topBarButtons.set": { set: true },
        "topBarButtons.hide": null,
      }),
    );
    render(<Row panel={panel()} share={share()} />);
    flushFrames();
    await waitFor(() => expect(sets(request).length).toBeGreaterThan(0));

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    act(() => document.body.append(dialog));
    await act(async () => {});
    flushFrames();
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("topBarButtons.hide"),
    );
    dialog.remove();
  });

  it("measure nothing and ask nothing where no app draws them", async () => {
    const request = installHostShell({ systemMenus: 1 });
    render(<Row panel={panel()} share={share()} />);
    expect(frames).toEqual([]);
    await act(async () => {});
    expect(request).not.toHaveBeenCalled();
  });
});
