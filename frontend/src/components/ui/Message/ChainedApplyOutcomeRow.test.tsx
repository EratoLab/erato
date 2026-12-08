import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { componentRegistry } from "@/config/componentRegistry";
import { messages as enMessages } from "@/locales/en/messages.json";
import { StaticFeatureConfigProvider } from "@/providers/FeatureConfigProvider";

import { ChainedApplyOutcomeRow } from "./ChainedApplyOutcomeRow";
import { MessageContent } from "./MessageContent";

import type { ChainedApplyState } from "./chainedApplyOutcome";
import type { ContentPart } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { HostArtifact } from "@/types/chat";
import type { Messages } from "@lingui/core";
import type React from "react";

vi.mock("@/auth/tokenStore", () => ({ getIdToken: () => null }));
vi.mock("@/hooks/ui/useThemedIcon", () => ({ useThemedIcon: () => "icon-id" }));
vi.mock("@/hooks/chat/useChatArchived", () => ({
  useChatArchived: () => false,
}));

beforeAll(() => {
  i18n.load("en", enMessages as unknown as Messages);
  i18n.activate("en");
});

const SUBMIT = "m1:call_1";
const APPLY = "m1:call_1.apply";
const TITLE = "Change “Quarterly review”";
const SUMMARY =
  "Tidy the agenda. Change 1 slide: delete slide 4 (“Backup”). To undo: press Ctrl+Z once.";

const display = { title: TITLE, description: SUMMARY };

/** The generated schema types JSON values as `void`, so fixtures are cast. */
const part = (value: Record<string, unknown>) => value as ContentPart;

const intro: ContentPart = {
  content_type: "text",
  text: "I'll delete slide 4.",
};

const submission = part({
  content_type: "tool_use",
  tool_call_id: SUBMIT,
  tool_name: "deck_submit_changes",
  status: "success",
  input: { intent: "Tidy the agenda" },
  output: {
    result: {
      draft_id: "draft-1",
      approval_preview: { title: TITLE, summary: SUMMARY },
    },
    apply: { call_id: APPLY },
  },
});

const request = part({
  content_type: "tool_approval_request",
  tool_call_id: APPLY,
  tool_name: "deck_apply_changes",
  mcp_server_id: "deck",
  input: { proposal_call_id: SUBMIT, draft_id: "draft-1", confirmation: null },
  annotations: {
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
    readOnlyHint: false,
  },
  preset: "",
  allow_always: true,
  requested_at: "2026-12-02T10:00:00Z",
  kind: "client_tool",
  display,
  approvals: [
    {
      approval_id: APPLY,
      tool_call_id: APPLY,
      tool_name: "deck_apply_changes",
      input: {},
      display,
      follows: { proposal_call_id: SUBMIT, decide_on_screen: false },
      child: null,
    },
  ],
});

const applyCall = (
  output: unknown,
  status: "success" | "error" = "success",
): ContentPart =>
  part({
    content_type: "tool_use",
    tool_call_id: APPLY,
    tool_name: "deck_apply_changes",
    status,
    display: { title: "Apply the checked change" },
    input: {
      proposal_call_id: SUBMIT,
      draft_id: "draft-1",
      confirmation: null,
    },
    output,
  });

const applied: ContentPart[] = [
  intro,
  submission,
  request,
  part({
    content_type: "tool_approval",
    tool_call_id: APPLY,
    approval_id: APPLY,
    approved_at: "2026-12-02T10:00:05Z",
    always_allow: false,
  }),
  applyCall({
    result: {
      status: "applied",
      verified: true,
      changed: ["slide 4: deleted", "slide 5: moved from 6"],
      undo_steps: 1,
    },
  }),
];

const deniedContent: ContentPart[] = [
  intro,
  submission,
  request,
  part({
    content_type: "tool_rejection",
    tool_call_id: APPLY,
    approval_id: APPLY,
    rejected_at: "2026-12-02T10:00:05Z",
    never_allow: false,
  }),
  applyCall(
    { status: "rejected", error: "The user denied this tool call." },
    "error",
  ),
];

const renderMessage = (
  content: ContentPart[],
  hostArtifact?: HostArtifact,
): ReturnType<typeof render> =>
  render(
    <I18nProvider i18n={i18n}>
      <StaticFeatureConfigProvider>
        <ThemeProvider enableCustomTheme={false}>
          <QueryClientProvider client={new QueryClient()}>
            <MessageContent
              messageId="m1"
              content={content}
              hostArtifact={hostArtifact}
            />
          </QueryClientProvider>
        </ThemeProvider>
      </StaticFeatureConfigProvider>
    </I18nProvider>,
  );

