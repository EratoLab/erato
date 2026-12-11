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
  ElicitationStatus,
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
    url: "http://127.0.0.1:8765/view/ONE-TIME-TOKEN",
    inline_allowed: true,
    answer_timeout_ms: 300_000,
    ...overrides,
  };
}

/**
 * Status reads wait until the test settles them, as the server's long poll
 * does; an aborted read rejects like the browser's.
 */
type StatusRead = {
  waitWhile: ElicitationStatus | null | undefined;
  settle: (status: ElicitationStatus) => void;
};
let statusReads: StatusRead[] = [];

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

describe("McpElicitationCard", () => {
  let openSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    useMcpElicitationStore.setState({ entries: {} });
    statusReads = [];
    answerMock.mockReset();
    statusMock.mockReset();
    answerMock.mockImplementation(({ body }) =>
      Promise.resolve({
        taken: true,
        status:
          body.answer === "accept"
            ? "accepted"
            : body.answer === "decline"
              ? "declined"
              : "cancelled",
      }),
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
    openSpy = vi.spyOn(window, "open").mockReturnValue(null);
  });

  afterEach(() => {
    openSpy.mockRestore();
  });

  it("shows who asks, their words, the domain set apart and the whole URL", () => {
    show({
      url: "https://login.microsoftonline.com.evil.example/common/oauth2?client=1",
      inline_allowed: false,
    });
    expect(
      screen.getByText("Browser asks you to open a page"),
    ).toBeInTheDocument();
    expect(screen.getByText("Message from Browser:")).toBeInTheDocument();
    expect(screen.getByTestId("mcp-elicitation-message")).toHaveTextContent(
      "Sign in to linkedin.com for the assistant.",
    );
    // The look-alike reads as the domain that controls it, in bold.
    const domain = screen.getByTestId("mcp-elicitation-domain");
    expect(domain).toHaveTextContent(/^evil\.example$/);
    expect(domain.tagName).toBe("STRONG");
    // Nothing of the host is cut off.
    expect(screen.getByTestId("mcp-elicitation-host")).toHaveTextContent(
      "login.microsoftonline.com.evil.example",
    );
    expect(screen.getByTestId("mcp-elicitation-url")).toHaveTextContent(
      "https://login.microsoftonline.com.evil.example/common/oauth2?client=1",
    );
  });

  it("opens nothing until the person clicks", () => {
    show();
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    expect(screen.queryByTestId("mcp-elicitation-panel")).toBeNull();
    expect(openSpy).not.toHaveBeenCalled();
    expect(answerMock).not.toHaveBeenCalled();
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
    show({ url: `${window.location.origin}/view/x`, inline_allowed: true });
    expect(screen.queryByTestId("mcp-elicitation-open-here")).toBeNull();
  });

  it("opens the page inside the chat in a locked-down frame, then closes it when the server reports it done", async () => {
    show();
    await act(async () => {
      fireEvent.click(screen.getByTestId("mcp-elicitation-open-here"));
      await Promise.resolve();
    });
    expect(answerMock).toHaveBeenCalledWith({
      pathParams: { elicitationId: request().elicitation_id },
      body: { chat_id: CHAT_ID, answer: "accept" },
    });
    const frame = screen.getByTestId("mcp-elicitation-frame");
    expect(frame).toHaveAttribute("src", request().url);
    expect(frame).toHaveAttribute("sandbox", INLINE_PAGE_SANDBOX);
    expect(INLINE_PAGE_SANDBOX).toBe(
      "allow-scripts allow-same-origin allow-forms",
    );
    expect(frame.getAttribute("sandbox")).not.toMatch(/top-navigation|popups/);
    expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(frame).not.toHaveAttribute("allow");
    expect(openSpy).not.toHaveBeenCalled();
    // Erato's header above the frame names the domain.
    const panel = screen.getByTestId("mcp-elicitation-panel");
    expect(panel).toHaveTextContent("127.0.0.1:8765");
    expect(
      screen.getByTestId("mcp-elicitation-panel-close"),
    ).toBeInTheDocument();

    // The card follows the request; the server reports the page done.
    const following = statusReads.at(-1);
    expect(following?.waitWhile).toBe("accepted");
    await act(async () => {
      following?.settle("completed");
      await Promise.resolve();
    });
    expect(screen.queryByTestId("mcp-elicitation-panel")).toBeNull();
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "Finished on 127.0.0.1.",
    );
  });

  it("loads the page once: re-renders, other requests, folding and a re-shown card keep the same frame", async () => {
    const { rerender } = show();
    await act(async () => {
      fireEvent.click(screen.getByTestId("mcp-elicitation-open-here"));
      await Promise.resolve();
    });
    const frame = screen.getByTestId("mcp-elicitation-frame");
    // The choice is made: the other way to open is gone.
    expect(screen.queryByTestId("mcp-elicitation-open-tab")).toBeNull();
    expect(screen.queryByTestId("mcp-elicitation-open-here")).toBeNull();
    // Another request arrives and the message re-renders, without the card.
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
    // Folding hides the frame; it is not removed.
    fireEvent.click(screen.getByTestId("mcp-elicitation-panel-fold"));
    expect(screen.getByTestId("mcp-elicitation-frame")).toBe(frame);
    expect(frame).toHaveClass("hidden");
    fireEvent.click(screen.getByTestId("mcp-elicitation-panel-fold"));
    expect(screen.getByTestId("mcp-elicitation-frame")).toBe(frame);
    // The message comes back (the stored message replaces the streamed one).
    rerender(
      <StrictMode>
        <McpElicitationCards toolCallId={TOOL_CALL_ID} />
        <McpElicitationDock />
      </StrictMode>,
    );
    expect(screen.getByTestId("mcp-elicitation-frame")).toBe(frame);
    expect(screen.getAllByTestId("mcp-elicitation-frame")).toHaveLength(1);
  });

  it("closes the panel on completion while the person is elsewhere in the app", async () => {
    const { rerender } = show();
    await act(async () => {
      fireEvent.click(screen.getByTestId("mcp-elicitation-open-here"));
      await Promise.resolve();
    });
    // Another chat is open: the card is gone, the dock stays.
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

  it("closes the inline page with its close button", async () => {
    show();
    await act(async () => {
      fireEvent.click(screen.getByTestId("mcp-elicitation-open-here"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "Opened in the panel at the bottom of the chat.",
    );
    fireEvent.click(screen.getByTestId("mcp-elicitation-panel-close"));
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    // The URL was good for one load: nothing offers to open it again.
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "You closed the page. It cannot be opened again",
    );
    expect(screen.queryByTestId("mcp-elicitation-open-tab")).toBeNull();
    expect(screen.queryByTestId("mcp-elicitation-open-here")).toBeNull();
  });

  it("opens a new tab without a way back to the app", async () => {
    show({ inline_allowed: false });
    await act(async () => {
      fireEvent.click(screen.getByTestId("mcp-elicitation-open-tab"));
      await Promise.resolve();
    });
    expect(openSpy).toHaveBeenCalledWith(
      request().url,
      "_blank",
      "noopener,noreferrer",
    );
    expect(answerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { chat_id: CHAT_ID, answer: "accept" },
      }),
    );
    expect(screen.queryByTestId("mcp-elicitation-frame")).toBeNull();
    expect(screen.getByTestId("mcp-elicitation-status")).toHaveTextContent(
      "Opened in a new tab.",
    );
  });

  it("declines without opening anything", async () => {
    show();
    await act(async () => {
      fireEvent.click(screen.getByTestId("mcp-elicitation-decline"));
      await Promise.resolve();
    });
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

  it("warns about punycode hosts", () => {
    show({ url: "https://xn--pple-43d.com/login", inline_allowed: false });
    expect(screen.getByTestId("mcp-elicitation-warning")).toHaveTextContent(
      "xn--",
    );
    expect(screen.getByTestId("mcp-elicitation-domain")).toHaveTextContent(
      "xn--pple-43d.com",
    );
  });

  it("refuses an address it must not open", () => {
    show({ url: "javascript:alert(1)" });
    expect(screen.queryByTestId("mcp-elicitation-open-tab")).toBeNull();
    expect(screen.queryByTestId("mcp-elicitation-open-here")).toBeNull();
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
