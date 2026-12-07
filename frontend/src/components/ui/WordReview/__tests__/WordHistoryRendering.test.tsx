import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { ConversationMessagesProvider } from "@/components/ui/Message/ConversationMessages";
import { MessageContent } from "@/components/ui/Message/MessageContent";
import {
  setWordLiveCards,
  useWordMessageLineage,
} from "@/components/ui/WordReview/useWordHistoryMessage";
import { componentRegistry } from "@/config/componentRegistry";
import earlierMessage from "@/lib/wordReview/__tests__/fixtures/history-earlier-message.json";
import edits from "@/lib/wordReview/__tests__/fixtures/history-edits.json";
import noAccepted from "@/lib/wordReview/__tests__/fixtures/history-no-accepted.json";
import retryAccepted from "@/lib/wordReview/__tests__/fixtures/history-retry-accepted.json";
import * as wordHistory from "@/lib/wordReview/wordHistory";
import { isAcceptedWordSubmission } from "@/lib/wordReview/wordHistoryParts";
import { messages as enMessages } from "@/locales/en/messages.json";
import { StaticFeatureConfigProvider } from "@/providers/FeatureConfigProvider";

import type { HostCardCodeBlockProps } from "@/config/componentRegistry";
import type { ContentPart } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { HostArtifact, Message } from "@/types/chat";
import type { Messages } from "@lingui/core";

vi.mock("@/lib/wordReview/wordHistory", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/wordReview/wordHistory")>();
  return {
    ...actual,
    wordHistoryProposal: vi.fn(actual.wordHistoryProposal),
  };
});

beforeAll(async () => {
  i18n.load("en", enMessages as unknown as Messages);
  i18n.activate("en");
  // Load the real lazy card module before timing assertions about its rendered UI.
  await import("@/components/ui/WordReview/WordHistoryCards");
});

const registry = { ...componentRegistry };
afterEach(() => {
  Object.assign(componentRegistry, registry);
  setWordLiveCards(false);
});

const messagesOf = (fixture: { messages: unknown[] }) =>
  globalThis.structuredClone(fixture.messages) as Message[];

const queryClient = new QueryClient();

function chatTree(
  messages: Message[],
  options: {
    messageId?: string;
    hostArtifact?: HostArtifact;
    isStreaming?: boolean;
  } = {},
) {
  const byId = Object.fromEntries(messages.map((m) => [m.id, m]));
  const message = options.messageId
    ? byId[options.messageId]
    : messages[messages.length - 1];
  return (
    <I18nProvider i18n={i18n}>
      <StaticFeatureConfigProvider>
        <ThemeProvider enableCustomTheme={false}>
          <QueryClientProvider client={queryClient}>
            <ConversationMessagesProvider messages={byId}>
              <MessageContent
                content={message.content}
                messageId={message.id}
                hostArtifact={options.hostArtifact}
                isStreaming={options.isStreaming}
              />
            </ConversationMessagesProvider>
          </QueryClientProvider>
        </ThemeProvider>
      </StaticFeatureConfigProvider>
    </I18nProvider>
  );
}

const renderChat = (...args: Parameters<typeof chatTree>) =>
  render(chatTree(...args));

const toolNames = () =>
  screen
    .queryAllByTestId("tool-call-item")
    .map((item) => item.getAttribute("data-tool-name"));

const wordConversation = (
  assistantContent: ContentPart[],
  facetId = "word_document_authoring",
  documentName = "Report.docx",
): Message[] => [
  {
    id: "user-1",
    role: "user",
    content: [],
    createdAt: "2026-10-01T00:00:00Z",
    action_facet_id: facetId,
    action_facet_args: { document_name: documentName },
  },
  {
    id: "assistant-1",
    role: "assistant",
    previous_message_id: "user-1",
    content: assistantContent,
    createdAt: "2026-10-01T00:00:01Z",
  },
];

const isSubmit = (part: ContentPart) =>
  part.content_type === "tool_use" && part.tool_name === "submit_document_plan";

/** The fixture's accepted plan moved to the later message, its reads left behind. */
function planAfterEarlierReads(): Message[] {
  const messages = messagesOf(earlierMessage);
  const [, first, , last] = messages;
  const accepted = first.content.filter(isSubmit);
  first.content = first.content.filter((part) => !isSubmit(part));
  last.content = last.content.map((part) =>
    isSubmit(part) ? accepted[0] : part,
  );
  return messages;
}

