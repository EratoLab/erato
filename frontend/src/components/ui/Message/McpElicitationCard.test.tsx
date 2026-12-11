import { act, fireEvent, render, screen } from "@testing-library/react";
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
import { INLINE_PAGE_SANDBOX, McpElicitationDock } from "./McpElicitationDock";

import type {
  ElicitationPage,
  ElicitationStatus,
  McpElicitationAnswerResponse,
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
const LOCAL_PAGE: ElicitationPage = {
  scheme: "http",
  host: "127.0.0.1",
  port: 8765,
  origin: "http://127.0.0.1:8765",
  more: true,
};
/** What the answer hands over; never in the event. */
const PAGE_URL = "http://127.0.0.1:8765/view/ONE-TIME-TOKEN";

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

const page = (host: string, scheme = "https", port?: number) => ({
  page: {
    scheme,
    host,
    port,
    origin: `${scheme}://${host.replace(/\.$/, "")}${port ? `:${port}` : ""}`,
    more: true,
  },
});

/**
 * Status reads wait until the test settles them, as the server's long poll
 * does; an aborted read rejects like the browser's.
 */
type StatusRead = {
  waitWhile: ElicitationStatus | null | undefined;
  settle: (status: ElicitationStatus) => void;
};
let statusReads: StatusRead[] = [];

/** Answers the test releases one at a time, to check what clicks do meanwhile. */
let heldAnswers: ((response: McpElicitationAnswerResponse) => void)[] = [];
let holdAnswers = false;

const answered = (
  answer: string,
  url = PAGE_URL,
): McpElicitationAnswerResponse =>
  answer === "accept"
    ? { taken: true, status: "accepted", url }
    : { taken: true, status: answer === "decline" ? "declined" : "cancelled" };

function show(
  overrides: Partial<MessageSubmitStreamingResponseMcpElicitation> = {},
) {
  addMcpElicitation(request(overrides), CHAT_ID);
  // As in the app: the card in the message, the dock mounted once with the app.
  return render(
    <StrictMode>
      <McpElicitationCards toolCallId={TOOL_CALL_ID} />
      <McpElicitationDock />
    </StrictMode>,
  );
}

const click = async (testId: string) => {
  await act(async () => {
    fireEvent.click(screen.getByTestId(testId));
    await Promise.resolve();
  });
};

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
            settle: (status) => resolve({ status }),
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

  it("shows Erato's lines first: who asks, the domain set apart, and the server's words after them", () => {
    show({
      ...page("login.microsoftonline.m5.ai"),
      inline_allowed: false,
    });
    expect(
      screen.getByText("Browser asks you to open a page"),
    ).toBeInTheDocument();
    // The look-alike reads as the domain that controls it, in bold.
    const domain = screen.getByTestId("mcp-elicitation-domain");
    expect(domain).toHaveTextContent(/^m5\.ai$/);
    expect(domain.tagName).toBe("STRONG");
    expect(screen.getByTestId("mcp-elicitation-host")).toHaveTextContent(
      "login.microsoftonline.m5.ai",
    );
    expect(screen.getByTestId("mcp-elicitation-address")).toHaveTextContent(
      "https://login.microsoftonline.m5.ai/…",
    );
    // The server's message comes after Erato's address block.
    const address = screen.getByTestId("mcp-elicitation-address");
    const message = screen.getByTestId("mcp-elicitation-message");
    expect(
      address.compareDocumentPosition(message) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("Message from Browser:")).toBeInTheDocument();
  });

  it.each([
    ["accounts.google.com.ab.io", "ab.io"],
    ["login.microsoftonline.com.x7q.de", "x7q.de"],
    ["login.microsoftonline.com.evil.example", "evil.example"],
    ["user.github.io", "user.github.io"],
  ])("sets apart the registrable domain of %s", (host, domain) => {
    show(page(host));
    expect(screen.getByTestId("mcp-elicitation-domain")).toHaveTextContent(
      new RegExp(`^${domain.replace(/\./g, "\\.")}$`),
    );
    expect(screen.getByTestId("mcp-elicitation-host")).toHaveTextContent(host);
  });

  it("keeps a fully qualified host's subdomain and final dot", () => {
    show(page("login.microsoftonline.com."));
    expect(screen.getByTestId("mcp-elicitation-host")).toHaveTextContent(
      /^login\.microsoftonline\.com\.$/,
    );
    expect(screen.getByTestId("mcp-elicitation-domain")).toHaveTextContent(
      /^microsoftonline\.com$/,
    );
  });

  it("warns about both punycode and plain http at once", () => {
    show(page("xn--pple-43d.com", "http"));
    const warning = screen.getByTestId("mcp-elicitation-warning");
    expect(warning).toHaveTextContent("xn--");
    expect(warning).toHaveTextContent("not encrypted (http)");
  });

  it("opens nothing until the person clicks, and never holds the URL before", () => {
    const { container } = show();
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    expect(openSpy).not.toHaveBeenCalled();
    expect(answerMock).not.toHaveBeenCalled();
    expect(container.innerHTML).not.toContain("ONE-TIME-TOKEN");
    // A replayed event (a reconnecting stream) opens nothing either.
    addMcpElicitation(request(), CHAT_ID);
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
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
        scheme: own.protocol.slice(0, -1),
        host: own.hostname,
        port: own.port ? Number(own.port) : undefined,
        origin: own.origin,
        more: true,
      },
      inline_allowed: true,
    });
    expect(screen.queryByTestId("mcp-elicitation-open-here")).toBeNull();
  });

  it("opens the page inside the chat with the URL the answer hands over, then closes it when the server reports it done", async () => {
    show();
    await click("mcp-elicitation-open-here");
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
    const panel = screen.getByTestId("mcp-elicitation-panel");
    expect(panel).toHaveTextContent("127.0.0.1:8765");
    // Plain http: no padlock.
    expect(screen.queryByTestId("mcp-elicitation-panel-lock")).toBeNull();

    const following = statusReads.filter(
      (read) => read.waitWhile === "accepted",
    );
    expect(following.length).toBeGreaterThan(0);
    await act(async () => {
      for (const read of following) read.settle("completed");
      await Promise.resolve();
    });
    expect(screen.queryByTestId("mcp-elicitation-panel")).toBeNull();
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "Finished on 127.0.0.1.",
    );
  });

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
      answered("accept", "http://127.0.0.1:9999/view/ONE-TIME-TOKEN"),
    );
    show();
    await click("mcp-elicitation-open-here");
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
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

  it("loads the page once: re-renders, other requests, folding and a re-shown card keep the same frame", async () => {
    const { rerender } = show();
    await click("mcp-elicitation-open-here");
    const frame = screen.getByTestId("mcp-elicitation-frame");
    // The choice is made: the other way to open is gone.
    expect(screen.queryByTestId("mcp-elicitation-open-tab")).toBeNull();
    expect(screen.queryByTestId("mcp-elicitation-open-here")).toBeNull();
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
    rerender(
      <StrictMode>
        {null}
        <McpElicitationDock />
      </StrictMode>,
    );
    expect(screen.getByTestId("mcp-elicitation-frame")).toBe(frame);
    fireEvent.click(screen.getByTestId("mcp-elicitation-panel-fold"));
    expect(screen.getByTestId("mcp-elicitation-frame")).toBe(frame);
    expect(frame).toHaveClass("hidden");
    fireEvent.click(screen.getByTestId("mcp-elicitation-panel-fold"));
    rerender(
      <StrictMode>
        <McpElicitationCards toolCallId={TOOL_CALL_ID} />
        <McpElicitationDock />
      </StrictMode>,
    );
    expect(screen.getByTestId("mcp-elicitation-frame")).toBe(frame);
    expect(screen.getAllByTestId("mcp-elicitation-frame")).toHaveLength(1);
    expect(frame).toHaveAttribute("src", PAGE_URL);
  });

  it("closes the panel on completion while the person is elsewhere in the app", async () => {
    const { rerender } = show();
    await click("mcp-elicitation-open-here");
    rerender(
      <StrictMode>
        {null}
        <McpElicitationDock />
      </StrictMode>,
    );
    expect(screen.getByTestId("mcp-elicitation-frame")).toBeInTheDocument();
    const following = statusReads.filter(
      (read) => read.waitWhile === "accepted",
    );
    await act(async () => {
      for (const read of following) read.settle("completed");
      await Promise.resolve();
    });
    expect(screen.queryByTestId("mcp-elicitation-panel")).toBeNull();
    expect(
      useMcpElicitationStore.getState().entries[request().elicitation_id]
        ?.status,
    ).toBe("completed");
  });

  it("closes the inline page for good with its close button", async () => {
    show();
    await click("mcp-elicitation-open-here");
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "Opened in the panel at the bottom of the chat.",
    );
    fireEvent.click(screen.getByTestId("mcp-elicitation-panel-close"));
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "You closed the page. It cannot be opened again",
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
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "Opened in a new tab.",
    );
  });

  it("offers one button when the browser blocked the tab", async () => {
    openSpy.mockReturnValue(null);
    show({ inline_allowed: false });
    await click("mcp-elicitation-open-tab");
    const button = screen.getByTestId("mcp-elicitation-open-blocked-tab");
    fireEvent.click(button);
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
    // Still answerable.
    await click("mcp-elicitation-decline");
    expect(answerMock).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "You declined.",
    );
  });

  it("declines without opening anything", async () => {
    show();
    await click("mcp-elicitation-decline");
    expect(answerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { chat_id: CHAT_ID, answer: "decline" },
      }),
    );
    expect(openSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "You declined.",
    );
  });

  it("shows how a request ended elsewhere, such as a timeout", async () => {
    show();
    const following = statusReads.at(-1);
    expect(following?.waitWhile).toBe("pending");
    await act(async () => {
      following?.settle("timed_out");
      await Promise.resolve();
    });
    expect(screen.queryByTestId("mcp-elicitation-open-tab")).toBeNull();
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "This request timed out.",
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