const renderRow = (state: ChainedApplyState, ui?: React.ReactElement) =>
  render(
    <I18nProvider i18n={i18n}>
      {ui ?? (
        <ChainedApplyOutcomeRow
          outcome={{ callId: APPLY, title: TITLE, state }}
        />
      )}
    </I18nProvider>,
  );

describe("ChainedApplyOutcomeRow in a message", () => {
  it("keeps an applied change in the stored message with what changed", () => {
    renderMessage(applied);
    const row = screen.getByTestId("chained-apply-outcome");
    expect(row).toHaveAttribute("data-outcome", "applied");
    expect(within(row).getByText(TITLE)).toBeInTheDocument();
    expect(within(row).getByText(SUMMARY)).toBeInTheDocument();
    expect(within(row).getByText("Applied")).toBeInTheDocument();
    expect(
      within(row).getByTestId("chained-apply-outcome-detail"),
    ).toHaveTextContent("2 changes made · 1 undo step");
    expect(screen.queryByText("Allow this change?")).not.toBeInTheDocument();
  });

  it("says a denied change was not applied", () => {
    renderMessage(deniedContent);
    const row = screen.getByTestId("chained-apply-outcome");
    expect(row).toHaveAttribute("data-outcome", "not_applied");
    expect(row).toHaveAttribute("data-why", "denied");
    expect(within(row).getByText("Not applied")).toBeInTheDocument();
    expect(
      within(row).getByText("You denied this change. Nothing was changed."),
    ).toBeInTheDocument();
    expect(within(row).getByText(TITLE)).toBeInTheDocument();
    expect(row).not.toHaveTextContent("To undo");
  });

  it("draws no row while the change waits for its card", () => {
    renderMessage([intro, submission, request]);
    expect(
      screen.queryByTestId("chained-apply-outcome"),
    ).not.toBeInTheDocument();
  });

  it("leaves a change whose card the host draws itself to the host", () => {
    const original = componentRegistry.HostCardCodeBlock;
    componentRegistry.HostCardCodeBlock = function SubmittedCardStub({
      content,
    }) {
      return <div data-testid="submitted-card">{content}</div>;
    };
    try {
      const card = {
        toolCallId: SUBMIT,
        language: "host-plan",
        content: "Host card",
      };
      const view = renderMessage(applied, {
        facetId: "doc-facet",
        renderMode: "suggestions",
        cardFenceLanguages: ["host-plan"],
        submittedCards: [card],
      });
      expect(screen.getByTestId("submitted-card")).toHaveTextContent(
        "Host card",
      );
      expect(
        screen.queryByTestId("chained-apply-outcome"),
      ).not.toBeInTheDocument();
      view.unmount();
      renderMessage(applied, {
        facetId: "doc-facet",
        renderMode: "suggestions",
        submittedCards: [card],
      });
      expect(screen.queryByTestId("submitted-card")).not.toBeInTheDocument();
      expect(screen.getByTestId("chained-apply-outcome")).toBeInTheDocument();
    } finally {
      componentRegistry.HostCardCodeBlock = original;
    }
  });
});

describe("ChainedApplyOutcomeRow host note", () => {
  it("draws the host's note under the outcome with the apply and submission call ids", () => {
    const original = componentRegistry.ChainedApplyOutcomeNote;
    const seen: unknown[] = [];
    componentRegistry.ChainedApplyOutcomeNote = function NoteStub({
      messageId,
      outcome,
    }) {
      seen.push({ messageId, ...outcome });
      return <p data-testid="host-note">Check the chart by hand</p>;
    };
    try {
      renderMessage(applied);
      const row = screen.getByTestId("chained-apply-outcome");
      expect(within(row).getByTestId("host-note")).toHaveTextContent(
        "Check the chart by hand",
      );
      expect(seen.at(-1)).toMatchObject({
        messageId: "m1",
        callId: APPLY,
        toolName: "deck_apply_changes",
        submissionCallId: SUBMIT,
      });
    } finally {
      componentRegistry.ChainedApplyOutcomeNote = original;
    }
  });
});

