import { i18n } from "@lingui/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { PowerPointApprovalItemCard } from "../PowerPointApprovalItemCard";

import type { ApprovalItemCardProps } from "@erato/frontend/library";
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
            target: "chart",
            shape: "Revenue chart",
            old: "236.1",
            proposed: "238.6",
          },
          {
            from: "/flags/0",
            target: "speaker_notes",
            proposed: "Q3 revenue rose to 238.6 million.",
            reason: "The notes still name the old figure.",
          },
          { target: "unknown", proposed: "dropped" },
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
          [{ target: "chart", proposed: "x" }],
          "powerpoint_submit_changes",
        )}
      />,
    );
    expect(screen.queryByTestId("powerpoint-check-this")).toBeNull();
    expect(screen.getByTestId("generic-card")).toBeTruthy();
  });
});
