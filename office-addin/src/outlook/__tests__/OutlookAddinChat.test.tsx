import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMockMessageCompose } from "../../test/mocks/outlook/composeMail";
import {
  installMockMailbox,
  uninstallMockMailbox,
} from "../../test/mocks/outlook/mailbox";
import { OutlookAddinChat as AddinChat } from "../OutlookAddinChat";
import {
  OutlookDraftUpdateProvider,
  useOutlookDraftUpdate,
} from "../providers/OutlookDraftUpdateProvider";
import { OutlookEmailSourceProvider } from "../providers/OutlookEmailSourceProvider";

import type { AddinChatController } from "../../core/AddinChatCore";
import type * as OfficeDragAndDropModule from "../../hooks/useOfficeDragAndDrop";
import type * as OutlookMailListDragModule from "../hooks/useOutlookMailListDrag";
import type { OutlookDraftUpdate } from "../providers/OutlookDraftUpdateProvider";
import type * as OutlookMailItemModule from "../providers/OutlookMailItemProvider";
import type * as OutlookRecipientsModule from "../utils/outlookComposeRecipients";
import type * as OutlookDraftReplacementModule from "../utils/outlookDraftReplacement";
import type { MutableRefObject, ReactNode } from "react";

// The SE crash regression test for ERMAIN-353: AddinChat used to call the
// THROWING useGraphToken() at render time, while EntraGraphTokenProvider only
// mounts in entra-msal mode — so the moment a non-Graph session (Exchange SE)
// authenticated, the whole tree threw "Graph auth is not available on this
// host". This file renders AddinChat (and the real OutlookEmailSourceProvider
// around it) with NO Graph provider and NO session provider mounted at all —
// auth contexts sit at their defaults (mode "unsupported", no Graph token) —
// and asserts the tree still renders.
//
// The shared library is stubbed to its render-relevant surface; everything
// the regression exercises (the fetcher hook, both providers' wiring, the
// drop plumbing) runs for real.

// Hoisted so the dropzone stub can record the options AddinChat passes —
// the `.msg` advertising test below asserts on `extraAcceptMimeTypes`.
const {
  useConversationDropzoneMock,
  dismissSessionToastsMock,
  fileUploadState,
  chatHeaderState,
  dragOptions,
  chatState,
  inputProps,
  editState,
  editMessageMock,
  draftSnapshotMock,
  liveItemIdentityMock,
  recipientsMock,
  updateApi,
} = vi.hoisted(() => {
  function recordedProps(): { current: Record<string, unknown> } {
    return { current: {} };
  }
  return {
    editMessageMock: vi.fn(async () => {}),
    draftSnapshotMock: vi.fn(),
    liveItemIdentityMock: vi.fn(),
    recipientsMock: vi.fn(),
    updateApi: { current: null as OutlookDraftUpdate | null },
    chatState: {
      currentChatId: null as string | null,
      messageOrder: [] as string[],
    },
    inputProps: recordedProps(),
    editState: {
      facets: [] as { id: string; allowed_args?: string[] }[],
      value: null as null | {
        isActionFacetAvailable?: (facetId: string) => boolean;
      },
    },
    fileUploadState: { error: null, setError: vi.fn() },
    chatHeaderState: { composerLocked: false },
    dragOptions: {
      mailList: [] as { disabled?: boolean }[],
      office: [] as { disabled?: boolean }[],
    },
    useConversationDropzoneMock: vi.fn(
      (_options: {
        extraAcceptMimeTypes?: Record<string, string[]>;
        onReceive?: (count: number) => unknown;
        disabled?: boolean;
        uploadFiles?: (files: File[]) => Promise<unknown>;
      }) => ({
        getRootProps: () => ({}),
        getInputProps: () => ({}),
        isDragActive: false,
        isDragAccept: false,
      }),
    ),
    dismissSessionToastsMock: vi.fn(),
  };
});

vi.mock("../providers/OutlookMailItemProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof OutlookMailItemModule>()),
  getLiveOutlookItemIdentity: liveItemIdentityMock,
}));
vi.mock("../utils/outlookDraftReplacement", async (importOriginal) => ({
  ...(await importOriginal<typeof OutlookDraftReplacementModule>()),
  readComposeDraftSnapshot: draftSnapshotMock,
}));
vi.mock("../utils/outlookComposeRecipients", async (importOriginal) => ({
  ...(await importOriginal<typeof OutlookRecipientsModule>()),
  readComposeRecipients: recipientsMock,
}));