const text = (value: string): ContentPart => ({
  content_type: "text",
  text: value,
});

const otherTool: ContentPart = {
  content_type: "tool_use",
  tool_name: "web_search",
  tool_call_id: "search-1",
  status: "success",
  input: { query: "style guide" },
  output: { results: [] },
} as unknown as ContentPart;

async function expectRejectedAttempts() {
  const note = await screen.findByTestId("word-history-not-accepted");
  expect(note).toHaveTextContent(
    "A change was proposed but did not pass validation, so there is nothing to apply.",
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByTestId("word-history-plan")).toBeNull();
  expect(toolNames()).toContain("submit_document_plan");
}

/** The display a proposal's call stores once its tool has a hand-written label. */
const proposalDisplay = (
  part: ContentPart,
  label: { action: "update" | "send"; object_kind: "document" | "email" },
): ContentPart =>
  part.content_type === "tool_use"
    ? {
        ...part,
        display: {
          title: "Proposal",
          description_truncated: false,
          label: { ...label, source: "own_mapping" },
        },
      }
    : part;

const planFence = (plan: unknown) =>
  text(
    `Done.\n\n\`\`\`erato-word-document-plan\n${JSON.stringify(plan)}\n\`\`\``,
  );

const acceptedPlanOf = (messages: Message[]) =>
  wordHistory.acceptedWordPlanFromHistory(
    messages[messages.length - 1].content,
  )!.plan;

