import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  CheckCircleIcon,
  HourglassIcon,
  ToolsIcon,
} from "@/components/ui/icons";
import { useGenerationStatusStore } from "@/hooks/chat/store/generationStatusStore";
import { messages as enMessages } from "@/locales/en/messages.json";

import { groupIntoTraceClusters, Trace } from "./Trace";
import { railIconFor } from "./icons";

import type { ToolDecision } from "./Trace";
import type { ContentPart } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Messages } from "@lingui/core";
import type { ReactElement } from "react";

beforeAll(() => {
  i18n.load("en", enMessages as unknown as Messages);
  i18n.activate("en");
});

// Default mock: masking disabled
const mockUseTraceFeature = vi.fn(() => ({ maskReasoningText: false }));

vi.mock("@/providers/FeatureConfigProvider", () => ({
  useTraceFeature: () => mockUseTraceFeature(),
}));

const reasoningPart = (text: string): ContentPart => ({
  content_type: "reasoning",
  text,
});

const toolUsePart = (
  status: "success" | "error" | "in_progress" | "preparing" = "success",
): ContentPart => ({
  content_type: "tool_use",
  status,
  tool_call_id: "tool-abc",
  tool_name: "web_search",
  input: null,
  output: null,
  progress_message: null,
  started_at: null,
  ended_at: null,
});

const delegationToolUsePart = (): ContentPart =>
  ({
    content_type: "tool_use",
    status: "success",
    tool_call_id: "call-delegate",
    tool_name: "delegate_task",
    input: { task: "count the figures" },
    output: {
      status: "completed",
      delegate_chat_id: "child-chat-7",
      truncated: false,
    },
    progress_message: null,
    started_at: null,
    ended_at: null,
  }) as unknown as ContentPart;

const ALLOWED_ONCE: ToolDecision = { status: "approved", alwaysAllow: false };
const DENIED_ONCE: ToolDecision = {
  status: "denied",
  neverAllow: false,
  withdrawn: false,
};

const renderTrace = (
  parts: ContentPart[],
  overrides: {
    maskReasoningText?: boolean;
    isStreaming?: boolean;
    toolDecisions?: Record<string, ToolDecision>;
    waitingCall?: {
      toolCallId: string;
      review?: "open" | "asking" | "ended";
    };
  } = {},
) => {
  mockUseTraceFeature.mockReturnValue({
    maskReasoningText: overrides.maskReasoningText ?? false,
  });

  return render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider i18n={i18n}>
        <Trace
          parts={parts as Parameters<typeof Trace>[0]["parts"]}
          isStreaming={overrides.isStreaming ?? false}
          hasLaterContent={false}
          renderMarkdown={(text) => <span>{text}</span>}
          durationMs={null}
          toolDecisions={overrides.toolDecisions}
          waitingCall={overrides.waitingCall}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
};

describe("Trace — a call the writer never finished", () => {
  const CHAT = "chat-under-test";

  beforeEach(() => {
    useGenerationStatusStore.setState({
      statusByChatId: {},
      currentChatId: null,
    });
  });

  it("marks a crash-orphaned tool call interrupted rather than done", () => {
    renderTrace([toolUsePart("in_progress")]);

    expect(screen.getByText("Interrupted")).toBeInTheDocument();
  });

  it("does not claim an unfinished call succeeded", () => {
    // The regression: on a cold load an `in_progress` part used to fall
    // through to `done` and draw the rail's green check.
    const { container } = renderTrace([toolUsePart("in_progress")]);

    expect(container.querySelector(".text-theme-success-fg")).toBeNull();
  });

  it("leaves the call alone while the chat is still generating", () => {
    useGenerationStatusStore.setState({
      currentChatId: CHAT,
      statusByChatId: {
        [CHAT]: {
          kind: "running",
          startedAt: new Date().toISOString(),
          localSeenAt: Date.now(),
        },
      },
    });

    renderTrace([toolUsePart("in_progress")]);

    expect(screen.queryByText("Interrupted")).toBeNull();
  });

  it("leaves the call alone while the chat is parked on an approval", () => {
    // `action_required` is a deliberate, server-durable park — the part is
    // unsettled on purpose and will be settled when the user answers.
    useGenerationStatusStore.setState({
      currentChatId: CHAT,
      statusByChatId: {
        [CHAT]: {
          kind: "action_required",
          startedAt: new Date().toISOString(),
          localSeenAt: Date.now(),
        },
      },
    });

    renderTrace([toolUsePart("in_progress")]);

    expect(screen.queryByText("Interrupted")).toBeNull();
  });

  it("still reports a genuinely failed call as failed", () => {
    renderTrace([toolUsePart("error")]);

    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.queryByText("Interrupted")).toBeNull();
  });
});

