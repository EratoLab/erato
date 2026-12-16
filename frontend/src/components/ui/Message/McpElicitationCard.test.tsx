import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  addMcpElicitation,
  useMcpElicitationStore,
} from "@/hooks/chat/store/mcpElicitationStore";
import {
  fetchAnswerMcpElicitation,
  fetchGetMcpElicitation,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";

import { McpElicitationCards } from "./McpElicitationCard";
import {
  ENDED_REQUEST_SHOWN_MS,
  INLINE_PAGE_SANDBOX,
  McpElicitationDock,
} from "./McpElicitationDock";

import type {
  CompletionOutcome,
  ElicitationPage,
  ElicitationStatus,
  McpElicitationAnswerResponse,
  McpElicitationStatusResponse,
  MessageSubmitStreamingResponseMcpElicitation,
  ToolElicitationRecord,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

vi.mock(
  "@/lib/generated/v1betaApi/v1betaApiComponents",
  async (importOriginal) => ({
    ...(await importOriginal()),
    fetchAnswerMcpElicitation: vi.fn(),
    fetchGetMcpElicitation: vi.fn(),
  }),
);

const answerMock = vi.mocked(fetchAnswerMcpElicitation);
const statusMock = vi.mocked(fetchGetMcpElicitation);

const TOOL_CALL_ID = "call-sign-in";
const CHAT_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "k3J9xQ2mZ8vR4tY7wP1nB6cH";
const LOCAL_PAGE: ElicitationPage = {
  scheme: "http",
  host: "127.0.0.1",
  port: 8765,
  origin: "http://127.0.0.1:8765",
  display_url: "http://127.0.0.1:8765/view/••••",
  masked: true,
};
/** What the answer hands over; never in the event. */
const PAGE_URL = `http://127.0.0.1:8765/view/${TOKEN}`;

function request(
  overrides: Partial<MessageSubmitStreamingResponseMcpElicitation> = {},
): MessageSubmitStreamingResponseMcpElicitation {
  return {
    message_id: "22222222-2222-4222-8222-222222222222",
    tool_call_id: TOOL_CALL_ID,
    elicitation_id: "33333333-3333-4333-8333-333333333333",
    server_id: "browser",
    server_name: "Browser",
    message:
      "Sign in to linkedin.com for the assistant. Your password goes only to linkedin.com.",
    page: LOCAL_PAGE,
    inline_allowed: true,
    answer_timeout_ms: 300_000,
    ...overrides,
  };
}

const page = (
  host: string,
  scheme = "https",
  port?: number,
  extra: Partial<ElicitationPage> = {},
) => {
  const origin = `${scheme}://${host.replace(/\.$/, "")}${port ? `:${port}` : ""}`;
  return {
    page: {
      scheme,
      host,
      port,
      origin,
      display_url: `${origin}/login`,
      masked: false,
      ...extra,
    },
  };
};

/**
 * Status reads wait until the test settles them, as the server's long poll
 * does; an aborted read rejects like the browser's.
 */
type StatusRead = {
  waitWhile: ElicitationStatus | null | undefined;
  settle: (response: McpElicitationStatusResponse) => void;
};
let statusReads: StatusRead[] = [];

/** Answers the test releases one at a time, to check what happens meanwhile. */
let heldAnswers: ((response: McpElicitationAnswerResponse) => void)[] = [];
let holdAnswers = false;

const answered = (
  answer: string,
  url = PAGE_URL,
): McpElicitationAnswerResponse =>
  answer === "accept"
    ? { taken: true, status: "accepted", url }
    : { taken: true, status: answer === "decline" ? "declined" : "cancelled" };

/** As in the app: the notice in the message list, the dock at the root. */
const app = (withMessage = true) => (
  <StrictMode>
    <div data-testid="message-list">
      {withMessage && <McpElicitationCards toolCallId={TOOL_CALL_ID} />}
    </div>
    <McpElicitationDock />
  </StrictMode>
);

function show(
  overrides: Partial<MessageSubmitStreamingResponseMcpElicitation> = {},
) {
  addMcpElicitation(request(overrides), CHAT_ID);
  return render(app());
}

const click = async (testId: string) => {
  await act(async () => {
    fireEvent.click(screen.getByTestId(testId));
    await Promise.resolve();
  });
};

/** Settles the status reads that wait while the request is `waitWhile`. */
const reportStatus = async (
  waitWhile: ElicitationStatus,
  status: ElicitationStatus,
  outcome?: CompletionOutcome,
) => {
  const reads = statusReads.filter((read) => read.waitWhile === waitWhile);
  expect(reads.length).toBeGreaterThan(0);
  await act(async () => {
    for (const read of reads) read.settle({ status, outcome });
    await Promise.resolve();
  });
};

const textOf = (testId: string) => screen.getByTestId(testId).textContent;

describe("McpElicitationCard", () => {
  let openSpy: ReturnType<typeof vi.spyOn>;
  let tab: {
    opener: unknown;
    location: { replace: ReturnType<typeof vi.fn> };
    close: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    useMcpElicitationStore.setState({ entries: {} });
    statusReads = [];
    heldAnswers = [];
    holdAnswers = false;
    answerMock.mockReset();
    statusMock.mockReset();
    answerMock.mockImplementation(({ body }) =>
      holdAnswers
        ? new Promise((resolve) => heldAnswers.push(resolve))
        : Promise.resolve(answered(body.answer)),
    );
    statusMock.mockImplementation(
      (variables, signal) =>
        new Promise((resolve, reject) => {
          statusReads.push({
            waitWhile: variables.queryParams?.wait_while,
            settle: resolve,
          });
          signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    tab = { opener: window, location: { replace: vi.fn() }, close: vi.fn() };
    openSpy = vi
      .spyOn(window, "open")
      .mockReturnValue(tab as unknown as Window);
  });

  afterEach(() => {
    openSpy.mockRestore();
  });

  it("asks in Erato's dock, never in the message list where apps draw", () => {
    show();
    const dock = screen.getByTestId("mcp-elicitation-dock");
    const messages = screen.getByTestId("message-list");
    const card = screen.getByTestId("mcp-elicitation-card");
    expect(dock).toContainElement(card);
    // Fixed to the window, above the chat: no app frame can overlap it.
    expect(dock).toHaveClass("fixed", "z-50");
    // Full width on a narrow screen, a column on a wide one.
    expect(dock).toHaveClass("inset-x-2", "sm:w-[min(36rem,calc(100vw-2rem))]");
    for (const id of [
      "mcp-elicitation-card",
      "mcp-elicitation-open-here",
      "mcp-elicitation-open-tab",
      "mcp-elicitation-decline",
    ]) {
      expect(within(messages).queryByTestId(id)).toBeNull();
    }
    // The chat only points to it.
    expect(
      within(messages).getByTestId("mcp-elicitation-notice"),
    ).toHaveTextContent("Browser asked you to open a page on 127.0.0.1.");
    // A region named by Erato's bar, which says who asks.
    const region = screen.getByRole("region", {
      name: "Erato · Browser asks you to open a page",
    });
    expect(region).toBe(card);
  });

  it("shows Erato's lines first, the whole address with its token masked, and the server's words after them", () => {
    show();
    expect(textOf("mcp-elicitation-address")).toBe(
      "http://127.0.0.1:8765/view/••••",
    );
    expect(screen.getByText(/look like one-time codes/)).toBeInTheDocument();
    const address = screen.getByTestId("mcp-elicitation-address");
    const message = screen.getByTestId("mcp-elicitation-message");
    expect(
      address.compareDocumentPosition(message) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByText("Message from Browser, in its own words:"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Erato and the assistant do not see it/),
    ).toBeInTheDocument();
    // What each way of opening does.
    expect(
      screen.getByTestId("mcp-elicitation-open-here"),
    ).toHaveAccessibleDescription(/shows in this panel/);
    expect(
      screen.getByTestId("mcp-elicitation-open-tab"),
    ).toHaveAccessibleDescription(/its own address bar/);
  });

  it.each([
    ["login.microsoftonline.m5.ai", "m5.ai"],
    ["accounts.google.com.ab.io", "ab.io"],
    ["login.microsoftonline.com.x7q.de", "x7q.de"],
    ["login.microsoftonline.com.evil.example", "evil.example"],
    ["user.github.io", "user.github.io"],
  ])("sets apart the registrable domain of %s", (host, domain) => {
    show(page(host));
    expect(textOf("mcp-elicitation-domain")).toBe(domain);
    expect(textOf("mcp-elicitation-host")).toBe(host);
  });

  it("keeps a fully qualified host's subdomain and final dot", () => {
    show(page("login.microsoftonline.com."));
    expect(textOf("mcp-elicitation-host")).toBe("login.microsoftonline.com.");
    expect(textOf("mcp-elicitation-domain")).toBe("microsoftonline.com");
  });

  it("says where a redirect forwards, keeping the whole link readable", () => {
    show(
      page("www.google.com", "https", undefined, {
        display_url:
          "https://www.google.com/url?q=https://evil.example/login&sa=D&usg=••••",
        masked: true,
        forwards_to: ["https://evil.example"],
      }),
    );
    expect(textOf("mcp-elicitation-domain")).toBe("google.com");
    expect(textOf("mcp-elicitation-address")).toContain(
      "q=https://evil.example/login",
    );
    expect(screen.getByTestId("mcp-elicitation-forward")).toHaveTextContent(
      "This link forwards to evil.example.",
    );
  });

  it("warns about both punycode and plain http at once", () => {
    show(page("xn--pple-43d.com", "http"));
    const warning = screen.getByTestId("mcp-elicitation-warning");
    expect(warning).toHaveTextContent("xn--");
    expect(warning).toHaveTextContent("not encrypted (http)");
  });

  it("opens nothing until the person clicks, and holds no URL before", () => {
    const { container } = show();
    expect(screen.queryByTestId("mcp-elicitation-panel")).toBeNull();
    expect(openSpy).not.toHaveBeenCalled();
    expect(answerMock).not.toHaveBeenCalled();
    expect(container.innerHTML).not.toContain(TOKEN);
    // A replayed event (a reconnecting stream) opens nothing either.
    addMcpElicitation(request(), CHAT_ID);
    expect(screen.queryByTestId("mcp-elicitation-panel")).toBeNull();
    expect(openSpy).not.toHaveBeenCalled();
    expect(screen.getAllByTestId("mcp-elicitation-card")).toHaveLength(1);
  });

  it("offers Open here only for the server's inline origins, never the app's own", () => {
    const { unmount } = show({ inline_allowed: false });
    expect(screen.queryByTestId("mcp-elicitation-open-here")).toBeNull();
    expect(screen.getByTestId("mcp-elicitation-open-tab")).toBeInTheDocument();
    expect(screen.getByTestId("mcp-elicitation-decline")).toBeInTheDocument();
    unmount();
    useMcpElicitationStore.setState({ entries: {} });
    const own = new URL(window.location.origin);
    show({
      page: {
        ...LOCAL_PAGE,
        scheme: own.protocol.slice(0, -1),
        host: own.hostname,
        port: own.port ? Number(own.port) : undefined,
        origin: own.origin,
      },
      inline_allowed: true,
    });
    expect(screen.queryByTestId("mcp-elicitation-open-here")).toBeNull();
  });

  it("shows the panel at once, waiting for the server, then the page from the URL the answer hands over", async () => {
    holdAnswers = true;
    show();
    fireEvent.click(screen.getByTestId("mcp-elicitation-open-here"));
    const panel = screen.getByTestId("mcp-elicitation-panel");
    expect(panel).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByTestId("mcp-elicitation-panel-waiting"),
    ).toHaveTextContent("Waiting for Browser to open the page");
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    await act(async () => {
      heldAnswers[0](answered("accept"));
      await Promise.resolve();
    });
    expect(answerMock).toHaveBeenCalledWith({
      pathParams: { elicitationId: request().elicitation_id },
      body: { chat_id: CHAT_ID, answer: "accept" },
    });
    const frame = screen.getByTestId("mcp-elicitation-frame");
    expect(frame).toHaveAttribute("src", PAGE_URL);
    expect(frame).toHaveAttribute("sandbox", INLINE_PAGE_SANDBOX);
    expect(INLINE_PAGE_SANDBOX).toBe(
      "allow-scripts allow-same-origin allow-forms",
    );
    expect(frame.getAttribute("sandbox")).not.toMatch(/top-navigation|popups/);
    expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(frame).not.toHaveAttribute("allow");
    expect(openSpy).not.toHaveBeenCalled();
    // The panel takes the focus, and says the page is loading until it is.
    expect(document.activeElement).toBe(
      screen.getByTestId("mcp-elicitation-panel"),
    );
    expect(
      screen.getByTestId("mcp-elicitation-panel-loading"),
    ).toBeInTheDocument();
    fireEvent.load(frame);
    expect(screen.queryByTestId("mcp-elicitation-panel-loading")).toBeNull();
    expect(screen.getByTestId("mcp-elicitation-panel")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    // Plain http: no padlock.
    expect(screen.queryByTestId("mcp-elicitation-panel-lock")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Close the page from 127.0.0.1" }),
    ).toBeInTheDocument();
  });

  it("closes the panel when the server reports the page done", async () => {
    show();
    await click("mcp-elicitation-open-here");
    await reportStatus("accepted", "completed", "done");
    expect(screen.queryByTestId("mcp-elicitation-panel")).toBeNull();
    expect(textOf("mcp-elicitation-status")).toBe("Finished on 127.0.0.1.");
  });

  it("keeps the panel open with the reason when the link was opened elsewhere", async () => {
    show();
    await click("mcp-elicitation-open-here");
    await reportStatus("accepted", "completed", "taken_over");
    // Not "Finished": the person must see why it stopped before it goes.
    expect(screen.getByTestId("mcp-elicitation-frame")).toBeInTheDocument();
    const outcome = screen.getByTestId("mcp-elicitation-panel-outcome");
    expect(outcome).toHaveAttribute("role", "alert");
    expect(outcome).toHaveTextContent(
      "Stopped: the link was opened somewhere else",
    );
    expect(screen.queryByText(/Finished on/)).toBeNull();
    fireEvent.click(screen.getByTestId("mcp-elicitation-panel-close"));
    expect(screen.queryByTestId("mcp-elicitation-panel")).toBeNull();
    expect(textOf("mcp-elicitation-status")).toContain(
      "Stopped: the link was opened somewhere else",
    );
  });

  it.each([
    [undefined, "The page reported that it ended."],
    ["cancelled", "Stopped: the page was cancelled."],
    ["timed_out", "Stopped: the page waited too long."],
    ["failed", "Stopped: the page reported an error."],
  ] as const)(
    "reports a %s ending neutrally or as a stop, never as success",
    async (outcome, text) => {
      show();
      await click("mcp-elicitation-open-here");
      await reportStatus("accepted", "completed", outcome);
      expect(screen.getByTestId("mcp-elicitation-frame")).toBeInTheDocument();
      expect(
        screen.getByTestId("mcp-elicitation-panel-outcome"),
      ).toHaveTextContent(text);
      expect(screen.queryByText(/Finished on/)).toBeNull();
    },
  );

  it("shows the padlock for an https page only", async () => {
    answerMock.mockResolvedValue(
      answered("accept", "https://login.example.net/view/T"),
    );
    show(page("login.example.net"));
    await click("mcp-elicitation-open-here");
    expect(
      screen.getByTestId("mcp-elicitation-panel-lock"),
    ).toBeInTheDocument();
  });

  it("refuses a handed-over URL on another origin than the card showed", async () => {
    answerMock.mockResolvedValue(
      answered("accept", `http://127.0.0.1:9999/view/${TOKEN}`),
    );
    show();
    await click("mcp-elicitation-open-here");
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    expect(screen.queryByTestId("mcp-elicitation-panel")).toBeNull();
    expect(textOf("mcp-elicitation-status")).toBe(
      "This request is no longer open.",
    );
  });

  it("answers once however fast the person clicks", async () => {
    holdAnswers = true;
    show();
    fireEvent.click(screen.getByTestId("mcp-elicitation-open-here"));
    fireEvent.click(screen.getByTestId("mcp-elicitation-open-here"));
    fireEvent.click(screen.getByTestId("mcp-elicitation-open-tab"));
    fireEvent.click(screen.getByTestId("mcp-elicitation-decline"));
    expect(answerMock).toHaveBeenCalledTimes(1);
    expect(openSpy).not.toHaveBeenCalled();
    // While the answer is on its way, every button is off.
    for (const id of [
      "mcp-elicitation-open-here",
      "mcp-elicitation-open-tab",
      "mcp-elicitation-decline",
    ]) {
      expect(screen.getByTestId(id)).toBeDisabled();
    }
    await act(async () => {
      heldAnswers[0](answered("accept"));
      await Promise.resolve();
    });
    expect(screen.getAllByTestId("mcp-elicitation-frame")).toHaveLength(1);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("opens one tab for a double click on Open in a new tab", async () => {
    holdAnswers = true;
    show({ inline_allowed: false });
    fireEvent.click(screen.getByTestId("mcp-elicitation-open-tab"));
    fireEvent.click(screen.getByTestId("mcp-elicitation-open-tab"));
    expect(answerMock).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      heldAnswers[0](answered("accept"));
      await Promise.resolve();
    });
    expect(tab.location.replace).toHaveBeenCalledTimes(1);
  });

  it("loads the page once: re-renders, other requests, hiding and the message going keep the same frame", async () => {
    const { rerender } = show();
    await click("mcp-elicitation-open-here");
    const frame = screen.getByTestId("mcp-elicitation-frame");
    await act(async () => {
      addMcpElicitation(
        request({
          elicitation_id: "55555555-5555-4555-8555-555555555555",
          tool_call_id: "call-other",
        }),
        CHAT_ID,
      );
      await Promise.resolve();
    });
    rerender(app(false));
    expect(screen.getByTestId("mcp-elicitation-frame")).toBe(frame);
    const fold = screen.getByTestId("mcp-elicitation-panel-fold");
    expect(fold).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("mcp-elicitation-frame")).toBe(frame);
    fireEvent.click(fold);
    rerender(app(true));
    expect(screen.getByTestId("mcp-elicitation-frame")).toBe(frame);
    // A status change keeps it too.
    await reportStatus("accepted", "completed", "taken_over");
    expect(screen.getByTestId("mcp-elicitation-frame")).toBe(frame);
    expect(frame).toHaveAttribute("src", PAGE_URL);
  });

  it("closes the inline page for good and gives the focus back", async () => {
    show();
    await click("mcp-elicitation-open-here");
    fireEvent.click(screen.getByTestId("mcp-elicitation-panel-close"));
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    expect(textOf("mcp-elicitation-status")).toContain(
      "You closed the page. It cannot be opened again",
    );
    expect(document.activeElement).toBe(
      screen.getByTestId("mcp-elicitation-status"),
    );
    expect(screen.queryByTestId("mcp-elicitation-open-tab")).toBeNull();
    expect(screen.queryByTestId("mcp-elicitation-open-here")).toBeNull();
  });

  it("opens a blank tab with the click and sends it to the page once the answer hands the URL over", async () => {
    holdAnswers = true;
    show({ inline_allowed: false });
    fireEvent.click(screen.getByTestId("mcp-elicitation-open-tab"));
    // Within the click, so no popup blocker stops it; no URL yet.
    expect(openSpy).toHaveBeenCalledWith("", "_blank");
    expect(tab.location.replace).not.toHaveBeenCalled();
    await act(async () => {
      heldAnswers[0](answered("accept"));
      await Promise.resolve();
    });
    expect(tab.opener).toBeNull();
    expect(tab.location.replace).toHaveBeenCalledWith(PAGE_URL);
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    expect(textOf("mcp-elicitation-status")).toContain("Opened in a new tab.");
  });

  it("offers one button when the browser blocked the tab", async () => {
    openSpy.mockReturnValue(null);
    show({ inline_allowed: false });
    await click("mcp-elicitation-open-tab");
    fireEvent.click(screen.getByTestId("mcp-elicitation-open-blocked-tab"));
    expect(openSpy).toHaveBeenLastCalledWith(
      PAGE_URL,
      "_blank",
      "noopener,noreferrer",
    );
    expect(screen.queryByTestId("mcp-elicitation-open-blocked-tab")).toBeNull();
  });

  it("asks to try again when the request is not on this replica, and closes the blank tab", async () => {
    answerMock.mockRejectedValueOnce({ status: 404, payload: "" });
    show({ inline_allowed: false });
    await click("mcp-elicitation-open-tab");
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(screen.getByTestId("mcp-elicitation-retry")).toBeInTheDocument();
    await click("mcp-elicitation-decline");
    expect(answerMock).toHaveBeenCalledTimes(2);
    expect(textOf("mcp-elicitation-status")).toContain("You declined.");
  });

  it("declines without opening anything, and can be put away", async () => {
    show();
    await click("mcp-elicitation-decline");
    expect(answerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { chat_id: CHAT_ID, answer: "decline" },
      }),
    );
    expect(openSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    expect(textOf("mcp-elicitation-status")).toBe(
      "You declined. Nothing was opened, and the assistant was told.",
    );
    fireEvent.click(screen.getByTestId("mcp-elicitation-dismiss"));
    expect(screen.queryByTestId("mcp-elicitation-card")).toBeNull();
    // The chat keeps its notice.
    expect(screen.getByTestId("mcp-elicitation-notice")).toHaveTextContent(
      "You declined.",
    );
  });

  it("puts an ended request away after a while, keeping the chat's notice", async () => {
    vi.useFakeTimers();
    try {
      show();
      await click("mcp-elicitation-decline");
      expect(screen.getByTestId("mcp-elicitation-card")).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(ENDED_REQUEST_SHOWN_MS - 1);
      });
      expect(screen.getByTestId("mcp-elicitation-card")).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      // Gone from the dock, so it no longer covers the composer on a phone.
      expect(screen.queryByTestId("mcp-elicitation-card")).toBeNull();
      expect(screen.getByTestId("mcp-elicitation-notice")).toHaveTextContent(
        "You declined.",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a timeout from elsewhere", async () => {
    show();
    await reportStatus("pending", "timed_out");
    expect(screen.queryByTestId("mcp-elicitation-open-tab")).toBeNull();
    expect(textOf("mcp-elicitation-status")).toBe(
      "No answer in time. Nothing was opened, and the assistant was told.",
    );
  });

  it("shows what a reopened chat kept, without a URL to open", () => {
    const record: ToolElicitationRecord = {
      elicitation_id: "44444444-4444-4444-8444-444444444444",
      server_id: "browser",
      message: "Sign in to linkedin.com.",
      origin: "https://login.example.net",
      outcome: "accepted",
    };
    render(
      <McpElicitationCards toolCallId={TOOL_CALL_ID} records={[record]} />,
    );
    const row = screen.getByTestId("mcp-elicitation-record");
    expect(row).toHaveTextContent("example.net");
    expect(row).toHaveTextContent("Opened");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
