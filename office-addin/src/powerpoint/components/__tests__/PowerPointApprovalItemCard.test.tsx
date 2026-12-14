import { i18n } from "@lingui/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { PowerPointApplyOutcomeNote } from "../PowerPointApplyOutcomeNote";
import { PowerPointApprovalItemCard } from "../PowerPointApprovalItemCard";
import { PowerPointNothingToApplyNote } from "../PowerPointNothingToApplyNote";

import type {
  ApprovalItemCardProps,
  ChainedApplyOutcomeNoteProps,
} from "@erato/frontend/library";
import type { ReactNode } from "react";

const mockUseChatContext = vi.fn();

vi.mock("@erato/frontend/library", async () =>
  (
    await import("../../../test/helpers/eratoLibraryMock")
  ).createEratoLibraryMock({ useChatContext: () => mockUseChatContext() }),
);

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
afterEach(() => cleanup());

const renderDefault = (options?: { note?: ReactNode }) => (
  <div data-testid="generic-card">{options?.note}</div>
);

function props(
  flags: unknown[] | undefined,
  toolName = "powerpoint_apply_changes",
): ApprovalItemCardProps {
  mockUseChatContext.mockReturnValue({
    messages: {
      answer: {
        id: "answer",
        role: "assistant",
        content: [
          {
            content_type: "tool_use",
            tool_call_id: "call-submit",
            tool_name: "powerpoint_submit_changes",
            status: "success",
            input: {},
            output: {
              status: "success",
              result: { status: "awaiting_user", ...(flags ? { flags } : {}) },
            },
          },
        ],
      },
    },
  });
  return {
    item: {
      approval_id: "call-submit.apply",
      tool_call_id: "call-submit.apply",
      tool_name: toolName,
      input: { proposal_call_id: "call-submit" },
      display: { title: "Change “Board review”" },
      child: null,
      follows: { proposal_call_id: "call-submit", decide_on_screen: false },
    },
    serverId: "powerpoint",
    messageId: "answer",
    chatId: "chat-1",
    allowAlways: true,
    status: "pending",
    resolvedLabel: undefined,
    isBusy: false,
    onDecide: vi.fn(),
    renderDefault,
  } as unknown as ApprovalItemCardProps;
}

describe("PowerPointApprovalItemCard", () => {
  it("lists what the change does not write under Check this", () => {
    render(
      <PowerPointApprovalItemCard
        {...props([
          {
            from: "/changes/1",
            slide: 4,
            kind: "chart",
            shape: "Revenue chart",
            excerpt: "236.1",
            proposed: "238.6",
          },
          {
            from: "/flags/0",
            kind: "speaker_notes",
            proposed: "Q3 revenue rose to 238.6 million.",
            reason: "The notes still name the old figure.",
          },
          { kind: "unknown", proposed: "dropped" },
        ])}
      />,
    );
    const list = screen.getByTestId("powerpoint-check-this");
    expect(list.textContent).toBe(
      "Check this" +
        "Slide 4: Chart “Revenue chart” “236.1” → “238.6”" +
        "Speaker notes “Q3 revenue rose to 238.6 million.”" +
        "The notes still name the old figure.",
    );
    expect(screen.getByTestId("generic-card")).toContainElement(list);
  });

  it("draws the generic card alone without flags or for other tools", () => {
    render(<PowerPointApprovalItemCard {...props(undefined)} />);
    expect(screen.queryByTestId("powerpoint-check-this")).toBeNull();
    cleanup();
    render(
      <PowerPointApprovalItemCard
        {...props(
          [{ kind: "chart", proposed: "x" }],
          "powerpoint_submit_changes",
        )}
      />,
    );
    expect(screen.queryByTestId("powerpoint-check-this")).toBeNull();
    expect(screen.getByTestId("generic-card")).toBeTruthy();
  });
});