describe("a host's note for a change with nothing to apply", () => {
  const receipt = {
    nothing_to_apply: true,
    flags: [{ kind: "chart", slide: 3, proposed: "Label it Lumen savings" }],
  };
  const flagsOnly = part({
    content_type: "tool_use",
    tool_call_id: SUBMIT,
    tool_name: "deck_submit_changes",
    status: "success",
    input: { intent: "Rename the programme" },
    output: { result: receipt, submission: { status: "accepted" } },
  });

  it("draws the note from the stored receipt, with no outcome row", () => {
    const original = componentRegistry.NothingToApplyNote;
    const seen: unknown[] = [];
    componentRegistry.NothingToApplyNote = function NoteStub(props) {
      seen.push(props);
      return <p data-testid="host-note">Check the chart label by hand</p>;
    };
    try {
      renderMessage([intro, flagsOnly]);
      expect(screen.getByTestId("host-note")).toHaveTextContent(
        "Check the chart label by hand",
      );
      expect(
        screen.queryByTestId("chained-apply-outcome"),
      ).not.toBeInTheDocument();
      expect(seen.at(-1)).toEqual({
        toolName: "deck_submit_changes",
        callId: SUBMIT,
        output: { result: receipt, submission: { status: "accepted" } },
      });
    } finally {
      componentRegistry.NothingToApplyNote = original;
    }
  });

  it("draws nothing for a change the server applied", () => {
    const original = componentRegistry.NothingToApplyNote;
    componentRegistry.NothingToApplyNote = function NoteStub() {
      return <p data-testid="host-note">note</p>;
    };
    try {
      renderMessage(applied);
      expect(screen.queryByTestId("host-note")).not.toBeInTheDocument();
    } finally {
      componentRegistry.NothingToApplyNote = original;
    }
  });
});

describe("ChainedApplyOutcomeRow", () => {
  it.each<[ChainedApplyState, string, string | null]>([
    [{ kind: "applying" }, "Applying…", null],
    [
      { kind: "applied", changed: 1, undoSteps: 3 },
      "Applied",
      "1 change made · 3 undo steps",
    ],
    [{ kind: "applied", changed: 0, undoSteps: 0 }, "Applied", null],
    [
      { kind: "partial", changed: 2, leftOut: 1, undoSteps: 1 },
      "Partly applied",
      "2 changes made · 1 left out · 1 undo step",
    ],
    [
      { kind: "unconfirmed", undoSteps: 2 },
      "Not confirmed",
      "It is not certain whether the change was made. Undoing it takes 2 steps.",
    ],
    [
      { kind: "unconfirmed", undoSteps: 0, paneGone: true },
      "Not confirmed",
      "The Erato pane was closed before Erato heard back. Check the file.",
    ],
    [
      { kind: "not_applied", why: "stale" },
      "Not applied",
      "The file changed after this change was checked. Nothing was changed.",
    ],
    [
      { kind: "not_applied", why: "draft_lost" },
      "Not applied",
      "The Erato pane no longer had this change, for example after a reload. Nothing was changed.",
    ],
  ])("says %j", (state, pill, detail) => {
    renderRow(state);
    expect(screen.getByText(pill)).toBeInTheDocument();
    const shown = screen.queryByTestId("chained-apply-outcome-detail");
    if (detail === null) expect(shown).not.toBeInTheDocument();
    else expect(shown).toHaveTextContent(detail);
  });

  it.each<[ChainedApplyState, boolean]>([
    [{ kind: "applying" }, true],
    [{ kind: "applied", changed: 1, undoSteps: 1 }, true],
    [{ kind: "partial", changed: 1, leftOut: 1, undoSteps: 1 }, true],
    [{ kind: "unconfirmed", undoSteps: 1 }, false],
    [{ kind: "not_applied", why: "stale" }, false],
    [{ kind: "not_applied", why: "failed" }, false],
  ])(
    "shows how to undo only for a change that was made: %j",
    (state, shown) => {
      renderRow(
        state,
        <ChainedApplyOutcomeRow
          outcome={{ callId: APPLY, title: TITLE, summary: SUMMARY, state }}
        />,
      );
      if (shown) expect(screen.getByText(SUMMARY)).toBeInTheDocument();
      else expect(screen.queryByText(/To undo/)).not.toBeInTheDocument();
    },
  );

  it("announces a new outcome but not the one it mounted with", () => {
    const row = (state: ChainedApplyState) => (
      <I18nProvider i18n={i18n}>
        <ChainedApplyOutcomeRow
          outcome={{ callId: APPLY, title: TITLE, state }}
        />
      </I18nProvider>
    );
    const view = render(row({ kind: "applying" }));
    expect(screen.getByRole("status")).toHaveTextContent("");
    view.rerender(row({ kind: "applied", changed: 1, undoSteps: 1 }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Applied. 1 change made · 1 undo step",
    );
  });

  it("marks a failure apart from the user's own choice", () => {
    renderRow({ kind: "not_applied", why: "failed" });
    expect(
      screen.getByText("Not applied").closest("[data-ui='status-pill']"),
    ).toHaveAttribute("data-tone", "error");
  });

  it("marks the user's own refusal calmly", () => {
    renderRow({ kind: "not_applied", why: "never_allowed" });
    expect(
      screen.getByText("Not applied").closest("[data-ui='status-pill']"),
    ).toHaveAttribute("data-tone", "muted");
  });
});