describe("Word chats shown outside Word", () => {
  it("folds the reads and attempts of an accepted plan into one read-only card with the full review", async () => {
    const messages = messagesOf(retryAccepted);
    messages[0].action_facet_args = {
      ...messages[0].action_facet_args,
      document_name: "Quarterly.docx",
    };
    renderChat(messages);

    const card = await screen.findByTestId("word-history-plan");
    expect(screen.getAllByTestId("word-history-plan")).toHaveLength(1);
    expect(toolNames()).toEqual([]);
    expect(within(card).getByText("From Word · Quarterly.docx")).toBeVisible();
    expect(
      within(card).getByText(
        "Open this chat in Word with the document to apply.",
      ),
    ).toBeVisible();
    expect(
      within(card).getByRole("button", { name: "Copy text" }),
    ).toBeVisible();
    expect(within(card).queryByText(/^Saved draft/)).toBeNull();
    expect(within(card).queryByTestId("word-plan-not-changed")).toBeNull();
  });

  it("names on the read-only card the sections an accepted retry left out", async () => {
    const messages = messagesOf(retryAccepted);
    const last = messages[messages.length - 1];
    const accepted = last.content.filter(isSubmit).at(-1)!;
    (
      accepted as unknown as { output: { result: Record<string, unknown> } }
    ).output.result.notInProposal = ["§ 6 Lieferung", "§ 11 Kündigung"];
    renderChat(messages);

    const card = await screen.findByTestId("word-history-plan");
    expect(within(card).getByTestId("word-plan-not-changed")).toHaveTextContent(
      "Not changed: § 6 Lieferung, § 11 Kündigung",
    );
  });

  it("keeps the accepted submission as the one step that names the proposal", async () => {
    const messages = messagesOf(retryAccepted);
    const answer = messages[messages.length - 1];
    answer.content = answer.content.map((part) =>
      isAcceptedWordSubmission(part)
        ? proposalDisplay(part, { action: "update", object_kind: "document" })
        : part,
    );
    renderChat(messages);

    await screen.findByTestId("word-history-plan");
    expect(toolNames()).toEqual(["submit_document_plan"]);
    expect(screen.getByTestId("tool-call-proposal-line")).toHaveTextContent(
      "Proposed changes to the document",
    );
  });

  it("renders the chat when a stored proposal label is malformed", async () => {
    const messages = messagesOf(retryAccepted);
    const answer = messages[messages.length - 1];
    answer.content = answer.content.map((part) =>
      isAcceptedWordSubmission(part) && part.content_type === "tool_use"
        ? ({
            ...part,
            display: {
              title: "Proposal",
              description_truncated: false,
              label: {
                action: "comment",
                object_kind: "comment",
                source: "own_mapping",
                items: [null, { fields: { name: "op" } }],
              },
            },
          } as unknown as ContentPart)
        : part,
    );
    renderChat(messages);

    await screen.findByTestId("word-history-plan");
    expect(toolNames()).toEqual(["submit_document_plan"]);
    expect(screen.getByTestId("tool-call-proposal-line")).toHaveTextContent(
      "Proposed comment changes",
    );
  });

  it("folds an accepted submission whose display has no proposal label", async () => {
    const messages = messagesOf(retryAccepted);
    const answer = messages[messages.length - 1];
    answer.content = answer.content.map((part) =>
      isAcceptedWordSubmission(part) && part.content_type === "tool_use"
        ? {
            ...part,
            display: {
              title: "submit_document_plan",
              description_truncated: false,
            },
          }
        : part,
    );
    renderChat(messages);

    await screen.findByTestId("word-history-plan");
    expect(toolNames()).toEqual([]);
    expect(screen.queryByTestId("tool-call-proposal-line")).toBeNull();
  });

  it("rebuilds the review from reads stored in an earlier message", async () => {
    renderChat(planAfterEarlierReads());

    const card = await screen.findByTestId("word-history-plan");
    expect(within(card).getByText("From Word")).toBeVisible();
    expect(within(card).queryByText(/^Saved draft/)).toBeNull();
    expect(toolNames()).toEqual([]);
  });

  it("falls back to the plan-only review when the reads are missing", async () => {
    renderChat(planAfterEarlierReads().slice(2));

    const card = await screen.findByTestId("word-history-plan");
    expect(within(card).getByText(/^Saved draft/)).toBeVisible();
  });

  it("keeps rejected attempts in the trace and says calmly that nothing can be applied", async () => {
    renderChat(messagesOf(noAccepted));
    await expectRejectedAttempts();
  });

  it("keeps a later answer's rejected retry in the trace", async () => {
    renderChat(messagesOf(earlierMessage));
    await expectRejectedAttempts();
  });

  it("lists the changes of a plan with nothing to apply under Check this, with no failure note", async () => {
    const nothing = {
      content_type: "tool_use",
      tool_name: "submit_document_plan",
      tool_call_id: "submit-nothing",
      status: "success",
      input: { snapshot: "snap-1" },
      output: {
        status: "success",
        submission: { status: "accepted" },
        submission_outcome: {
          status: "accepted",
          attempts_used: 2,
          max_attempts: 5,
        },
        result: {
          snapshot: "snap-1",
          nothing_to_apply: true,
          flags: [
            {
              kind: "field-result",
              ref: "b2",
              field: "REF",
              excerpt: "4.2",
              proposed: "See section 3.2",
            },
          ],
        },
      },
    } as unknown as ContentPart;
    const rejected = {
      ...nothing,
      tool_call_id: "submit-first",
      status: "error",
      output: {
        status: "error",
        submission: { status: "retry", attempts_remaining: 4 },
        validation_errors: [{ path: "", code: "x", message: "x" }],
      },
    } as unknown as ContentPart;
    const content = [rejected, nothing, text("Change 4.2 in Word.")];
    expect(content.some(isAcceptedWordSubmission)).toBe(false);
    renderChat(wordConversation(content));

    const list = await screen.findByTestId("word-plan-check-this");
    expect(list).toHaveTextContent(
      "“4.2”: Word works out this REF field itself",
    );
    expect(list).toHaveTextContent("Proposed: See section 3.2");
    expect(screen.queryByTestId("word-history-not-accepted")).toBeNull();
    expect(screen.queryByTestId("word-history-plan")).toBeNull();
  });

  it("lists them in the Word pane too, where the host draws the cards", async () => {
    componentRegistry.HostCardCodeBlock = function NoCard() {
      return null;
    };
    const nothing = {
      content_type: "tool_use",
      tool_name: "submit_document_plan",
      tool_call_id: "submit-nothing",
      status: "success",
      input: { snapshot: "snap-1" },
      output: {
        status: "success",
        submission: { status: "accepted" },
        result: {
          snapshot: "snap-1",
          nothing_to_apply: true,
          flags: [{ kind: "chart", ref: "b2", proposed: "42" }],
        },
      },
    } as unknown as ContentPart;
    renderChat(wordConversation([nothing]), {
      hostArtifact: {
        facetId: "word_document_authoring",
        renderMode: "suggestions",
        cardFenceLanguages: ["erato-word-document-plan"],
      },
    });

    expect(await screen.findByTestId("word-plan-check-this")).toHaveTextContent(
      "Proposed: 42",
    );
  });

  it("says nothing about attempts while the answer still streams", () => {
    renderChat(messagesOf(noAccepted), { isStreaming: true });
    expect(screen.queryByTestId("word-history-not-accepted")).toBeNull();
    expect(toolNames()).toContain("submit_document_plan");
  });

  it("hides an echoed plan fence beside the accepted submission's card", async () => {
    const messages = messagesOf(retryAccepted);
    const assistant = messages[messages.length - 1];
    assistant.content = [
      ...assistant.content,
      planFence(acceptedPlanOf(messages)),
    ];
    renderChat(messages);

    expect(await screen.findAllByTestId("word-history-plan")).toHaveLength(1);
    expect(screen.queryByText(/"readToken"/)).toBeNull();
  });

  it("shows an echoed plan without an accepted submission as the plan-only card", async () => {
    const plan = acceptedPlanOf(messagesOf(retryAccepted));
    renderChat(wordConversation([planFence(plan)]));

    const card = await screen.findByTestId("word-history-plan");
    expect(within(card).getByText(/^Saved draft/)).toBeVisible();
    expect(within(card).getByText("From Word · Report.docx")).toBeVisible();
    expect(screen.queryByText(/"readToken"/)).toBeNull();
  });

  it("keeps an echoed plan that does not parse as code", async () => {
    renderChat(wordConversation([planFence({ version: 1 })]));

    expect(await screen.findByText(/"version"/)).toBeInTheDocument();
    expect(screen.queryByTestId("word-history-plan")).toBeNull();
  });

  it("does not rebuild the proposal for text streamed after the accepted plan", async () => {
    const messages = messagesOf(retryAccepted);
    const view = renderChat(messages, { isStreaming: true });
    await screen.findByTestId("word-history-plan");
    const built = vi.mocked(wordHistory.wordHistoryProposal).mock.calls.length;

    const assistant = messages[messages.length - 1];
    for (const token of ["Here", " is", " the plan."]) {
      assistant.content = [...assistant.content, text(token)];
      view.rerender(
        chatTree([...messages.slice(0, -1), { ...assistant }], {
          isStreaming: true,
        }),
      );
    }

    expect(screen.getByText(/the plan\./)).toBeInTheDocument();
    expect(vi.mocked(wordHistory.wordHistoryProposal).mock.calls).toHaveLength(
      built,
    );
  });

  it("shows paragraph edits before and after, against the request's paragraphs", async () => {
    const messages = messagesOf(edits);
    renderChat(messages);

    const card = await screen.findByTestId("word-history-edits");
    expect(within(card).getByText("Change 9 paragraphs")).toBeVisible();
    expect(within(card).getByText("Paragraphs 1–9")).toBeVisible();
    expect(
      within(card).getByRole("tab", { name: "Original" }),
    ).not.toBeDisabled();
    fireEvent.click(within(card).getByRole("tab", { name: "Original" }));
    expect(card).toHaveTextContent(
      "To help, please tell me what you want to do:",
    );
    fireEvent.click(within(card).getByRole("tab", { name: "Proposed" }));
    expect(card).toHaveTextContent(
      "To help you, tell me what you’d like to do:",
    );
    expect(within(card).getByText("From Word")).toBeVisible();
    expect(toolNames()).toEqual(["propose_client_action"]);
    expect(document.querySelector("pre.message-content-code-block")).toBeNull();
  });

  it("names a labelled client action proposal in one line beside its card", async () => {
    const messages = messagesOf(edits);
    const answer = messages[messages.length - 1];
    answer.content = answer.content.map((part) =>
      part.content_type === "tool_use" &&
      part.tool_name === "propose_client_action"
        ? proposalDisplay(part, { action: "update", object_kind: "document" })
        : part,
    );
    renderChat(messages);

    await screen.findByTestId("word-history-edits");
    expect(toolNames()).toEqual(["propose_client_action"]);
    const line = screen.getByTestId("tool-call-proposal-line");
    expect(line).toHaveTextContent("Proposed changes to the document");
    expect(
      screen.getByRole("button", { name: /Proposed changes/ }),
    ).not.toHaveTextContent("propose_client_action");
  });

  it("shows an insert fence as the text to insert", async () => {
    renderChat(
      wordConversation(
        [text("Here it is:\n\n```erato-word-insert\nDear team,\nThanks.\n```")],
        "word_compose",
      ),
    );

    const card = await screen.findByTestId("word-history-insert");
    expect(card).toHaveTextContent("Dear team, Thanks.");
    expect(within(card).getByText("From Word · Report.docx")).toBeVisible();
  });

  it("keeps an incomplete edits fence as code", () => {
    renderChat(
      wordConversation([text('```erato-word-edits\n{"edits":[{"paragr\n```')]),
    );

    expect(screen.queryByTestId("word-history-edits")).toBeNull();
    expect(screen.getByText(/"paragr/)).toBeInTheDocument();
  });

  it("folds the section plan and parts of a change in parts into the card", async () => {
    const [user, assistant] = messagesOf(retryAccepted);
    const part = (tool_name: string, n: number): ContentPart =>
      ({
        content_type: "tool_use",
        tool_name,
        tool_call_id: `${tool_name}-${n}`,
        status: "success",
        input: {},
        output: { status: "success", result: { status: "ready" } },
      }) as unknown as ContentPart;
    renderChat([
      user,
      {
        ...assistant,
        content: [
          part("plan_document_sections", 1),
          part("write_document_section", 2),
          part("write_document_section", 3),
          ...assistant.content,
        ],
      },
    ]);

    await screen.findByTestId("word-history-plan");
    expect(toolNames()).toEqual([]);
  });

  it("keeps the other tool calls of a plan message", async () => {
    const [user, assistant] = messagesOf(retryAccepted);
    renderChat([
      user,
      { ...assistant, content: [otherTool, ...assistant.content] },
    ]);

    await screen.findByTestId("word-history-plan");
    expect(toolNames()).toEqual(["web_search"]);
  });

  it("leaves Word tool calls alone in a chat without a Word facet", () => {
    const [user, assistant] = messagesOf(retryAccepted);
    renderChat([{ ...user, action_facet_id: undefined }, assistant]);

    expect(screen.queryByTestId("word-history-plan")).toBeNull();
    expect(toolNames()).toContain("submit_document_plan");
  });

  it("keeps the erato-appointment card of a Word chat", () => {
    renderChat(
      wordConversation([
        text(
          '```erato-appointment\n{"start":"2026-07-09T10:00:00+02:00","end":"2026-07-09T11:00:00+02:00","subject":"Quarterly sync"}\n```',
        ),
      ]),
    );

    expect(screen.getByText("Suggested appointment")).toBeInTheDocument();
  });

  it("keeps a host's registered appointment renderer", () => {
    componentRegistry.EratoAppointmentCodeBlock = function Appointment({
      content,
    }) {
      return <div data-testid="appointment-block">{content}</div>;
    };
    renderChat(
      wordConversation([
        text(
          '```erato-appointment\n{"start":"2026-07-09T10:00:00+02:00"}\n```',
        ),
      ]),
    );

    expect(screen.getByTestId("appointment-block")).toBeInTheDocument();
  });
});

const KEPT_ITEMS = [
  "⟦1⟧…⟦/1⟧ a link around the text between; that text may change",
  '⟦2⟧ a field showing "2026-10-10"',
].join("\n");

const selectionConversation = (
  answer: string,
  args: Record<string, string> = {},
): Message[] => {
  const [user, assistant] = wordConversation([text(answer)], "word_selection");
  user.action_facet_args = {
    document_name: "Report.docx",
    selected_text:
      "MX1 Alpha ⟦1⟧link⟦/1⟧ golf ⟦2⟧ hotel.\nPL1 Plain paragraph kilo.",
    selection_role: "rewrite",
    selection_shape: "multi_paragraph",
    paragraph_count: "2",
    truncated: "false",
    kept_items: KEPT_ITEMS,
    ...args,
  };
  return [user, assistant];
};

const replaceFence = (content: string) =>
  `\`\`\`erato-word-replace\n${content}\n\`\`\``;

const REWRITE = "MX1 Alpha ⟦1⟧link⟦/1⟧ ⟦2⟧ hotel, shorter.\nPL1 Plain.";

function shownText(card: HTMLElement, view: "Original" | "Proposed") {
  fireEvent.click(within(card).getByRole("tab", { name: view }));
  return within(card).getByRole("tabpanel").textContent;
}

describe("Word selection replies shown outside Word", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("shows a Replace fence as a read-only comparison with the selection", async () => {
    renderChat(selectionConversation(`Tighter:\n\n${replaceFence(REWRITE)}`));

    const card = await screen.findByTestId("word-history-replace");
    expect(document.querySelector("pre.message-content-code-block")).toBeNull();
    expect(
      within(card).getByText("Rewrite of the selected passage"),
    ).toBeVisible();
    expect(
      within(card).getByText("Selection when requested → proposed replacement"),
    ).toBeVisible();
    expect(within(card).getByText("From Word · Report.docx")).toBeVisible();
    expect(
      within(card).getByText(
        "Open this chat in Word with the document to apply.",
      ),
    ).toBeVisible();
    expect(shownText(card, "Original")).toBe(
      "MX1 Alpha [link]link[/link] golf [2026-10-10] hotel.↵\nPL1 Plain paragraph kilo.",
    );
    expect(shownText(card, "Proposed")).toBe(
      "MX1 Alpha [link]link[/link] [2026-10-10] hotel, shorter.↵\nPL1 Plain.",
    );
    expect(card.textContent).not.toMatch(/[⟦⟧]/u);
  });

  it.each([
    [
      "context only",
      { selection_role: "context_only" },
      "Word could not replace this selection, so only the proposal is shown.",
    ],
    [
      "cut",
      { truncated: "true" },
      "The selection was not stored in full, so only the proposal is shown.",
    ],
    [
      "short of its paragraph count",
      { paragraph_count: "3" },
      "The selection was not stored in full, so only the proposal is shown.",
    ],
  ])(
    "shows the proposal alone when the selection is %s",
    async (_case, args, hint) => {
      renderChat(selectionConversation(replaceFence(REWRITE), args));

      const card = await screen.findByTestId("word-history-replace");
      expect(within(card).getByText(hint)).toBeVisible();
      expect(
        within(card).getByRole("tab", { name: "Original" }),
      ).toBeDisabled();
      expect(within(card).getByRole("tabpanel")).toHaveTextContent(
        "MX1 Alpha [link]link[/link] [2026-10-10] hotel, shorter.",
      );
    },
  );

  it("labels markers by number on both sides without kept_items", async () => {
    renderChat(
      selectionConversation(replaceFence(REWRITE), { kept_items: "" }),
    );

    const card = await screen.findByTestId("word-history-replace");
    expect(shownText(card, "Original")).toContain(
      "[item 1]link[/item 1] golf [item 2] hotel.",
    );
    expect(shownText(card, "Proposed")).toContain(
      "[item 1]link[/item 1] [item 2] hotel, shorter.",
    );
  });

  it("joins the lines of a single-paragraph reply, as Word would write it", async () => {
    renderChat(
      selectionConversation(replaceFence("Alpha\n\nshorter."), {
        selected_text: "Alpha bravo.",
        selection_shape: "paragraph",
        paragraph_count: "1",
        kept_items: "",
      }),
    );

    const card = await screen.findByTestId("word-history-replace");
    expect(shownText(card, "Proposed")).toBe("Alpha shorter.");
  });

  it("copies the proposal with each item's own text in place of its markers", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderChat(selectionConversation(replaceFence(REWRITE)));

    const card = await screen.findByTestId("word-history-replace");
    fireEvent.click(within(card).getByRole("button", { name: "Copy text" }));
    expect(writeText).toHaveBeenCalledWith(
      "MX1 Alpha link 2026-10-10 hotel, shorter.\nPL1 Plain.",
    );
  });

  it("labels format spans by their emphasis and copies the proposal without their markers", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderChat(
      selectionConversation(
        replaceFence("A ⟦2⟧slanted⟦/2⟧ and ⟦1⟧strong⟦/1⟧ ⟦3⟧ word."),
        {
          selected_text: "A ⟦1⟧bold⟦/1⟧ and ⟦2⟧italic⟦/2⟧ ⟦3⟧ word.",
          selection_shape: "paragraph",
          paragraph_count: "1",
          kept_items: [
            "⟦1⟧…⟦/1⟧ formatting: bold",
            "⟦2⟧…⟦/2⟧ formatting: italic, underline",
            '⟦3⟧ a field showing "7"',
          ].join("\n"),
        },
      ),
    );

    const card = await screen.findByTestId("word-history-replace");
    expect(shownText(card, "Original")).toBe(
      "A [bold]bold[/bold] and [italic, underline]italic[/italic, underline] [7] word.",
    );
    expect(shownText(card, "Proposed")).toBe(
      "A [italic, underline]slanted[/italic, underline] and [bold]strong[/bold] [7] word.",
    );
    fireEvent.click(within(card).getByRole("button", { name: "Copy text" }));
    expect(writeText).toHaveBeenCalledWith("A slanted and strong 7 word.");
  });

  it("gives each Replace version its own card", async () => {
    renderChat(
      selectionConversation(
        `One:\n\n${replaceFence(REWRITE)}\n\nOr:\n\n${replaceFence("MX1 ⟦1⟧link⟦/1⟧ ⟦2⟧.\nPL1.")}`,
      ),
    );

    const cards = await screen.findAllByTestId("word-history-replace");
    expect(cards).toHaveLength(2);
    expect(shownText(cards[1], "Proposed")).toBe(
      "MX1 [link]link[/link] [2026-10-10].↵\nPL1.",
    );
  });
});

