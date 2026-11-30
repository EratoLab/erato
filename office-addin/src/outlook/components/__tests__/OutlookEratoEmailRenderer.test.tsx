import { i18n } from "@lingui/core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createMockAsyncResult } from "../../../test/helpers/asyncResult";
import { createMockMessageCompose } from "../../../test/mocks/outlook/composeMail";
import {
  installMockMailbox,
  uninstallMockMailbox,
} from "../../../test/mocks/outlook/mailbox";
import {
  getOrMintItemIdentity,
  UNSAVED_COMPOSE_IDENTITY_PREFIX,
} from "../../sessionPolicy/outlookAnchor";
import {
  createOutlookProposalExecutor,
  markOutlookFormOpened,
  outlookFormOpened,
} from "../../utils/outlookProposalApply";
import { OutlookEratoEmailRenderer } from "../OutlookEratoEmailRenderer";

import type * as ComposeSelectionStore from "../../hooks/composeSelectionStore";
import type * as EratoLibrary from "@erato/frontend/library";

// The renderer's collaborators are mocked at the seams the tests steer:
// the artifact + chat snapshot (what AddinChat stamps), the current Outlook
// item identity, the user's server decisions, and the Office.js reply module —
// the tests only assert WHETHER the reply form is reached, never how.
const mockUseOutlookMailItem = vi.fn();
const mockUseOutlookArtifact = vi.fn();
const mockUseChatContext = vi.fn();
const mockOpenReplyForm = vi.fn();
const mockCopyEmailToClipboard = vi.fn();
const mockToast = vi.fn();
const mockDismissToast = vi.fn();
const draftUpdate = {
  canUpdateDraft: vi.fn(() => true),
  updateDraft: vi.fn(async () => {}),
};
const server = vi.hoisted(() => ({
  decisions: {},
}));
const mockComposeSelection = vi.fn(
  (): { data: string; sourceProperty: string; hasBodyCursor?: boolean } => ({
    data: "",
    sourceProperty: "body",
  }),
);

const realLibrary = await vi.hoisted(() =>
  vi.importActual<typeof EratoLibrary>("@erato/frontend/library"),
);

vi.mock("@erato/frontend/library", async () => ({
  toast: {
    custom: (...args: unknown[]) => mockToast(...args),
    dismiss: (...args: unknown[]) => mockDismissToast(...args),
  },
  Button: ({ icon: _icon, ...props }: Record<string, unknown>) => (
    <button type="button" {...props} />
  ),
  isEmailDraftHtml: realLibrary.isEmailDraftHtml,
  sanitizeHtmlPreview: realLibrary.sanitizeHtmlPreview,
  emailDraftHtmlToText: realLibrary.emailDraftHtmlToText,
  copyEmailToClipboard: (...args: unknown[]) =>
    Promise.resolve(mockCopyEmailToClipboard(...args)),
  useChatContext: () => mockUseChatContext(),
  ...(await import("../../../test/helpers/eratoLibraryMock")).chatHooksFrom(
    () => mockUseChatContext(),
  ),
  useOutlookArtifact: () => mockUseOutlookArtifact(),
  useApprovalTools: () => [
    { qualified_name: "outlook/open_reply", client_actions: ["outlook.reply"] },
    {
      qualified_name: "outlook/open_reply_all",
      client_actions: ["outlook.reply_all"],
    },
  ],
  useProfile: () => ({
    profile: { client_tool_decisions: server.decisions },
  }),
}));

vi.mock("../../providers/OutlookMailItemProvider", () => ({
  useOutlookMailItem: () => mockUseOutlookMailItem(),
}));
vi.mock("../../providers/OutlookDraftUpdateProvider", () => ({
  useOutlookDraftUpdate: () => draftUpdate,
}));

vi.mock("../../hooks/composeSelectionStore", async (importOriginal) => ({
  ...(await importOriginal<typeof ComposeSelectionStore>()),
  useComposeSelectionSnapshot: () => mockComposeSelection(),
}));

vi.mock("../../utils/outlookReadReply", () => ({
  ReplyBodyTooLargeError: class ReplyBodyTooLargeError extends Error {},
  isReplyFormHostSupported: () => true,
  openReplyForm: (...args: unknown[]) => mockOpenReplyForm(...args),
}));

const FACET = "outlook_reply_from_read";
const REPLY = "outlook.reply";

interface TestArtifact {
  facetId: string;
  bodyFormat: "text" | "html";
  renderMode: "body" | "suggestions";
  messageId: string;
  allowedClientActions: string[];
  isFreshCompletion?: boolean;
  itemIdentity?: string;
  proposedClientAction?: string;
  rewriteTarget?: { selectedText: string; sourceProperty: "body" | "subject" };
  draftTarget?: { bodyText: string };
}

let nextMessageId = 0;