vi.mock("../components/sessionAskToast", () => ({
  dismissSessionToasts: dismissSessionToastsMock,
  showSessionAskToast: vi.fn(),
}));

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../test/helpers/eratoLibraryMock");

  return mock.createEratoLibraryMock({
    useChatContext: () => ({
      messages: {},
      messageOrder: chatState.messageOrder,
      sendMessage: vi.fn(async () => {}),
      editMessage: editMessageMock,
      regenerateMessage: vi.fn(async () => {}),
      isMessagingLoading: false,
      isPendingResponse: false,
      chats: [],
      currentChatId: chatState.currentChatId,
      createNewChat: vi.fn(async () => {}),
      refetchHistory: vi.fn(async () => {}),
      currentChatLastModel: undefined,
    }),
    // Records the options AddinChat passes; the `.msg` advertising test reads
    // them back.
    useChatHeader: () => ({
      header: null,
      composerLocked: chatHeaderState.composerLocked,
    }),
    extractTextFromContent: (
      content: { content_type: string; text?: string }[],
    ) =>
      content
        .filter((part) => part.content_type === "text")
        .map((part) => part.text)
        .join("\n\n"),
    useConversationDropzone: useConversationDropzoneMock,
    useFacets: () => ({ data: { action_facets: editState.facets } }),
    MessageEditProvider: ({
      value,
      children,
    }: {
      value: typeof editState.value;
      children?: ReactNode;
    }) => {
      editState.value = value;
      return children;
    },
    useFileUploadStore: Object.assign(
      (selector?: (state: typeof fileUploadState) => unknown) =>
        selector ? selector(fileUploadState) : fileUploadState,
      { getState: () => fileUploadState },
    ),
  });
});

// Both chat-input children pull large library surfaces of their own; the
// composer double records what the host hands it and counts the drops staged.
vi.mock("../components/AddinChatInput", async () => {
  const { useOutlookEmailSource } = await import(
    "../providers/OutlookEmailSourceProvider"
  );
  return {
    AddinChatInput: (props: Record<string, unknown>) => {
      inputProps.current = props;
      updateApi.current = useOutlookDraftUpdate();
      const { stagedEmails } = useOutlookEmailSource();
      return (
        <div
          data-testid="addin-chat-input"
          data-drops={
            stagedEmails.filter((staged) => staged.source === "drop").length
          }
        />
      );
    },
  };
});
vi.mock("../components/AddinSettingsDialog", () => ({
  AddinSettingsDialog: () => null,
}));

function renderWithoutGraphProvider(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  );
}

vi.mock("../../core/AddinHistoryDrawerCore", () => ({
  AddinHistoryDrawerCore: () => null,
}));

// Recorded, not replaced: these two drop paths never reach the shared dropzone.
vi.mock("../hooks/useOutlookMailListDrag", async (importOriginal) => {
  const actual = await importOriginal<typeof OutlookMailListDragModule>();
  return {
    ...actual,
    useOutlookMailListDrag: (options: { disabled?: boolean }) => {
      dragOptions.mailList.push(options);
      return actual.useOutlookMailListDrag(options as never);
    },
  };
});
vi.mock("../../hooks/useOfficeDragAndDrop", async (importOriginal) => {
  const actual = await importOriginal<typeof OfficeDragAndDropModule>();
  return {
    ...actual,
    useOfficeDragAndDrop: (options: { disabled?: boolean }) => {
      dragOptions.office.push(options);
      return actual.useOfficeDragAndDrop(options as never);
    },
  };
});