describe("Trace — a call the turn is parked on", () => {
  const CHAT = "chat-under-test";
  const WAITING = { toolCallId: "tool-abc" };
  const parkOnPage = (kind: "action_required" | "finished") =>
    useGenerationStatusStore.setState({
      currentChatId: CHAT,
      statusByChatId: {
        [CHAT]:
          kind === "finished"
            ? { kind, startedAt: new Date().toISOString() }
            : {
                kind,
                startedAt: new Date().toISOString(),
                localSeenAt: Date.now(),
              },
      },
    });

  beforeEach(() => {
    useGenerationStatusStore.setState({
      statusByChatId: {},
      currentChatId: null,
    });
  });

  it("says the call waits for a connected app, not Done, while the chat reads parked", () => {
    parkOnPage("action_required");
    renderTrace([toolUsePart("in_progress")], { waitingCall: WAITING });

    expect(
      screen.getByText("Waiting for a connected app on this device"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Interrupted")).toBeNull();
    // A trace whose call has not returned has not ended.
    expect(screen.queryByText("Done")).toBeNull();
  });

  it("says the call waits, not Interrupted, when the page reads the chat as ended", () => {
    parkOnPage("finished");
    renderTrace([toolUsePart("in_progress")], { waitingCall: WAITING });

    expect(
      screen.getByText("Waiting for a connected app on this device"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Interrupted")).toBeNull();
  });

  it.each(["open", "asking"] as const)(
    "names the review in the Erato desktop app while it is %s",
    (review) => {
      renderTrace([toolUsePart("in_progress")], {
        waitingCall: { ...WAITING, review },
      });

      expect(
        screen.getByText("Review in the Erato desktop app"),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("Waiting for a connected app on this device"),
      ).toBeNull();
    },
  );

  it("says the review ended, not that it waits for one or for an app", () => {
    renderTrace([toolUsePart("in_progress")], {
      waitingCall: { ...WAITING, review: "ended" },
    });

    expect(screen.getByText("This review has ended")).toBeInTheDocument();
    expect(screen.queryByText("Review in the Erato desktop app")).toBeNull();
    expect(
      screen.queryByText("Waiting for a connected app on this device"),
    ).toBeNull();
    expect(screen.queryByText("Interrupted")).toBeNull();
  });

  it("ends on done once the call returned, with the trace Done again", () => {
    renderTrace([toolUsePart("success")], { waitingCall: WAITING });

    expect(
      screen.queryByText("Waiting for a connected app on this device"),
    ).toBeNull();
    expect(screen.getByText("Done")).toBeInTheDocument();
  });

  it("keeps Interrupted for an unfinished call the turn does not wait on", () => {
    renderTrace([toolUsePart("in_progress")], {
      waitingCall: { toolCallId: "another-call", review: "open" },
    });

    expect(screen.getByText("Interrupted")).toBeInTheDocument();
    expect(screen.queryByText("Review in the Erato desktop app")).toBeNull();
  });

  it("draws the hourglass on the rail, never the check", () => {
    const icon = railIconFor("tool_use", "waiting") as ReactElement;
    expect(icon.type).toBe(HourglassIcon);
    expect(icon.type).not.toBe(CheckCircleIcon);
    expect(icon.type).not.toBe(ToolsIcon);
  });
});

describe("Trace — default (unmasked) mode", () => {
  it("renders reasoning segment title without masking", () => {
    renderTrace([
      reasoningPart("**Analyzing the request**\n\nLet me think through this."),
    ]);
    expect(screen.getByText("Analyzing the request")).toBeInTheDocument();
  });

  it("does not show the masked label when masking is disabled", () => {
    renderTrace([reasoningPart("Some reasoning text")], {
      maskReasoningText: false,
    });
    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
  });
});

describe("Trace — masked mode (cold-load / done state)", () => {
  // isStreaming=false means all steps are in the "done" state,
  // so the static "Thinking complete" label is shown rather than the pulsing "Thinking…".
  it("shows the done label instead of model reasoning title when masked", () => {
    renderTrace(
      [reasoningPart("**Model reasoning title**\n\nModel reasoning body")],
      { maskReasoningText: true },
    );
    expect(screen.getByText("Thinking complete")).toBeInTheDocument();
    expect(screen.queryByText("Model reasoning title")).not.toBeInTheDocument();
    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
  });

  it("does not render model-generated reasoning body when masked", () => {
    renderTrace([reasoningPart("Some reasoning body text")], {
      maskReasoningText: true,
    });
    expect(
      screen.queryByText("Some reasoning body text"),
    ).not.toBeInTheDocument();
  });

  it("still renders tool call steps when masking is enabled", () => {
    renderTrace([reasoningPart("Some reasoning"), toolUsePart()], {
      maskReasoningText: true,
    });
    // Done-state masked label for the reasoning step
    expect(screen.getByText("Thinking complete")).toBeInTheDocument();
    // Tool use step still renders normally
    expect(screen.getByText("web_search")).toBeInTheDocument();
  });

  it("shows an approved call that failed as failed, with the approval on its own row", () => {
    renderTrace([toolUsePart("error")], {
      toolDecisions: { "tool-abc": ALLOWED_ONCE },
    });

    expect(screen.getByTestId("tool-decision-row")).toHaveTextContent(
      "You allowed this once",
    );
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.queryByText("Approved")).not.toBeInTheDocument();
  });

  it("shows a rejected call's denial, not Failed", () => {
    renderTrace([toolUsePart("error")], {
      toolDecisions: { "tool-abc": DENIED_ONCE },
    });

    expect(screen.getByTestId("tool-decision-row")).toHaveTextContent(
      "You denied this",
    );
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();
  });

  it("puts a decision recorded on the child's chat beside the step that dispatched it", () => {
    // A delegated decision names the child it was taken for, which is the only
    // id shared with the slot once the parent's call id has been rewritten.
    renderTrace([delegationToolUsePart()], {
      toolDecisions: { "child-chat-7": ALLOWED_ONCE },
    });

    expect(screen.getByTestId("tool-decision-row")).toHaveTextContent(
      "You allowed this once",
    );
  });

  it("prefers the call's own decision over the child's", () => {
    renderTrace([delegationToolUsePart()], {
      toolDecisions: {
        "call-delegate": DENIED_ONCE,
        "child-chat-7": ALLOWED_ONCE,
      },
    });

    expect(screen.getByTestId("tool-decision-row")).toHaveTextContent(
      "You denied this",
    );
    expect(screen.queryByText("You allowed this once")).not.toBeInTheDocument();
  });

  it.each(["status", "neverAllow"])(
    "reads only a decision recorded under the call's own id %s",
    (id) => {
      const decisions: Record<string, ToolDecision> = {};
      // How a plain map takes a decision recorded under the id `__proto__`.
      decisions["__proto__"] = DENIED_ONCE;
      renderTrace(
        [
          {
            ...toolUsePart("error"),
            tool_call_id: id,
            output: { status: "rejected" },
          } as unknown as ContentPart,
        ],
        { toolDecisions: decisions },
      );

      expect(screen.getByTestId("tool-decision-row")).toHaveTextContent(
        /^Not run$/,
      );
      expect(screen.queryByText("Failed")).not.toBeInTheDocument();
    },
  );
});

const budgetRequest = (): ContentPart =>
  ({
    content_type: "tool_approval_request",
    kind: "tool_call_limit",
    tool_call_id: "tool-budget:1",
    tool_name: "Tool-call budget",
    input: { budget: 25 },
    mcp_server_id: "",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    preset: "",
    allow_always: false,
    requested_at: "2026-10-02T14:48:00Z",
    approvals: [],
    pending_tool_calls: [],
  }) as unknown as ContentPart;

const budgetDecision = (approved: boolean): ContentPart =>
  approved
    ? {
        content_type: "tool_approval",
        tool_call_id: "tool-budget:1",
        approved_at: "2026-10-02T14:49:00Z",
        always_allow: false,
      }
    : {
        content_type: "tool_rejection",
        tool_call_id: "tool-budget:1",
        rejected_at: "2026-10-02T14:49:00Z",
      };

describe("tool budget approvals", () => {
  it.each([
    { approved: true, isStreaming: false },
    { approved: false, isStreaming: false },
    { approved: true, isStreaming: true },
    { approved: false, isStreaming: true },
  ])(
    "keeps the settled budget request and tool chain in one trace ($approved, streaming: $isStreaming)",
    ({ approved, isStreaming }) => {
      const parts = [
        toolUsePart(),
        budgetRequest(),
        budgetDecision(approved),
        reasoningPart("Continuing"),
      ];
      expect(groupIntoTraceClusters(parts)).toEqual([
        { kind: "trace", parts, startIndex: 0, endIndex: 3 },
      ]);
      renderTrace(parts, { isStreaming });
      expect(screen.getByText("Tool-call budget")).toBeInTheDocument();
      expect(
        screen.getByText(approved ? "Approved" : "Denied"),
      ).toBeInTheDocument();
    },
  );

  it("leaves pending budget requests available to the approval-card renderer", () => {
    const request = budgetRequest();
    expect(groupIntoTraceClusters([toolUsePart(), request])).toEqual([
      { kind: "trace", parts: [toolUsePart()], startIndex: 0, endIndex: 0 },
      { kind: "passthrough", part: request, index: 1 },
    ]);
  });

  it("does not let an earlier decision settle a later request", () => {
    const request = budgetRequest();
    const clusters = groupIntoTraceClusters([
      budgetDecision(true),
      toolUsePart(),
      request,
    ]);
    expect(clusters.at(-1)).toEqual({
      kind: "passthrough",
      part: request,
      index: 2,
    });
  });

  it("preserves text boundaries and source indices after a budget decision", () => {
    const parts = [toolUsePart(), budgetRequest(), budgetDecision(true)];
    const text: ContentPart = { content_type: "text", text: "Answer" };
    expect(
      groupIntoTraceClusters([...parts, text, reasoningPart("More")]),
    ).toEqual([
      { kind: "trace", parts, startIndex: 0, endIndex: 2 },
      { kind: "passthrough", part: text, index: 3 },
      {
        kind: "trace",
        parts: [reasoningPart("More")],
        startIndex: 4,
        endIndex: 4,
      },
    ]);
  });
});

describe("groupIntoTraceClusters with parts that render nothing", () => {
  const call = (
    id: string,
    status: "success" | "in_progress" = "success",
  ): ContentPart =>
    ({ ...toolUsePart(status), tool_call_id: id }) as ContentPart;
  const decision: ContentPart = {
    content_type: "tool_approval",
    tool_call_id: "b",
    approved_at: "2026-10-02T14:49:00Z",
    always_allow: false,
  };
  const pointer: ContentPart = {
    content_type: "text_file_pointer",
    file_upload_id: "file-a",
  };

  it("joins the stretches around a hidden part once the calls before it settled", () => {
    const content = [
      reasoningPart("Looking"),
      call("a"),
      pointer,
      decision,
      call("b"),
    ];

    expect(
      groupIntoTraceClusters(content, { hidden: new Set([2, 3]) }),
    ).toEqual([
      {
        kind: "trace",
        parts: [content[0], content[1], content[4]],
        startIndex: 0,
        endIndex: 4,
      },
    ]);
  });

  it("keeps the boundary while a call before the hidden part still runs", () => {
    const content = [call("a", "in_progress"), pointer, call("b")];
    const hidden = new Set([1]);

    expect(groupIntoTraceClusters(content, { hidden })).toEqual([
      { kind: "trace", parts: [content[0]], startIndex: 0, endIndex: 0 },
      { kind: "passthrough", part: pointer, index: 1 },
      { kind: "trace", parts: [content[2]], startIndex: 2, endIndex: 2 },
    ]);
    const settled = [call("a"), pointer, call("b")];
    expect(groupIntoTraceClusters(settled, { hidden })).toHaveLength(1);
  });

  it("keeps the boundary after a call that draws something after its stretch", () => {
    const content = [call("a"), pointer, call("b")];

    expect(
      groupIntoTraceClusters(content, {
        hidden: new Set([1]),
        pinned: new Set([0]),
      }).map((cluster) => cluster.kind),
    ).toEqual(["trace", "passthrough", "trace"]);
  });

  it("passes a hidden part through when no stretch is before it", () => {
    const content = [pointer, call("a")];

    expect(groupIntoTraceClusters(content, { hidden: new Set([0]) })).toEqual([
      { kind: "passthrough", part: pointer, index: 0 },
      { kind: "trace", parts: [content[1]], startIndex: 1, endIndex: 1 },
    ]);
  });

  it("splits at every part outside a trace without options, as before", () => {
    expect(
      groupIntoTraceClusters([call("a"), pointer, call("b")]).map(
        (cluster) => cluster.kind,
      ),
    ).toEqual(["trace", "passthrough", "trace"]);
  });
});

describe("Trace — long thinking", () => {
  // The live reasoning window is the detailed view's.
  beforeEach(() => {
    localStorage.setItem("activity-while-responding", '"detailed"');
  });
  afterEach(() => {
    localStorage.clear();
  });

  const renderStreaming = (
    parts: ContentPart[],
    renderMarkdown: (text: string) => ReactElement,
  ) => {
    mockUseTraceFeature.mockReturnValue({ maskReasoningText: false });
    const ui = (nextParts: ContentPart[], hasLaterContent = false) => (
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider i18n={i18n}>
          <Trace
            parts={nextParts as Parameters<typeof Trace>[0]["parts"]}
            isStreaming
            hasLaterContent={hasLaterContent}
            renderMarkdown={renderMarkdown}
          />
        </I18nProvider>
      </QueryClientProvider>
    );
    const result = render(ui(parts));
    return {
      update: (nextParts: ContentPart[], hasLaterContent = false) =>
        result.rerender(ui(nextParts, hasLaterContent)),
    };
  };

  it("does not render a finished section again for the next chunk", () => {
    const renderMarkdown = vi.fn((text: string) => <span>{text}</span>);
    const finished = "**Plan**\n\nRead the file first.\n\n**Check**\n\n";
    const { update } = renderStreaming(
      [reasoningPart(`${finished}The totals`)],
      renderMarkdown,
    );
    update([reasoningPart(`${finished}The totals match`)]);
    update([reasoningPart(`${finished}The totals match the table.`)]);

    const finishedRenders = renderMarkdown.mock.calls.filter(
      ([text]) => text === "Read the file first.",
    );
    expect(finishedRenders).toHaveLength(1);
  });

  it("keeps the section being written open when a chunk ends on bold text", () => {
    const { update } = renderStreaming(
      [reasoningPart("I checked the table.")],
      (text) => <span>{text}</span>,
    );
    update([reasoningPart("I checked the table. This is **important**")]);
    update([
      reasoningPart(
        "I checked the table. This is **important** for the answer.",
      ),
    ]);

    const steps = screen.getAllByRole("button", { expanded: true });
    expect(steps).toHaveLength(1);
    expect(screen.queryByRole("button", { expanded: false })).toBeNull();
  });

  it("shows the live section in a window, and keeps it through the fold", () => {
    const { update } = renderStreaming(
      [reasoningPart("Thinking about the totals.")],
      (text) => <span>{text}</span>,
    );
    expect(screen.getByTestId("trace-step-live-window")).toBeInTheDocument();

    update([reasoningPart("Thinking about the totals. Done thinking.")], true);
    expect(screen.getByRole("button", { expanded: false })).toBeInTheDocument();
    expect(screen.getByTestId("trace-step-live-window")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(
      screen.queryByTestId("trace-step-live-window"),
    ).not.toBeInTheDocument();
  });
});

describe("Trace — a submission written in parts", () => {
  const PART = { tries_remaining: 2, calls_remaining: 30 };
  const call = (
    id: string,
    name: string,
    status: "success" | "error" | "preparing",
    output: Record<string, unknown> | null,
    extra: Record<string, unknown> = {},
  ): ContentPart =>
    ({
      content_type: "tool_use",
      status,
      tool_call_id: id,
      tool_name: name,
      input: {},
      output,
      progress_message: null,
      started_at: null,
      ended_at: null,
      ...extra,
    }) as unknown as ContentPart;
  const read = (id: string) =>
    call(id, "read_pages", "success", { status: "success", result: {} });
  const plan = call("plan", "plan_sections", "success", {
    status: "success",
    result: { draft_id: "d" },
    part: PART,
  });
  const redone = call("part-2a", "write_section", "error", {
    status: "error",
    validation_errors: [
      { path: "/ops", code: "numbers", message: "A number changed." },
    ],
    part: PART,
  });
  const written = (id: string) =>
    call(id, "write_section", "success", {
      status: "success",
      result: {},
      part: PART,
    });
  const finish = call("finish", "submit_draft", "success", {
    status: "success",
    result: {},
    submission: { status: "accepted", attempts_remaining: 4 },
    submission_outcome: {
      status: "accepted",
      attempts_used: 1,
      max_attempts: 5,
    },
  });
  const step = () => screen.getByTestId("trace-submission-step");

  beforeEach(() => {
    useGenerationStatusStore.setState({
      statusByChatId: {},
      currentChatId: null,
    });
  });

  it("shows the reads and parts as one folded step, with no red row for a part sent again", () => {
    const { container } = renderTrace([
      reasoningPart("**Reading**\n\nThe whole contract first."),
      read("read-1"),
      read("read-2"),
      plan,
      redone,
      written("part-2b"),
      read("read-3"),
      written("part-3"),
      finish,
    ]);
    expect(screen.getAllByTestId("trace-submission-step")).toHaveLength(1);
    expect(step()).toHaveAttribute("data-step-status", "done");
    expect(screen.getByText("Writing the changes")).toBeInTheDocument();
    expect(screen.queryByText("Failed")).toBeNull();
    expect(container.querySelector(".bg-theme-error-bg")).toBeNull();
    expect(
      container.querySelectorAll("[data-tool-status='error']"),
    ).toHaveLength(0);
    expect(
      container.querySelectorAll("[data-testid='tool-call-item']"),
    ).toHaveLength(7);
    for (const row of container.querySelectorAll(
      "[data-testid='tool-call-item']",
    ))
      expect(step()).toContainElement(row as HTMLElement);
    const toggle = screen.getByRole("button", { name: /Writing the changes/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("says Failed on the step for a real end failure, with only the call that ended it inside", () => {
    const ended = call("part-3", "write_section", "error", {
      status: "cancelled",
      reason: "timeout",
      part: { tries_remaining: 2, calls_remaining: 28 },
      submission_outcome: {
        status: "unresolved",
        reason: "timeout",
        attempts_used: 0,
        max_attempts: 5,
      },
    });
    const { container } = renderTrace([
      read("read-1"),
      plan,
      redone,
      written("part-2b"),
      ended,
    ]);
    expect(step()).toHaveAttribute("data-step-status", "error");
    expect(
      screen.getByRole("button", { name: /Writing the changes/ }),
    ).toHaveTextContent("Failed");
    const failed = container.querySelectorAll("[data-tool-status='error']");
    expect(failed).toHaveLength(1);
    expect(step()).toContainElement(failed[0] as HTMLElement);
  });

  it("takes in the part Erato is still writing, and is only its line while the turn runs", () => {
    const { container } = renderTrace(
      [
        read("read-1"),
        plan,
        written("part-2"),
        call("part-3", "write_section", "preparing", null),
      ],
      { isStreaming: true },
    );
    expect(screen.getAllByTestId("trace-submission-step")).toHaveLength(1);
    expect(step()).toHaveAttribute("data-step-status", "running");
    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(step()).toHaveTextContent(/^Writing the changesRunning$/);
    expect(step().querySelector("button")).toBeNull();
    expect(
      container.querySelectorAll("[data-testid='tool-call-item']"),
    ).toHaveLength(0);
    cleanup();

    renderTrace(
      [
        read("read-1"),
        plan,
        written("part-2"),
        call("part-3", "write_section", "preparing", null),
      ],
      { waitingCall: { toolCallId: "part-3" } },
    );
    expect(step()).toHaveAttribute("data-step-status", "waiting");
    expect(step().querySelector("button")).toBeNull();
  });

  it("leaves another server's call and a submission without parts as rows of their own", () => {
    const { container } = renderTrace([
      call(
        "ticket",
        "create_ticket",
        "success",
        { status: "success" },
        { display: { title: "Create ticket", server_name: "Tracker" } },
      ),
      read("read-1"),
      plan,
      written("part-2"),
      finish,
    ]);
    const group = step();
    expect(group.querySelector("[data-tool-name='create_ticket']")).toBeNull();
    expect(
      container.querySelector("[data-tool-name='create_ticket']"),
    ).not.toBeNull();
    cleanup();

    const small = renderTrace([read("read-1"), finish]);
    expect(screen.queryByTestId("trace-submission-step")).toBeNull();
    expect(
      small.container.querySelectorAll("[data-testid='tool-call-item']"),
    ).toHaveLength(2);
  });

  it("reads part accounting only on Erato's own calls", () => {
    const { container } = renderTrace([
      call(
        "erp",
        "get_part",
        "success",
        { part: { tries_remaining: 1, calls_remaining: 1 } },
        { display: { title: "Get part", server_name: "ERP" } },
      ),
      call("own", "lookup_part", "error", { part: { id: 7 } }),
    ]);
    expect(screen.queryByTestId("trace-submission-step")).toBeNull();
    expect(
      container.querySelectorAll("[data-tool-status='error']"),
    ).toHaveLength(1);
  });

  it("keeps another server's call and a budget decision between parts as rows of their own", () => {
    const { container } = renderTrace([
      read("read-1"),
      plan,
      call(
        "lookup",
        "lookup_customer",
        "error",
        { status: "error" },
        { display: { title: "Look up customer", server_name: "CRM" } },
      ),
      budgetRequest(),
      budgetDecision(true),
      redone,
      written("part-2b"),
      finish,
    ]);
    expect(screen.getAllByTestId("trace-submission-step")).toHaveLength(1);
    const group = step();
    const lookup = container.querySelector(
      "[data-tool-name='lookup_customer']",
    );
    expect(lookup).toHaveAttribute("data-tool-status", "error");
    expect(group).not.toContainElement(lookup as HTMLElement);
    expect(group).not.toHaveTextContent("Tool-call budget");
    expect(screen.getByText("Tool-call budget")).toBeInTheDocument();
    expect(group).toHaveAttribute("data-step-status", "done");
  });

  it("says Interrupted for a finished turn whose submission never ended", () => {
    renderTrace([read("read-1"), plan, written("part-2")]);
    expect(step()).toHaveAttribute("data-step-status", "interrupted");
    expect(
      screen.getByRole("button", { name: /Writing the changes/ }),
    ).toHaveTextContent("Interrupted");
  });

  it("keeps the step whole when Erato writes text between part calls", () => {
    const text: ContentPart = { content_type: "text", text: "Now § 3." };
    const after: ContentPart = { content_type: "text", text: "Done." };
    expect(
      groupIntoTraceClusters([
        read("read-1"),
        plan,
        text,
        written("part-2"),
        finish,
        after,
      ]),
    ).toEqual([
      {
        kind: "trace",
        parts: [read("read-1"), plan, written("part-2"), finish],
        startIndex: 0,
        endIndex: 4,
      },
      { kind: "passthrough", part: text, index: 2 },
      { kind: "passthrough", part: after, index: 5 },
    ]);
    const writing = call("part-3", "write_section", "preparing", null);
    expect(
      groupIntoTraceClusters([read("read-1"), plan, text, writing]),
    ).toEqual([
      {
        kind: "trace",
        parts: [read("read-1"), plan, writing],
        startIndex: 0,
        endIndex: 3,
      },
      { kind: "passthrough", part: text, index: 2 },
    ]);
  });
});