function makeArtifact(overrides: Partial<TestArtifact> = {}): TestArtifact {
  nextMessageId += 1;
  return {
    facetId: FACET,
    bodyFormat: "text",
    renderMode: "body",
    messageId: `msg-${nextMessageId}`,
    allowedClientActions: ["outlook.reply", "outlook.reply_all"],
    ...overrides,
  };
}

function prime(options: {
  artifact: TestArtifact;
  currentItemIdentity: string | null;
  /** The user's decisions on the server, by tool. */
  decisions?: Record<string, string>;
  /** The stored answer's parts. */
  content?: unknown[];
}) {
  mockUseOutlookArtifact.mockReturnValue(options.artifact);
  mockUseOutlookMailItem.mockReturnValue({
    mailItem: { isComposeMode: false },
    itemIdentity: options.currentItemIdentity,
  });
  mockUseChatContext.mockReturnValue({
    currentChatId: "chat-1",
    messages: {
      [options.artifact.messageId]: {
        id: options.artifact.messageId,
        role: "assistant",
        content: options.content,
      },
    },
    messageOrder: [options.artifact.messageId],
  });
  server.decisions = options.decisions ?? {};
}

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("OutlookEratoEmailRenderer — wrong-item guard", () => {
  it("blocks a reply click with the stale-item error when the draft was sent from a different email", () => {
    prime({
      artifact: makeArtifact({
        isFreshCompletion: true,
        itemIdentity: "item-a",
      }),
      currentItemIdentity: "item-b",
    });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Reply" }));

    expect(mockOpenReplyForm).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "written for a different email",
    );
  });

  it("keeps the guard active for a regenerated draft re-seeded with the ORIGINAL exchange's identity", () => {
    // Regenerate/edit replays the ORIGINAL email (it rides in the stored
    // user message), so AddinChat seeds the new completion with the original
    // exchange's send-time identity — the artifact looks exactly like this.
    // A user who switched to another email before regenerating must still be
    // blocked: the draft was written for the original one.
    prime({
      artifact: makeArtifact({
        isFreshCompletion: true,
        itemIdentity: "item-original",
      }),
      currentItemIdentity: "item-b",
    });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Reply" }));

    expect(mockOpenReplyForm).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "written for a different email",
    );
  });

  it("still fails closed on a fresh completion without an identity (defense against a broken stamping invariant)", () => {
    // AddinChat no longer produces this shape — an identity-unknown
    // completion is not stamped fresh at all and degrades to a history-like
    // draft (see the dedicated describe below). The renderer keeps the
    // fail-closed rule for the OutlookArtifact contract regardless: fresh
    // without identity must never behave as unguarded.
    prime({
      artifact: makeArtifact({ isFreshCompletion: true }),
      currentItemIdentity: "item-a",
    });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Reply" }));

    expect(mockOpenReplyForm).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "written for a different email",
    );
  });

  it("opens the reply form when the send-time and current identities match", async () => {
    prime({
      artifact: makeArtifact({
        isFreshCompletion: true,
        itemIdentity: "item-a",
      }),
      currentItemIdentity: "item-a",
    });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    });

    expect(mockOpenReplyForm).toHaveBeenCalledWith(REPLY, "Draft body", false);
  });
});