describe("AddinChat without any Graph provider mounted (Exchange SE / unsupported hosts)", () => {
  beforeEach(() => {
    i18n.activate("en");
    chatHeaderState.composerLocked = false;
    chatState.currentChatId = null;
    chatState.messageOrder = [];
    dragOptions.mailList.length = 0;
    dragOptions.office.length = 0;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders instead of throwing 'Graph auth is not available on this host'", () => {
    expect(() => renderWithoutGraphProvider(<AddinChat />)).not.toThrow();

    expect(
      screen.getByTestId("addin-history-drawer-trigger"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("addin-chat-input")).toBeInTheDocument();
    expect(updateApi.current).not.toBeNull();
  });

  it("renders inside the real OutlookEmailSourceProvider without throwing either", () => {
    expect(() =>
      renderWithoutGraphProvider(
        <OutlookEmailSourceProvider>
          <AddinChat />
        </OutlookEmailSourceProvider>,
      ),
    ).not.toThrow();

    expect(
      screen.getByTestId("addin-history-drawer-trigger"),
    ).toBeInTheDocument();
  });

  // With no backend a dropped `.msg` could never be resolved (parseMsgFile
  // only extracts the Message-ID and needs a fetcher for the lookup), so the
  // dropzone must not advertise it — the drop then gets the regular
  // unsupported-file feedback instead of being accepted and silently dropped.
  it("does not advertise .msg drops when no message fetcher is available", () => {
    renderWithoutGraphProvider(<AddinChat />);

    expect(useConversationDropzoneMock).toHaveBeenCalled();
    const dropzoneOptions = useConversationDropzoneMock.mock.calls.at(-1)?.[0];
    expect(dropzoneOptions?.extraAcceptMimeTypes).toEqual({
      "message/rfc822": [".eml"],
    });
  });

  it("asks the dropzone to announce a drop before the files are read", () => {
    renderWithoutGraphProvider(<AddinChat />);

    const dropzoneOptions = useConversationDropzoneMock.mock.calls.at(-1)?.[0];
    expect(dropzoneOptions?.onReceive).toBeTypeOf("function");
  });

  it("closes every drop path once the chat refuses messages", () => {
    renderWithoutGraphProvider(<AddinChat />);
    expect(useConversationDropzoneMock.mock.calls.at(-1)?.[0]?.disabled).toBe(
      false,
    );
    expect(dragOptions.office.at(-1)?.disabled).toBe(false);

    chatHeaderState.composerLocked = true;
    cleanup();
    renderWithoutGraphProvider(<AddinChat />);

    expect(useConversationDropzoneMock.mock.calls.at(-1)?.[0]?.disabled).toBe(
      true,
    );
    expect(dragOptions.mailList.at(-1)?.disabled).toBe(true);
    expect(dragOptions.office.at(-1)?.disabled).toBe(true);
  });

  // A pending ask toast floats interactive above the aria-modal drawer but
  // outside its focus trap, and the drawer subsumes the toast's choices.
  // Closing without picking releases the policy gate, whose re-evaluation
  // re-shows a still-unanswered ask (covered in the session-controller
  // tests), so dismissing here loses nothing.
  it("dismisses pending session toasts when the history drawer opens", () => {
    renderWithoutGraphProvider(<AddinChat />);
    expect(dismissSessionToastsMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("addin-history-drawer-trigger"));

    expect(dismissSessionToastsMock).toHaveBeenCalled();
  });

  it("lets the edit composer show a stored facet only while the server offers it", () => {
    editState.facets = [{ id: "outlook_review_draft" }];
    renderWithoutGraphProvider(<AddinChat />);
    const isAvailable = editState.value?.isActionFacetAvailable;
    expect(isAvailable?.("outlook_review_draft")).toBe(true);
    expect(isAvailable?.("outlook_rewrite_selection")).toBe(false);
    editState.facets = [];
  });

  it("tells the composer whether the chat is fresh, and hands it no virtual files", () => {
    renderWithoutGraphProvider(<AddinChat />);
    expect(inputProps.current.freshChat).toBe(true);
    expect(inputProps.current.openEmailStagedAsDrop).toBe(false);
    expect(inputProps.current).not.toHaveProperty("virtualFiles");
    expect(inputProps.current).not.toHaveProperty("showSuggestedEmailSource");
    cleanup();

    chatState.currentChatId = "chat-1";
    chatState.messageOrder = ["m1"];
    renderWithoutGraphProvider(<AddinChat />);
    expect(inputProps.current.freshChat).toBe(false);
  });

  it("refuses a drop of the email the next send already carries", async () => {
    const eml = new File(
      [
        "Message-ID: <open@x>\r\nSubject: Open email\r\nContent-Type: text/plain\r\n\r\nhi\r\n",
      ],
      "open.eml",
      { type: "message/rfc822" },
    );
    const drop = async () => {
      const { uploadFiles } =
        useConversationDropzoneMock.mock.calls.at(-1)?.[0] ?? {};
      await act(async () => {
        await uploadFiles?.([eml]);
      });
    };
    renderWithoutGraphProvider(
      <OutlookEmailSourceProvider>
        <AddinChat />
      </OutlookEmailSourceProvider>,
    );
    const ref = inputProps.current.includedEmailMessageIdRef as
      | MutableRefObject<string | null>
      | undefined;
    expect(ref).toBeDefined();

    ref!.current = "<open@x>";
    await drop();
    expect(screen.getByTestId("addin-chat-input")).toHaveAttribute(
      "data-drops",
      "0",
    );

    ref!.current = null;
    await drop();
    expect(screen.getByTestId("addin-chat-input")).toHaveAttribute(
      "data-drops",
      "1",
    );
  });
});

describe("Update using the current Outlook draft", () => {
  let mailbox: ReturnType<typeof installMockMailbox>;
  const requestText = "  Make this warmer.\nKeep the exact dates.  ";
  const beforeSend = vi.fn();
  let controller: AddinChatController;
  let messages: AddinChatController["messages"];

  function Probe() {
    updateApi.current = useOutlookDraftUpdate();
    return null;
  }

  function tree() {
    return (
      <OutlookDraftUpdateProvider controller={controller} messages={messages}>
        <Probe />
      </OutlookDraftUpdateProvider>
    );
  }

  beforeEach(() => {
    i18n.activate("en");
    mailbox = installMockMailbox();
    mailbox.item = createMockMessageCompose();
    chatState.currentChatId = "chat-update";
    editState.facets = [
      {
        id: "outlook_review_draft",
        allowed_args: [
          "full_body",
          "body_format",
          "recipients",
          "item_identity",
        ],
      },
    ];
    liveItemIdentityMock.mockReturnValue("compose-update");
    draftSnapshotMock.mockResolvedValue({
      bodyText: "Current Outlook text",
      bodyFormat: Office.CoercionType.Html,
    });
    recipientsMock.mockResolvedValue({
      to: [{ displayName: "Alex", emailAddress: "alex@example.com" }],
    });
    messages = {
      user: {
        id: "user",
        role: "user",
        createdAt: "2026-01-01",
        content: [{ content_type: "text", text: requestText }],
        input_files_ids: ["original-file"],
        action_facet_id: "outlook_review_draft",
        action_facet_args: { full_body: "Old draft", body_format: "text" },
      },
      answer: {
        id: "answer",
        role: "assistant",
        createdAt: "2026-01-01",
        previous_message_id: "user",
        content: [],
        hostArtifact: {
          facetId: "outlook_review_draft",
          itemIdentity: "compose-update",
          draftTarget: { bodyText: "Old draft" },
        },
      },
    } as unknown as AddinChatController["messages"];
    controller = {
      currentChatId: "chat-update",
      activeSelectedFacetIds: ["tone-setting"],
      messages,
      messageOrder: ["user", "answer"],
      controlsContext: { canEdit: true },
      composerLocked: false,
      isPendingResponse: false,
      isMessagingLoading: false,
      editingMessageId: null,
      hostCallbacksRef: { current: { beforeSend } },
      chatInputControls: {
        setDraftMessage: vi.fn(),
        clearQueuedMessage: vi.fn(),
        addUploadedFiles: vi.fn(),
      },
    } as unknown as AddinChatController;
  });

  afterEach(() => {
    cleanup();
    uninstallMockMailbox();
    vi.clearAllMocks();
    editState.facets = [];
    chatState.currentChatId = null;
  });

  it("updates the original request with a fresh persisted facet and leaves the composer alone", async () => {
    render(tree());
    expect(updateApi.current?.canUpdateDraft("answer")).toBe(true);
    await act(() => updateApi.current!.updateDraft("answer", "compose-update"));
    expect(draftSnapshotMock).toHaveBeenCalledWith("compose-update");
    expect(editMessageMock).toHaveBeenCalledWith(
      "user",
      requestText,
      ["original-file"],
      ["tone-setting"],
      {
        id: "outlook_review_draft",
        args: {
          full_body: "Current Outlook text",
          body_format: "text",
          item_identity: "compose-update",
          recipients: JSON.stringify({
            to: [{ displayName: "Alex", emailAddress: "alex@example.com" }],
          }),
        },
      },
    );
    expect(beforeSend).toHaveBeenCalledWith("compose-update");
    expect(controller.chatInputControls.setDraftMessage).not.toHaveBeenCalled();
    expect(
      controller.chatInputControls.clearQueuedMessage,
    ).not.toHaveBeenCalled();
    expect(
      controller.chatInputControls.addUploadedFiles,
    ).not.toHaveBeenCalled();
  });

  it.each(["item", "chat", "branch", "locked", "pending", "permission"])(
    "refuses a stale or unavailable %s before reading",
    async (change) => {
      if (change === "item")
        liveItemIdentityMock.mockReturnValue("different-draft");
      if (change === "chat") chatState.currentChatId = "other-chat";
      if (change === "branch")
        controller.messageOrder = ["user", "answer", "later-user"];
      if (change === "locked") controller.composerLocked = true;
      if (change === "pending") controller.isPendingResponse = true;
      if (change === "permission") controller.controlsContext.canEdit = false;
      render(tree());
      expect(updateApi.current?.canUpdateDraft("answer")).toBe(false);
      await expect(
        updateApi.current!.updateDraft("answer", "compose-update"),
      ).rejects.toThrow();
      expect(draftSnapshotMock).not.toHaveBeenCalled();
      expect(editMessageMock).not.toHaveBeenCalled();
    },
  );

  it.each(["item", "chat", "unmount"])(
    "refuses a %s change while reading",
    async (change) => {
      let finish!: (value: {
        bodyText: string;
        bodyFormat: Office.CoercionType;
      }) => void;
      draftSnapshotMock.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const view = render(tree());
      let result!: Promise<void>;
      act(() => {
        result = updateApi.current!.updateDraft("answer", "compose-update");
      });
      const failed = expect(result).rejects.toThrow();
      if (change === "item")
        liveItemIdentityMock.mockReturnValue("different-draft");
      if (change === "chat") {
        controller = { ...controller, currentChatId: "different-chat" };
        view.rerender(tree());
      }
      if (change === "unmount") view.unmount();
      await act(async () => {
        finish({
          bodyText: "Current text",
          bodyFormat: Office.CoercionType.Text,
        });
        await failed;
      });
      expect(editMessageMock).not.toHaveBeenCalled();
      expect(beforeSend).not.toHaveBeenCalled();
    },
  );

  it("checks the item again after recipients finish", async () => {
    recipientsMock.mockImplementation(async () => {
      mailbox.item = createMockMessageCompose();
      return {};
    });
    render(tree());
    await act(async () => {
      await expect(
        updateApi.current!.updateDraft("answer", "compose-update"),
      ).rejects.toThrow();
    });
    expect(editMessageMock).not.toHaveBeenCalled();
  });

  it("never substitutes the old draft when the live read fails", async () => {
    draftSnapshotMock.mockRejectedValue(new Error("Read timed out"));
    render(tree());
    await act(async () => {
      await expect(
        updateApi.current!.updateDraft("answer", "compose-update"),
      ).rejects.toThrow("Read timed out");
    });
    expect(editMessageMock).not.toHaveBeenCalled();
    expect(updateApi.current?.canUpdateDraft("answer")).toBe(true);
  });
  it("admits one update while reading and uses the current facet settings", async () => {
    let finish!: (value: {
      bodyText: string;
      bodyFormat: Office.CoercionType;
    }) => void;
    draftSnapshotMock.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = render(tree());
    let result!: Promise<void>;
    act(() => {
      result = updateApi.current!.updateDraft("answer", "compose-update");
    });
    expect(updateApi.current?.canUpdateDraft("answer")).toBe(false);
    await expect(
      updateApi.current!.updateDraft("answer", "compose-update"),
    ).rejects.toThrow();
    controller = { ...controller, activeSelectedFacetIds: ["changed-setting"] };
    view.rerender(tree());
    await act(async () => {
      finish({
        bodyText: "Current text",
        bodyFormat: Office.CoercionType.Text,
      });
      await result;
    });
    expect(draftSnapshotMock).toHaveBeenCalledTimes(1);
    expect(editMessageMock).toHaveBeenCalledTimes(1);
    expect(editMessageMock).toHaveBeenCalledWith(
      "user",
      requestText,
      ["original-file"],
      ["changed-setting"],
      expect.any(Object),
    );
  });
});