describe("Word chats in the Word host", () => {
  const stub = ({ language, content }: HostCardCodeBlockProps) => (
    <div data-testid="host-card" data-language={language}>
      {content}
    </div>
  );

  it("leaves stamped messages to the host renderer", () => {
    componentRegistry.HostCardCodeBlock = stub;
    const messages = messagesOf(edits);
    renderChat(messages, {
      hostArtifact: {
        facetId: "word_document_authoring",
        renderMode: "suggestions",
        cardFenceLanguages: ["erato-word-edits"],
      },
    });

    expect(screen.getByTestId("host-card")).toHaveAttribute(
      "data-language",
      "erato-word-edits",
    );
    expect(screen.queryByTestId("word-history-edits")).toBeNull();
  });

  it("leaves a Replace fence to the host renderer", () => {
    componentRegistry.HostCardCodeBlock = stub;
    renderChat(selectionConversation(replaceFence(REWRITE)), {
      hostArtifact: {
        facetId: "word_selection",
        renderMode: "suggestions",
        cardFenceLanguages: ["erato-word-replace"],
      },
    });

    expect(screen.getByTestId("host-card")).toHaveAttribute(
      "data-language",
      "erato-word-replace",
    );
    expect(screen.queryByTestId("word-history-replace")).toBeNull();
  });

  it("cards no unstamped Replace fence once Word declares its live cards", () => {
    setWordLiveCards(true);
    renderChat(selectionConversation(replaceFence(REWRITE)));

    expect(screen.queryByTestId("word-history-replace")).toBeNull();
    expect(
      document.querySelector("pre.message-content-code-block"),
    ).toHaveTextContent("⟦1⟧link⟦/1⟧");
  });

  it("does not fold or card unstamped Word messages once Word declares its live cards", () => {
    componentRegistry.HostCardCodeBlock = stub;
    setWordLiveCards(true);
    renderChat(messagesOf(retryAccepted));

    expect(screen.queryByTestId("word-history-plan")).toBeNull();
    expect(toolNames()).toContain("submit_document_plan");
  });

  it("still shows read-only Word cards in a host with a card renderer of its own", async () => {
    componentRegistry.HostCardCodeBlock = stub;
    renderChat(messagesOf(retryAccepted));

    expect(await screen.findByTestId("word-history-plan")).toBeVisible();
    expect(toolNames()).toEqual([]);
  });
});

describe("the Word lineage selector", () => {
  it("re-renders only when a message of its own branch changes", () => {
    let renders = 0;
    function Reader() {
      renders++;
      return <span>{useWordMessageLineage("b").length}</span>;
    }
    const reader = <Reader />;
    const message = (id: string, previous?: string, body = "") =>
      ({
        id,
        role: "assistant",
        previous_message_id: previous,
        createdAt: "2026-10-01T00:00:00Z",
        content: [text(body)],
      }) as Message;
    const a = message("a");
    const b = message("b", "a");
    const view = render(
      <ConversationMessagesProvider messages={{ a, b, c: message("c") }}>
        {reader}
      </ConversationMessagesProvider>,
    );
    expect(view.container).toHaveTextContent("2");
    const settled = renders;

    view.rerender(
      <ConversationMessagesProvider
        messages={{ a, b, c: message("c", undefined, "token") }}
      >
        {reader}
      </ConversationMessagesProvider>,
    );
    expect(renders).toBe(settled);

    view.rerender(
      <ConversationMessagesProvider
        messages={{ a: message("a", undefined, "edited"), b, c: message("c") }}
      >
        {reader}
      </ConversationMessagesProvider>,
    );
    expect(renders).toBe(settled + 1);
  });
});