describe("OutlookEratoEmailRenderer — identity-unknown completions degrade to history-like drafts", () => {
  // When no send-time identity is known for a regenerate/edit (e.g. after a
  // reload — the identity map is in-memory only), AddinChat does NOT stamp
  // the completion fresh. The artifact is then indistinguishable from a
  // history draft: buttons stay usable and the stale-item error never fires
  // (it requires a KNOWN mismatching identity). A click executes directly —
  // the reply form is the review surface (universal click-is-consent).

  it("executes a click directly with no stale-item error", async () => {
    prime({ artifact: makeArtifact(), currentItemIdentity: "item-a" });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    });

    expect(mockOpenReplyForm).toHaveBeenCalledWith(REPLY, "Draft body", false);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("OutlookEratoEmailRenderer — the user's decisions", () => {
  it("opens nothing on its own for a proposal, whatever the user decided for Erato", () => {
    prime({
      artifact: makeArtifact({
        isFreshCompletion: true,
        itemIdentity: "item-a",
        proposedClientAction: REPLY,
      }),
      currentItemIdentity: "item-a",
      decisions: { "outlook/open_reply": "always_allow" },
    });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    expect(mockOpenReplyForm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Reply" })).toBeEnabled();
  });

  it("hides an action the user set to Never and keeps the others", () => {
    prime({
      artifact: makeArtifact(),
      currentItemIdentity: "item-a",
      decisions: { "outlook/open_reply_all": "never_allow" },
    });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    expect(screen.queryByRole("button", { name: "Reply All" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
  });

  it("shows Opened! only on the button that opened the form", async () => {
    prime({ artifact: makeArtifact(), currentItemIdentity: "item-a" });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reply All" }));
    });

    expect(mockOpenReplyForm).toHaveBeenCalledWith(
      "outlook.reply_all",
      "Draft body",
      false,
    );
    expect(screen.getByRole("button", { name: "Opened!" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
  });
});

describe("OutlookEratoEmailRenderer — where Erato's proposed reply stands", () => {
  const APPLY_ID = "call-propose.apply";
  const proposed = (apply?: Record<string, unknown>) => [
    { content_type: "text", text: "```erato-email\nDraft body\n```\n" },
    {
      content_type: "tool_use",
      tool_call_id: "call-propose",
      tool_name: "propose_client_action",
      status: "success",
      input: { action: REPLY },
      output: {
        apply: { call_id: APPLY_ID },
        action: REPLY,
        status: "proposed",
      },
    },
    ...(apply
      ? [
          {
            content_type: "tool_use",
            tool_call_id: APPLY_ID,
            tool_name: "open_reply",
            input: {},
            ...apply,
          },
        ]
      : []),
  ];
  const show = (
    content: unknown[],
    block = "Draft body",
    before?: (artifact: TestArtifact) => void,
  ) => {
    const artifact = makeArtifact({ proposedClientAction: REPLY });
    before?.(artifact);
    prime({ artifact, currentItemIdentity: "item-a", content });
    render(<OutlookEratoEmailRenderer content={block} isHtml={false} />);
  };

  it("says the reply waits for the decision, which stays the one primary action", () => {
    show(proposed());

    expect(screen.getByTestId("outlook-proposal-status")).toHaveTextContent(
      "Waiting for your decision",
    );
    expect(screen.getByRole("button", { name: "Reply" })).toHaveAttribute(
      "variant",
      "secondary",
    );
  });

  it("speaks only for the draft the proposal opens, and fills no button beside it", () => {
    show(
      [
        { content_type: "text", text: "```text\nAn aside\n```\n" },
        ...proposed(),
      ],
      "An aside",
    );

    expect(screen.queryByTestId("outlook-proposal-status")).toBeNull();
    expect(screen.getByRole("button", { name: "Reply" })).toHaveAttribute(
      "variant",
      "secondary",
    );
  });

  it("does not say no reply was opened when the draft's own button opened one", () => {
    show(
      proposed({
        status: "error",
        output: { status: "rejected", reason: "user_rejected" },
      }),
      "Draft body",
      (artifact) => markOutlookFormOpened(artifact.messageId, REPLY),
    );

    expect(screen.queryByTestId("outlook-proposal-status")).toBeNull();
  });

  it("says no reply was opened after the user denied it", () => {
    show(
      proposed({
        status: "error",
        output: { status: "rejected", reason: "user_rejected" },
      }),
    );

    expect(screen.getByTestId("outlook-proposal-status")).toHaveTextContent(
      "Denied. No reply was opened.",
    );
    expect(screen.getByRole("button", { name: "Reply" })).toBeEnabled();
  });

  it("says the reply opened once the server's call did", () => {
    show(
      proposed({
        status: "success",
        output: { result: { status: "applied" } },
      }),
    );

    expect(screen.getByTestId("outlook-proposal-status")).toHaveTextContent(
      "Reply opened in Outlook.",
    );
  });

  it("names another open email as why no reply opened", () => {
    show(
      proposed({
        status: "success",
        output: { result: { status: "unavailable", reason: "other_item" } },
      }),
    );

    expect(screen.getByTestId("outlook-proposal-status")).toHaveTextContent(
      "a different email is open now",
    );
  });

  it("gives the way forward when the draft was too large to prefill", () => {
    show(
      proposed({
        status: "success",
        output: { result: { status: "failed", reason: "too_large" } },
      }),
    );

    expect(screen.getByTestId("outlook-proposal-status")).toHaveTextContent(
      "Draft is too large to prefill a reply. Use Copy and paste it into a reply instead.",
    );
  });

  it("turns the draft's own reply buttons off while the server's call opens the reply", () => {
    show(proposed({ status: "in_progress" }));

    expect(screen.getByTestId("outlook-proposal-status")).toHaveTextContent(
      "Opening the reply…",
    );
    expect(screen.getByRole("button", { name: "Reply" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reply All" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(mockOpenReplyForm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();
  });

  it("keeps the reply buttons of another draft in the answer usable meanwhile", () => {
    show(
      [
        { content_type: "text", text: "```text\nAn aside\n```\n" },
        ...proposed({ status: "in_progress" }),
      ],
      "An aside",
    );

    expect(screen.getByRole("button", { name: "Reply" })).toBeEnabled();
  });

  it("opens one form when the server's call arrives while the draft's own button still opens it", async () => {
    let finish!: () => void;
    mockOpenReplyForm.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    let artifact!: TestArtifact;
    show(proposed(), "Draft body", (shown) => {
      artifact = shown;
    });
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(mockOpenReplyForm).toHaveBeenCalledTimes(1);

    const execute = createOutlookProposalExecutor("open_reply", () => ({
      itemIdentity: () => "item-a",
      message: () => ({
        content: proposed() as EratoLibrary.ContentPart[],
        artifact,
        sendItemIdentity: undefined,
        latest: true,
      }),
    }));
    const answer = await execute(
      {
        proposal_call_id: "call-propose",
        action: REPLY,
        item_identity: "item-a",
      },
      {
        toolCallId: `${artifact.messageId}.apply`,
        messageId: artifact.messageId,
        chatId: "chat-1",
      },
    );

    expect(answer).toMatchObject({
      result: { status: "applied", reason: "already_applied" },
    });
    expect(mockOpenReplyForm).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it("lets the server's call open the reply after the draft's own button failed to", async () => {
    mockOpenReplyForm.mockRejectedValueOnce(new Error("host"));
    let artifact!: TestArtifact;
    show(proposed(), "Draft body", (shown) => {
      artifact = shown;
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Failed to open the reply form.",
    );
    expect(outlookFormOpened(artifact.messageId, REPLY)).toBe(false);
  });

  it("follows the newest proposal once a change was asked for on the card", () => {
    const [draft, first, firstCall] = proposed({
      status: "error",
      output: { status: "change_requested" },
    });
    show([
      draft,
      first,
      firstCall,
      {
        content_type: "tool_use",
        tool_call_id: "call-again",
        tool_name: "propose_client_action",
        status: "success",
        input: { action: REPLY },
        output: { apply: { call_id: "call-again.apply" }, action: REPLY },
      },
    ]);

    expect(screen.getByTestId("outlook-proposal-status")).toHaveTextContent(
      "Waiting for your decision",
    );
  });

  it("says Stop ended the call before any reply opened", () => {
    show(
      proposed({
        status: "error",
        output: { status: "cancelled", reason: "aborted" },
      }),
    );

    expect(screen.getByTestId("outlook-proposal-status")).toHaveTextContent(
      "Stopped. No reply was opened.",
    );
  });

  it("adds no line and keeps the proposed button primary without a call of the server", () => {
    show([{ content_type: "text", text: "```erato-email\nDraft body\n```\n" }]);

    expect(screen.queryByTestId("outlook-proposal-status")).toBeNull();
    expect(screen.getByRole("button", { name: "Reply" })).toHaveAttribute(
      "variant",
      "primary",
    );
  });
});

describe("OutlookEratoEmailRenderer — read-reply gate tracks the reactive item signal", () => {
  // Stale-memo fix (ERMAIN-364): read actions gate on the REACTIVE isReadMode
  // (from the mail-item provider) plus the host-static isReplyFormHostSupported
  // (mocked true), never a live item read — so reply buttons appear in read
  // mode and are withheld when the provider reports compose / no item, instead
  // of caching a stale empty result.
  function primeMailItem(mailItem: unknown) {
    const artifact = makeArtifact();
    mockUseOutlookArtifact.mockReturnValue(artifact);
    mockUseOutlookMailItem.mockReturnValue({
      mailItem,
      itemIdentity: "item-a",
    });
    mockUseChatContext.mockReturnValue({
      messages: {
        [artifact.messageId]: { id: artifact.messageId, role: "assistant" },
      },
      messageOrder: [artifact.messageId],
    });
    server.decisions = {};
  }

  it("offers Reply / Reply All in read mode", () => {
    primeMailItem({ isComposeMode: false });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reply All" }),
    ).toBeInTheDocument();
  });

  it("withholds the reply buttons when the provider reports compose mode", () => {
    primeMailItem({ isComposeMode: true });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reply All" })).toBeNull();
  });

  it("withholds the reply buttons when the provider reports no open item", () => {
    primeMailItem(null);
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
  });

  it("never offers an appointment action as a reply button (kind filter)", () => {
    // An appointment-only facet (outlook_schedule) stamps allowedClientActions
    // = ["outlook.create_appointment"]; the email renderer must not turn that
    // into a button whose click would open a REPLY form with the prose body.
    prime({
      artifact: makeArtifact({
        allowedClientActions: ["outlook.create_appointment"],
        proposedClientAction: "outlook.create_appointment",
      }),
      currentItemIdentity: "item-a",
    });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    // Only the Copy fallback remains.
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  });
});

describe("OutlookEratoEmailRenderer — copy", () => {
  it("delegates an HTML draft to the shared clipboard helper", async () => {
    prime({
      artifact: makeArtifact({ bodyFormat: "html" }),
      currentItemIdentity: null,
    });
    render(<OutlookEratoEmailRenderer content="<p>Hi</p>" isHtml={true} />);

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    expect(mockCopyEmailToClipboard).toHaveBeenCalledWith("<p>Hi</p>", true);
    expect(
      await screen.findByRole("button", { name: "Copied!" }),
    ).toBeInTheDocument();
  });

  it("passes isHtml=false for plain drafts", () => {
    prime({ artifact: makeArtifact(), currentItemIdentity: null });
    render(<OutlookEratoEmailRenderer content="Draft body" isHtml={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    expect(mockCopyEmailToClipboard).toHaveBeenCalledWith("Draft body", false);
  });
});

describe("OutlookEratoEmailRenderer — selection rewrite target", () => {
  const ORIGINAL = "Thanks for the quick reply.";

  function primeCompose(options: {
    rewriteTarget?: TestArtifact["rewriteTarget"];
    draftTarget?: TestArtifact["draftTarget"];
    liveSelection: {
      data: string;
      sourceProperty: "body" | "subject";
      hasBodyCursor?: boolean;
    };
    subject?: string;
    bodyText?: string;
    isFreshCompletion?: boolean;
  }) {
    prime({
      artifact: makeArtifact({
        facetId: options.draftTarget
          ? "outlook_review_draft"
          : "outlook_rewrite_selection",
        allowedClientActions: [],
        rewriteTarget: options.rewriteTarget,
        draftTarget: options.draftTarget,
        ...(options.isFreshCompletion
          ? { isFreshCompletion: true, itemIdentity: "draft-a" }
          : {}),
      }),
      currentItemIdentity: "draft-a",
    });
    mockUseOutlookMailItem.mockReturnValue({
      mailItem: { isComposeMode: true },
      itemIdentity: "draft-a",
    });
    mockComposeSelection.mockReturnValue({
      hasBodyCursor: undefined,
      ...options.liveSelection,
    });

    const mailbox = installMockMailbox();
    const setSelectedDataAsync = vi.fn((_data, _options, callback) =>
      callback(createMockAsyncResult(undefined)),
    );
    const subjectSetAsync = vi.fn((_subject, callback) =>
      callback(createMockAsyncResult(undefined)),
    );
    const setAsync = vi.fn((_data, _options, callback) =>
      callback(createMockAsyncResult(undefined)),
    );
    const item = createMockMessageCompose({
      getSelectedDataAsync: vi.fn((_type, callback) =>
        callback(createMockAsyncResult(options.liveSelection)),
      ),
      subject: {
        getAsync: vi.fn((callback) =>
          callback(
            createMockAsyncResult(options.subject ?? "Re: Budget draft v2"),
          ),
        ),
        setAsync: subjectSetAsync,
      },
      body: {
        getAsync: vi.fn((_type, callback) =>
          callback(
            createMockAsyncResult(
              options.bodyText ??
                options.draftTarget?.bodyText ??
                "Original draft",
            ),
          ),
        ),
        getTypeAsync: vi.fn((callback) =>
          callback(createMockAsyncResult(Office.CoercionType.Text)),
        ),
        setSelectedDataAsync,
        setAsync,
        prependAsync: vi.fn(),
      },
    });
    mailbox.item = item;
    const identity = getOrMintItemIdentity(
      item,
      UNSAVED_COMPOSE_IDENTITY_PREFIX,
    );
    mockUseOutlookMailItem.mockReturnValue({
      mailItem: { isComposeMode: true },
      itemIdentity: identity,
    });
    if (options.isFreshCompletion)
      mockUseOutlookArtifact().itemIdentity = identity;
    return {
      setSelectedDataAsync,
      subjectSetAsync,
      setAsync,
      mailbox,
      item,
      identity,
    };
  }

  afterEach(() => {
    uninstallMockMailbox();
    mockComposeSelection.mockReturnValue({ data: "", sourceProperty: "body" });
  });

  it("does not replace a selection that differs from the rewritten passage", () => {
    const { setSelectedDataAsync } = primeCompose({
      rewriteTarget: { selectedText: ORIGINAL, sourceProperty: "body" },
      liveSelection: { data: "Best regards, Dana", sourceProperty: "body" },
    });
    render(<OutlookEratoEmailRenderer content="Rewritten" isHtml={false} />);

    const replace = screen.getByRole("button", { name: "Replace Selection" });
    expect(replace).toBeDisabled();
    fireEvent.click(replace);

    expect(setSelectedDataAsync).not.toHaveBeenCalled();
    expect(
      screen.getByText(/The selection changed after your request/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeEnabled();
  });

  it.each([false, true])(
    "makes full replacement primary; a detected cursor (%s) adds Insert",
    async (hasBodyCursor) => {
      const { setAsync, setSelectedDataAsync } = primeCompose({
        draftTarget: { bodyText: "Original draft" },
        isFreshCompletion: true,
        liveSelection: { data: "", sourceProperty: "body", hasBodyCursor },
      });
      render(
        <OutlookEratoEmailRenderer
          content={"<!-- erato:replace-draft -->\n<p>Updated draft</p>"}
          isHtml
        />,
      );
      const replace = screen.getByRole("button", { name: "Replace draft" });
      expect(replace).toHaveAttribute("variant", "primary");
      expect(!!screen.queryByRole("button", { name: "Insert at Cursor" })).toBe(
        hasBodyCursor,
      );
      fireEvent.click(replace);
      await screen.findByRole("button", { name: "Done!" });
      expect(setAsync).toHaveBeenCalledWith(
        "Updated draft",
        { coercionType: Office.CoercionType.Text },
        expect.any(Function),
      );
      expect(setSelectedDataAsync).not.toHaveBeenCalled();
    },
  );

  it("can insert a complete draft without overwriting the original", async () => {
    const { setAsync, setSelectedDataAsync } = primeCompose({
      draftTarget: { bodyText: "Original draft" },
      isFreshCompletion: true,
      liveSelection: { data: "", sourceProperty: "body", hasBodyCursor: true },
    });
    render(
      <OutlookEratoEmailRenderer
        content={"<!-- erato:replace-draft -->\n<p>Updated draft</p>"}
        isHtml
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Insert at Cursor" }));
    await screen.findByRole("button", { name: "Done!" });
    expect(setAsync).not.toHaveBeenCalled();
    expect(setSelectedDataAsync).toHaveBeenCalledWith(
      "Updated draft",
      { coercionType: Office.CoercionType.Text },
      expect.any(Function),
    );
    expect(screen.getByRole("button", { name: "Replace draft" })).toBeEnabled();
  });

  it.each([
    { data: "", sourceProperty: "body" as const },
    { data: "", sourceProperty: "subject" as const },
    { data: "Highlighted", sourceProperty: "body" as const },
  ])(
    "does not offer insertion without a detected collapsed body cursor: %j",
    (liveSelection) => {
      primeCompose({
        draftTarget: { bodyText: "Original draft" },
        liveSelection,
      });
      render(
        <OutlookEratoEmailRenderer
          content={"<!-- erato:replace-draft -->\n<p>Updated</p>"}
          isHtml
        />,
      );
      expect(
        screen.queryByRole("button", { name: "Insert at Cursor" }),
      ).toBeNull();
      expect(
        screen.getByRole("button", { name: "Replace draft" }),
      ).toBeInTheDocument();
    },
  );

  it("never offers whole replacement for an unmarked paragraph suggestion", () => {
    primeCompose({
      draftTarget: { bodyText: "Original draft" },
      liveSelection: { data: "", sourceProperty: "body", hasBodyCursor: true },
    });
    render(
      <OutlookEratoEmailRenderer content="<p>Suggested paragraph</p>" isHtml />,
    );
    expect(screen.queryByRole("button", { name: "Replace draft" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Insert at Cursor" }),
    ).toBeInTheDocument();
  });

  it("blocks whole replacement after switching drafts", async () => {
    const { setAsync } = primeCompose({
      draftTarget: { bodyText: "Original draft" },
      isFreshCompletion: true,
      liveSelection: { data: "", sourceProperty: "body" },
    });
    mockUseOutlookMailItem.mockReturnValue({
      mailItem: { isComposeMode: true },
      itemIdentity: "draft-b",
    });
    render(
      <OutlookEratoEmailRenderer
        content={"<!-- erato:replace-draft -->\n<p>Updated</p>"}
        isHtml
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Replace draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "different email",
    );
    expect(setAsync).not.toHaveBeenCalled();
  });

  it("does not apply an unfinished streamed draft", () => {
    primeCompose({
      draftTarget: { bodyText: "Original draft" },
      isFreshCompletion: true,
      liveSelection: { data: "", sourceProperty: "body", hasBodyCursor: true },
    });
    render(
      <OutlookEratoEmailRenderer
        content={"<!-- erato:replace-draft -->\n<p>Part"}
        isHtml
        isStreaming
      />,
    );
    expect(
      screen.getByRole("button", { name: "Replace draft" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Insert at Cursor" }),
    ).toBeDisabled();
  });

  const latestChoice = () =>
    mockToast.mock.lastCall![0] as EratoLibrary.ToastInput;
  const choiceAction = (choice: EratoLibrary.ToastInput, id: string) =>
    choice.actions!.find((action) => action.id === id)!.onClick!;
  function renderConflict() {
    const setup = primeCompose({
      draftTarget: { bodyText: "Original draft" },
      bodyText: "User edits",
      isFreshCompletion: true,
      liveSelection: { data: "", sourceProperty: "body" },
    });
    const view = render(
      <OutlookEratoEmailRenderer
        content={"<!-- erato:replace-draft -->\n<p>Suggested</p>"}
        isHtml
      />,
    );
    return { ...setup, ...view };
  }

  it("offers Update draft and Replace anyway after a text change without writing", async () => {
    const { setAsync } = renderConflict();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Replace draft" })),
    );
    const choice = latestChoice();
    expect(choice.title).toBe("Your draft has changed");
    expect(
      choice.actions?.map((action) => [action.label, action.variant]),
    ).toEqual([
      ["Update draft", "primary"],
      ["Replace anyway", "secondary"],
    ]);
    expect(setAsync).not.toHaveBeenCalled();
    await act(async () => choice.onDismiss?.());
    await act(async () => choiceAction(choice, "replace")());
    expect(setAsync).not.toHaveBeenCalled();
  });

  it("replaces only the confirmed text snapshot and claims the choice once", async () => {
    const { setAsync } = renderConflict();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Replace draft" })),
    );
    const choice = latestChoice();
    await act(async () => {
      choiceAction(choice, "replace")();
      choiceAction(choice, "replace")();
      choiceAction(choice, "update")();
    });
    expect(setAsync).toHaveBeenCalledTimes(1);
    expect(draftUpdate.updateDraft).not.toHaveBeenCalled();
  });

  it("asks again for further typing and gives the new toast a distinct dismissal id", async () => {
    const { item, setAsync } = renderConflict();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Replace draft" })),
    );
    const first = latestChoice();
    item.body.getAsync.mockImplementation((_type, callback) =>
      callback(createMockAsyncResult("Even newer edits")),
    );
    await act(async () => choiceAction(first, "replace")());
    const second = latestChoice();
    expect(second.id).not.toBe(first.id);
    expect(second.dedupeKey).toBe(first.dedupeKey);
    expect(setAsync).not.toHaveBeenCalled();
    first.onDismiss?.();
    await act(async () => choiceAction(second, "replace")());
    expect(setAsync).toHaveBeenCalledTimes(1);
  });

  it("updates through the host callback without replacing Outlook text", async () => {
    const { identity, setAsync } = renderConflict();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Replace draft" })),
    );
    await act(async () => choiceAction(latestChoice(), "update")());
    expect(draftUpdate.updateDraft).toHaveBeenCalledWith(
      expect.any(String),
      identity,
    );
    expect(setAsync).not.toHaveBeenCalled();
  });

  it("a stale provider cannot authorize replacement of another draft with identical text", async () => {
    const { mailbox, item } = primeCompose({
      draftTarget: { bodyText: "Original draft" },
      isFreshCompletion: true,
      liveSelection: { data: "", sourceProperty: "body" },
    });
    const otherWrite = vi.fn();
    mailbox.item = createMockMessageCompose({
      body: { ...item.body, setAsync: otherWrite },
    });
    render(
      <OutlookEratoEmailRenderer
        content={"<!-- erato:replace-draft -->\n<p>Suggested</p>"}
        isHtml
      />,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Replace draft" })),
    );
    expect(otherWrite).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("different email");
  });

  it.each(["switch", "unmount"])(
    "invalidates an open choice on %s",
    async (kind) => {
      const { mailbox, setAsync, rerender, unmount } = renderConflict();
      await act(async () =>
        fireEvent.click(screen.getByRole("button", { name: "Replace draft" })),
      );
      const choice = latestChoice();
      if (kind === "unmount") unmount();
      else {
        mailbox.item = createMockMessageCompose();
        mockUseOutlookMailItem.mockReturnValue({
          mailItem: { isComposeMode: true },
          itemIdentity: "another-draft",
        });
        rerender(
          <OutlookEratoEmailRenderer
            content={"<!-- erato:replace-draft -->\n<p>Suggested</p>"}
            isHtml
          />,
        );
      }
      await act(async () => choiceAction(choice, "replace")());
      expect(setAsync).not.toHaveBeenCalled();
      expect(mockDismissToast).toHaveBeenCalledWith(choice.id);
    },
  );

  it("guards a fresh completion the same way as a card from history", async () => {
    const { setSelectedDataAsync } = primeCompose({
      rewriteTarget: { selectedText: ORIGINAL, sourceProperty: "body" },
      liveSelection: { data: "Best regards, Dana", sourceProperty: "body" },
      isFreshCompletion: true,
    });
    render(<OutlookEratoEmailRenderer content="Rewritten" isHtml={false} />);

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Replace Selection" }),
      );
    });

    expect(setSelectedDataAsync).not.toHaveBeenCalled();
  });

  it("replaces when the original passage is selected, ignoring whitespace differences", async () => {
    const { setSelectedDataAsync } = primeCompose({
      rewriteTarget: { selectedText: ORIGINAL, sourceProperty: "body" },
      liveSelection: {
        data: "  Thanks for the\n quick reply. ",
        sourceProperty: "body",
      },
    });
    render(<OutlookEratoEmailRenderer content="Rewritten" isHtml={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Replace Selection" }));

    expect(
      await screen.findByRole("button", { name: "Done!" }),
    ).toBeInTheDocument();
    expect(setSelectedDataAsync).toHaveBeenCalledWith(
      "Rewritten",
      { coercionType: Office.CoercionType.Text },
      expect.any(Function),
    );
    expect(screen.queryByText(/The selection changed/)).toBeNull();
  });

  it("re-enables Replace once the original passage is selected again", () => {
    primeCompose({
      rewriteTarget: { selectedText: ORIGINAL, sourceProperty: "body" },
      liveSelection: { data: "Something else", sourceProperty: "body" },
    });
    const { rerender } = render(
      <OutlookEratoEmailRenderer content="Rewritten" isHtml={false} />,
    );
    expect(
      screen.getByRole("button", { name: "Replace Selection" }),
    ).toBeDisabled();

    mockComposeSelection.mockReturnValue({
      data: ORIGINAL,
      sourceProperty: "body",
    });
    rerender(<OutlookEratoEmailRenderer content="Rewritten" isHtml={false} />);

    expect(
      screen.getByRole("button", { name: "Replace Selection" }),
    ).toBeEnabled();
    expect(screen.queryByText(/The selection changed/)).toBeNull();
  });

  it("keeps Insert at Cursor for a body rewrite when nothing is selected", async () => {
    const { setSelectedDataAsync } = primeCompose({
      rewriteTarget: { selectedText: ORIGINAL, sourceProperty: "body" },
      liveSelection: { data: "", sourceProperty: "body", hasBodyCursor: true },
    });
    render(<OutlookEratoEmailRenderer content="Rewritten" isHtml={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Insert at Cursor" }));

    expect(
      await screen.findByRole("button", { name: "Done!" }),
    ).toBeInTheDocument();
    expect(setSelectedDataAsync).toHaveBeenCalledTimes(1);
  });

  it("shows an HTML draft formatted and inserts it as clean text into a plain-text body", async () => {
    const { setSelectedDataAsync } = primeCompose({
      liveSelection: { data: "", sourceProperty: "body", hasBodyCursor: true },
    });
    const { container } = render(
      <OutlookEratoEmailRenderer
        content={
          '<p>Hi <b>Anna</b>,</p><ul><li>one</li></ul><img src="https://x.example/p.gif">'
        }
        isHtml
      />,
    );

    expect(container.querySelector("b")).toHaveTextContent("Anna");
    expect(container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Insert at Cursor" }));

    expect(
      await screen.findByRole("button", { name: "Done!" }),
    ).toBeInTheDocument();
    expect(setSelectedDataAsync).toHaveBeenCalledWith(
      "Hi Anna,\n\n- one",
      { coercionType: Office.CoercionType.Text },
      expect.any(Function),
    );
  });

  it("keeps Replace Selection for results that carry no rewrite target", async () => {
    const { setSelectedDataAsync } = primeCompose({
      liveSelection: { data: "Any passage", sourceProperty: "body" },
    });
    render(<OutlookEratoEmailRenderer content="Draft" isHtml={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Replace Selection" }));

    expect(
      await screen.findByRole("button", { name: "Done!" }),
    ).toBeInTheDocument();
    expect(setSelectedDataAsync).toHaveBeenCalledTimes(1);
  });

  it("writes a subject rewrite into the subject, never the body", async () => {
    const { setSelectedDataAsync, subjectSetAsync } = primeCompose({
      rewriteTarget: {
        selectedText: "Budget draft",
        sourceProperty: "subject",
      },
      liveSelection: { data: "Budget draft", sourceProperty: "subject" },
    });
    render(
      <OutlookEratoEmailRenderer content="Final budget plan" isHtml={false} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Replace Selection" }));

    expect(
      await screen.findByRole("button", { name: "Done!" }),
    ).toBeInTheDocument();
    expect(setSelectedDataAsync).not.toHaveBeenCalled();
    expect(subjectSetAsync).toHaveBeenCalledWith(
      "Re: Final budget plan v2",
      expect.any(Function),
    );
  });

  it("offers no write for a subject rewrite once the subject passage is no longer selected", () => {
    const { setSelectedDataAsync, subjectSetAsync } = primeCompose({
      rewriteTarget: {
        selectedText: "Budget draft",
        sourceProperty: "subject",
      },
      liveSelection: { data: "", sourceProperty: "body" },
    });
    render(
      <OutlookEratoEmailRenderer content="Final budget plan" isHtml={false} />,
    );

    const replace = screen.getByRole("button", { name: "Replace Selection" });
    expect(replace).toBeDisabled();
    fireEvent.click(replace);

    expect(setSelectedDataAsync).not.toHaveBeenCalled();
    expect(subjectSetAsync).not.toHaveBeenCalled();
    expect(
      screen.getByText(/The selection changed after your request/),
    ).toBeInTheDocument();
  });

  it("shows an error and writes nothing when the subject holds the passage more than once", async () => {
    const { setSelectedDataAsync, subjectSetAsync } = primeCompose({
      rewriteTarget: {
        selectedText: "Budget draft",
        sourceProperty: "subject",
      },
      liveSelection: { data: "Budget draft", sourceProperty: "subject" },
      subject: "Budget draft vs. Budget draft",
    });
    render(
      <OutlookEratoEmailRenderer content="Final budget plan" isHtml={false} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Replace Selection" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't replace the selected text in the subject",
    );
    expect(subjectSetAsync).not.toHaveBeenCalled();
    expect(setSelectedDataAsync).not.toHaveBeenCalled();
  });
});