describe("PowerPointApplyOutcomeNote", () => {
  const FLAG = {
    from: "/changes/1",
    slide: 2,
    kind: "chart",
    shape: "Revenue chart",
    excerpt: "236.1",
    proposed: "238.6",
  };
  const outcome = (
    kind: "applied" | "not_applied",
    toolName = "powerpoint_apply_changes",
  ) =>
    ({
      callId: "call-submit.apply",
      toolName,
      submissionCallId: "call-submit",
      title: "Change “Board review”",
      state:
        kind === "applied"
          ? { kind, changed: 1, undoSteps: 1 }
          : { kind, why: "denied" },
    }) as ChainedApplyOutcomeNoteProps["outcome"];
  const answer = (applyResult: Record<string, unknown> | null) =>
    mockUseChatContext.mockReturnValue({
      messages: {
        answer: {
          id: "answer",
          role: "assistant",
          content: [
            {
              content_type: "tool_use",
              tool_call_id: "call-submit",
              tool_name: "powerpoint_submit_changes",
              status: "success",
              input: {},
              output: {
                status: "success",
                result: { status: "awaiting_user", flags: [FLAG] },
              },
            },
            ...(applyResult
              ? [
                  {
                    content_type: "tool_use",
                    tool_call_id: "call-submit.apply",
                    tool_name: "powerpoint_apply_changes",
                    status: "success",
                    input: {},
                    output: { status: "success", result: applyResult },
                  },
                ]
              : []),
          ],
        },
      },
    });

  it("lists the result's flags, where the slides are now, and what the change left out of date", () => {
    answer({
      status: "applied",
      flags: [{ ...FLAG, slide: 3 }],
      dependents: [
        {
          slide: 1,
          shape: "Agenda",
          shapeId: "20",
          kind: "agenda",
          text: "Revenue | Order intake | Outlook",
          why: "lists the slides in an order that no longer matches the presentation",
        },
        {
          slide: 4,
          shape: "Note",
          shapeId: "21",
          kind: "reference",
          text: "slide 4",
          why: "names slide 4, which is now slide 2",
        },
      ],
    });
    render(
      <PowerPointApplyOutcomeNote
        messageId="answer"
        outcome={outcome("applied")}
      />,
    );
    const items = screen
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(items).toEqual([
      "Slide 3: Chart “Revenue chart” “236.1” → “238.6”",
      "Slide 1: “Agenda” “Revenue | Order intake | Outlook”This list may no longer match the order of the slides.",
      "Slide 4: “Note” “slide 4”This slide number may no longer lead to the right slide.",
    ]);
  });

  it("says when the agendas and slide references went unchecked, also with nothing else to check", () => {
    mockUseChatContext.mockReturnValue({
      messages: {
        answer: {
          id: "answer",
          role: "assistant",
          content: [
            {
              content_type: "tool_use",
              tool_call_id: "call-submit.apply",
              tool_name: "powerpoint_apply_changes",
              status: "success",
              input: {},
              output: {
                status: "success",
                result: { status: "applied", dependentsUnchecked: true },
              },
            },
          ],
        },
      },
    });
    render(
      <PowerPointApplyOutcomeNote
        messageId="answer"
        outcome={outcome("applied")}
      />,
    );
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      "Agendas and slide references were not checked against the new slide order.",
    ]);
  });

  it("words a bullet a removal changed itself, naming only the shape", () => {
    answer({
      status: "applied",
      flags: [
        {
          from: "/changes/0",
          slide: 2,
          kind: "other",
          shape: "Decisions",
          proposed: "",
          check: "bullet_changed",
        },
      ],
    });
    render(
      <PowerPointApplyOutcomeNote
        messageId="answer"
        outcome={outcome("applied")}
      />,
    );
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      "Slide 2: Other “Decisions”: removing a paragraph changed the bullet of the line next to it. Set it back by hand (Home > Bullets).",
    ]);
  });

  it("falls back to the receipt's flags, and shows nothing for a change not made or another tool", () => {
    answer({ status: "applied" });
    const { unmount } = render(
      <PowerPointApplyOutcomeNote
        messageId="answer"
        outcome={outcome("applied")}
      />,
    );
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Slide 2: Chart “Revenue chart” “236.1” → “238.6”",
    );
    unmount();
    const denied = render(
      <PowerPointApplyOutcomeNote
        messageId="answer"
        outcome={outcome("not_applied")}
      />,
    );
    expect(screen.queryByTestId("powerpoint-check-this")).toBeNull();
    denied.unmount();
    render(
      <PowerPointApplyOutcomeNote
        messageId="answer"
        outcome={outcome("applied", "word_apply_document_plan")}
      />,
    );
    expect(screen.queryByTestId("powerpoint-check-this")).toBeNull();
  });
});

describe("PowerPointNothingToApplyNote", () => {
  const receipt = (flags: unknown[]) => ({
    status: "success",
    submission: { status: "accepted" },
    result: {
      nothing_to_apply: true,
      flags,
      note: "Nothing was staged and nothing will change.",
    },
  });

  it("lists a receipt's flags under Check this, without a card or an outcome", () => {
    render(
      <PowerPointNothingToApplyNote
        toolName="powerpoint_submit_changes"
        callId="call-submit"
        output={receipt([
          {
            from: "/flags/0",
            slide: 6,
            kind: "speaker_notes",
            proposed: "Q3 was the strongest quarter so far.",
            reason: "Speaker notes cannot be written from the pane.",
          },
        ])}
      />,
    );
    expect(screen.getByTestId("powerpoint-check-this")).toBeTruthy();
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Slide 6: Speaker notes “Q3 was the strongest quarter so far.”Speaker notes cannot be written from the pane.",
    );
  });

  it("shows nothing for another tool or a receipt without flags", () => {
    const flag = { slide: 2, kind: "chart", proposed: "238.6" };
    const { unmount } = render(
      <PowerPointNothingToApplyNote
        toolName="word_submit_document_plan"
        callId="call-submit"
        output={receipt([flag])}
      />,
    );
    expect(screen.queryByTestId("powerpoint-check-this")).toBeNull();
    unmount();
    render(
      <PowerPointNothingToApplyNote
        toolName="powerpoint_submit_changes"
        callId="call-submit"
        output={receipt([])}
      />,
    );
    expect(screen.queryByTestId("powerpoint-nothing-to-apply")).toBeNull();
  });
});
