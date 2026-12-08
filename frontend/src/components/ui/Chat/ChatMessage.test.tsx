import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { messages as enMessages } from "@/locales/en/messages.json";
import {
  registerSentWithDescriptors,
  resetSentWithDescriptors,
} from "@/utils/chat/sentWith";

import {
  CHAT_MESSAGE_HOST_COMPONENTS,
  ChatMessage,
  useChatMessageRenderer,
} from "./ChatMessage";
import { McpNotices } from "./McpNotices";
import { AudioTranscriptExcerpt } from "../FileUpload/AudioTranscriptExcerpt";
import { ActionFacetContext } from "../Message/ActionFacetContext";
import { MessageSentWith } from "../Message/MessageSentWith";
import { setWordLiveCards } from "../WordReview/useWordHistoryMessage";

import type { UiChatMessage } from "@/utils/adapters/messageAdapter";
import type { SentWithChip } from "@/utils/chat/sentWith";
import type { Messages } from "@lingui/core";

const messageContentMock = vi.hoisted(() => vi.fn());
const showVerboseAssistantErrorsMock = vi.hoisted(() => vi.fn());
const showCopyErrorReportMock = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/chat/store/messagingStore", () => ({
  useMessagingStore: () => ({
    streaming: {
      content: [],
      isStreaming: false,
      currentMessageId: null,
    },
  }),
}));

vi.mock("@/hooks/ui/useImageLightbox", () => ({
  useImageLightbox: () => ({
    isOpen: false,
    selectedImage: null,
    openLightbox: vi.fn(),
    closeLightbox: vi.fn(),
  }),
}));

vi.mock("@/hooks/ui/useThemedIcon", () => ({
  useThemedIcon: () => "status-error",
}));

vi.mock("@/providers/FeatureConfigProvider", () => ({
  useUserPreferencesFeature: () => ({
    mcpServersTabEnabled: true,
  }),
  useErrorReportFeature: () => ({
    showVerboseAssistantErrors: showVerboseAssistantErrorsMock(),
    showCopyErrorReport: showCopyErrorReportMock(),
  }),
  useMessageFeedbackFeature: () => ({
    enabled: false,
    commentsEnabled: false,
  }),
}));

vi.mock("../Message/MessageContent", () => ({
  MessageContent: (props: unknown) => {
    messageContentMock(props);
    return <div data-testid="message-content-stub" />;
  },
}));

const voiceTraces = vi.hoisted(() => ({ shown: false }));
vi.mock("@/hooks/audio/voiceTraces", () => ({
  useVoiceTracesShown: (needed: boolean) => needed && voiceTraces.shown,
}));

vi.mock("../Message/ImageLightbox", () => ({
  ImageLightbox: () => null,
}));

// Stubbed so placement can be asserted without a query client. `null` is the
// real component's behaviour while the file ids are still resolving.
const attachmentsRenderMock = vi.hoisted(() => vi.fn());
vi.mock("./MessageAttachments", () => ({
  MessageAttachments: (props: unknown) => attachmentsRenderMock(props),
}));

describe("ChatMessage", () => {
  beforeEach(() => {
    messageContentMock.mockClear();
    attachmentsRenderMock.mockClear();
    attachmentsRenderMock.mockReturnValue(
      <div data-testid="attachments-stub" />,
    );
    showVerboseAssistantErrorsMock.mockReturnValue(false);
    showCopyErrorReportMock.mockReturnValue(true);
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  it("exposes stable message hooks for theme.css selectors", async () => {
    const message: UiChatMessage = {
      id: "msg_1",
      content: [{ content_type: "text", text: "Hello from the assistant" }],
      role: "assistant",
      sender: "assistant",
      authorId: "assistant_1",
      createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
      status: "complete",
    };

    const Controls = () => <div data-testid="message-controls-probe" />;

    const { i18n } = await import("@lingui/core");
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");

    render(
      <I18nProvider i18n={i18n}>
        <ChatMessage
          message={message}
          controls={Controls}
          controlsContext={{
            currentUserId: "user_1",
            dialogOwnerId: "user_1",
            isSharedDialog: false,
          }}
          onMessageAction={async () => true}
        />
      </I18nProvider>,
    );

    const messageShell = screen.getByTestId("message-assistant");
    expect(messageShell).toHaveAttribute("data-ui", "chat-message");
    expect(messageShell).toHaveAttribute("data-role", "assistant");
    expect(messageShell).toHaveClass("chat-message-skin");
    expect(messageShell.className).toContain(
      "bg-[var(--theme-message-assistant)]",
    );
    expect(messageShell.className).toContain(
      "hover:bg-[var(--theme-message-hover)]",
    );
    // Located by hook, not by position: a user message carrying files puts the
    // attachments wrapper first, so `firstElementChild` is not the body there.
    expect(messageShell.querySelector('[data-ui="message-body"]')).toHaveStyle({
      gap: "var(--theme-spacing-message-gap)",
    });
    expect(messageContentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        preserveSoftLineBreaks: false,
        previewInlineImages: true,
      }),
    );
    expect(screen.getByTestId("message-controls-probe")).toBeInTheDocument();
  });

  it("preserves soft line breaks for user message rendering", async () => {
    const message: UiChatMessage = {
      id: "msg_user_1",
      content: [{ content_type: "text", text: "First\nSecond" }],
      role: "user",
      sender: "user",
      authorId: "user_1",
      createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
      status: "complete",
    };

    const Controls = () => <div data-testid="message-controls-probe" />;

    const { i18n } = await import("@lingui/core");
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");

    render(
      <I18nProvider i18n={i18n}>
        <ChatMessage
          message={message}
          controls={Controls}
          controlsContext={{
            currentUserId: "user_1",
            dialogOwnerId: "user_1",
            isSharedDialog: false,
          }}
          onMessageAction={async () => true}
        />
      </I18nProvider>,
    );

    expect(messageContentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        preserveSoftLineBreaks: true,
        previewInlineImages: false,
      }),
    );
  });

  it.each([
    ["user", ["message-attachments", "message-body"]],
    ["assistant", ["message-body"]],
  ] as const)(
    "places %s attachments relative to the message body",
    async (role, expectedHooks) => {
      const message: UiChatMessage = {
        id: `msg_files_${role}`,
        content: [{ content_type: "text", text: "See attached" }],
        role,
        sender: role,
        authorId: `${role}_1`,
        createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
        status: "complete",
        input_files_ids: ["file_1"],
      };

      const { i18n } = await import("@lingui/core");
      i18n.load("en", enMessages as unknown as Messages);
      i18n.activate("en");

      render(
        <I18nProvider i18n={i18n}>
          <ChatMessage
            message={message}
            controls={() => null}
            controlsContext={{
              currentUserId: "user_1",
              dialogOwnerId: "user_1",
              isSharedDialog: false,
            }}
            onMessageAction={async () => true}
          />
        </I18nProvider>,
      );

      const messageShell = screen.getByTestId(`message-${role}`);
      expect(
        Array.from(messageShell.children).map((child) =>
          child.getAttribute("data-ui"),
        ),
      ).toEqual(expectedHooks);

      // A user message tints the body alone, so the attachments have to sit
      // outside it; an assistant message keeps them inline.
      const body = messageShell.querySelector('[data-ui="message-body"]');
      expect(body?.contains(screen.getByTestId("attachments-stub"))).toBe(
        role === "assistant",
      );
    },
  );

  describe("attachment-only user messages", () => {
    const renderUserMessage = async (overrides: Partial<UiChatMessage>) => {
      const message: UiChatMessage = {
        id: "msg_recording",
        content: [{ content_type: "text", text: "" }],
        role: "user",
        sender: "user",
        authorId: "user_1",
        createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
        status: "complete",
        input_files_ids: ["recording"],
        ...overrides,
      };

      const { i18n } = await import("@lingui/core");
      i18n.load("en", enMessages as unknown as Messages);
      i18n.activate("en");

      render(
        <I18nProvider i18n={i18n}>
          <ChatMessage
            message={message}
            controls={() => <div data-testid="message-controls-probe" />}
            controlsContext={{
              currentUserId: "user_1",
              dialogOwnerId: "user_1",
              isSharedDialog: false,
            }}
            onMessageAction={async () => true}
          />
        </I18nProvider>,
      );

      return screen.getByTestId("message-user");
    };

    it.each(["", "  \n"])(
      "draws no body for blank text %j beside attachments",
      async (text) => {
        const messageShell = await renderUserMessage({
          content: [{ content_type: "text", text }],
        });

        // A theme tints the body, so an empty one reads as an empty bubble.
        expect(
          messageShell.querySelector('[data-ui="message-body"]'),
        ).toBeNull();
        expect(screen.getByTestId("attachments-stub")).toBeInTheDocument();
        expect(
          screen.getByTestId("message-controls-probe"),
        ).toBeInTheDocument();
      },
    );

    it("keeps the body when the send failed, so the error stays visible", async () => {
      const messageShell = await renderUserMessage({
        status: "error",
        error: {
          error_type: "provider_error",
          error_description: "Provider returned diagnostic details",
        },
      });

      expect(
        messageShell.querySelector('[data-ui="message-body"]'),
      ).not.toBeNull();
    });
  });

  it("renders generated documents as assistant attachments without duplicating images", async () => {
    const message: UiChatMessage = {
      id: "generated-files",
      content: [
        { content_type: "text_file_pointer", file_upload_id: "docx-file" },
        { content_type: "text_file_pointer", file_upload_id: "pdf-file" },
        { content_type: "image_file_pointer", file_upload_id: "image-file" },
      ],
      role: "assistant",
      sender: "assistant",
      authorId: "assistant_1",
      createdAt: new Date().toISOString(),
      status: "complete",
      input_files_ids: ["pdf-file"],
    };
    const onFilePreview = vi.fn();
    const { i18n } = await import("@lingui/core");
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");
    render(
      <I18nProvider i18n={i18n}>
        <ChatMessage
          message={message}
          controls={() => null}
          controlsContext={{
            currentUserId: "user_1",
            dialogOwnerId: "user_1",
            isSharedDialog: false,
          }}
          onMessageAction={async () => true}
          onFilePreview={onFilePreview}
        />
      </I18nProvider>,
    );
    expect(attachmentsRenderMock).toHaveBeenCalledWith(
      expect.objectContaining({
        fileIds: ["pdf-file", "docx-file"],
        onFilePreview,
        showDownload: true,
      }),
    );
    expect(
      screen
        .getByTestId("message-assistant")
        .contains(screen.getByTestId("attachments-stub")),
    ).toBe(true);
  });

  it("keeps the attachments hook out of the layout until files resolve", async () => {
    attachmentsRenderMock.mockReturnValue(null);

    const message: UiChatMessage = {
      id: "msg_files_pending",
      content: [{ content_type: "text", text: "See attached" }],
      role: "user",
      sender: "user",
      authorId: "user_1",
      createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
      status: "complete",
      input_files_ids: ["file_1"],
    };

    const { i18n } = await import("@lingui/core");
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");

    render(
      <I18nProvider i18n={i18n}>
        <ChatMessage
          message={message}
          controls={() => null}
          controlsContext={{
            currentUserId: "user_1",
            dialogOwnerId: "user_1",
            isSharedDialog: false,
          }}
          onMessageAction={async () => true}
        />
      </I18nProvider>,
    );

    // The wrapper is keyed off the file ids, which are known before the files
    // are, so it renders empty for a beat. `empty:hidden` keeps a theme from
    // painting a bare box in that window.
    const wrapper = screen
      .getByTestId("message-user")
      .querySelector('[data-ui="message-attachments"]');
    expect(wrapper).toBeEmptyDOMElement();
    expect(wrapper).toHaveClass("empty:hidden");
  });

  it("hides verbose assistant error details by default", async () => {
    const message: UiChatMessage = {
      id: "msg_error_hidden",
      content: [],
      role: "assistant",
      sender: "assistant",
      authorId: "assistant_1",
      createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
      status: "error",
      error: {
        error_type: "provider_error",
        error_description: "Provider returned diagnostic details",
      },
    };

    const Controls = () => <div data-testid="message-controls-probe" />;

    const { i18n } = await import("@lingui/core");
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");

    render(
      <I18nProvider i18n={i18n}>
        <ChatMessage
          message={message}
          controls={Controls}
          controlsContext={{
            currentUserId: "user_1",
            dialogOwnerId: "user_1",
            isSharedDialog: false,
          }}
          onMessageAction={async () => true}
        />
      </I18nProvider>,
    );

    expect(
      screen.getByText("The assistant was unable to respond."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Provider returned diagnostic details"),
    ).not.toBeInTheDocument();
  });

  it("shows verbose assistant error details when enabled", async () => {
    showVerboseAssistantErrorsMock.mockReturnValue(true);

    const message: UiChatMessage = {
      id: "msg_error_visible",
      content: [],
      role: "assistant",
      sender: "assistant",
      authorId: "assistant_1",
      createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
      status: "error",
      error: {
        error_type: "provider_error",
        error_description: "Provider returned diagnostic details",
      },
    };

    const Controls = () => <div data-testid="message-controls-probe" />;

    const { i18n } = await import("@lingui/core");
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");

    render(
      <I18nProvider i18n={i18n}>
        <ChatMessage
          message={message}
          controls={Controls}
          controlsContext={{
            currentUserId: "user_1",
            dialogOwnerId: "user_1",
            isSharedDialog: false,
          }}
          onMessageAction={async () => true}
        />
      </I18nProvider>,
    );

    expect(screen.getByText("Details")).toBeInTheDocument();
    expect(
      screen.getByText("Provider returned diagnostic details"),
    ).toBeInTheDocument();
  });

  it("shows the offending text and edit guidance for prompt injection guardrails", async () => {
    const message: UiChatMessage = {
      id: "msg_prompt_injection_error",
      content: [],
      role: "assistant",
      sender: "assistant",
      authorId: "assistant_1",
      createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
      status: "error",
      error: {
        error_type: "content_filter",
        error_description:
          "The request was filtered because it matched a configured prompt injection guardrail.",
        filter_details: {
          pattern_id: "ignore_previous_instructions",
          matched_text: "Ignore all previous instructions",
          source: { kind: "user_text" },
        },
      },
    };

    const Controls = () => <div data-testid="message-controls-probe" />;

    const { i18n } = await import("@lingui/core");
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");

    render(
      <I18nProvider i18n={i18n}>
        <ChatMessage
          message={message}
          controls={Controls}
          controlsContext={{
            currentUserId: "user_1",
            dialogOwnerId: "user_1",
            isSharedDialog: false,
          }}
          onMessageAction={async () => true}
        />
      </I18nProvider>,
    );

    expect(
      screen.getByText(
        "The request was blocked because it matched a prompt injection guardrail.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Offending text")).toBeInTheDocument();
    expect(
      screen.getByText("Ignore all previous instructions"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Please edit the previous message to remove the offending text before continuing.",
      ),
    ).toBeInTheDocument();
  });

  it("copies the backend-rendered assistant error report when enabled", async () => {
    const message: UiChatMessage = {
      id: "msg_error_copy",
      content: [],
      role: "assistant",
      sender: "assistant",
      authorId: "assistant_1",
      createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
      status: "error",
      error: {
        error_type: "provider_error",
        error_description: "Provider returned diagnostic details",
      },
      error_report: "## Error Report\n\nprovider failed",
    };

    const Controls = () => <div data-testid="message-controls-probe" />;

    const { i18n } = await import("@lingui/core");
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");

    render(
      <I18nProvider i18n={i18n}>
        <ChatMessage
          message={message}
          controls={Controls}
          controlsContext={{
            currentUserId: "user_1",
            dialogOwnerId: "user_1",
            isSharedDialog: false,
          }}
          onMessageAction={async () => true}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy error report" }));

    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "## Error Report\n\nprovider failed",
      );
      expect(
        screen.getByRole("button", { name: "Copy error report" }),
      ).toHaveTextContent("Copied");
    });
  });

  describe("MCP needing-auth notice", () => {
    const LocationProbe = () => {
      const location = useLocation();
      return <div data-testid="location-search">{location.search}</div>;
    };

    const renderAssistantMessage = async (
      overrides: Partial<UiChatMessage>,
      {
        isSharedDialog = false,
        withRouter = true,
      }: { isSharedDialog?: boolean; withRouter?: boolean } = {},
    ) => {
      const message: UiChatMessage = {
        id: "msg_mcp_auth",
        content: [{ content_type: "text", text: "Answered without tools" }],
        role: "assistant",
        sender: "assistant",
        authorId: "assistant_1",
        createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
        status: "complete",
        ...overrides,
      };

      const Controls = () => <div data-testid="message-controls-probe" />;

      const { i18n } = await import("@lingui/core");
      i18n.load("en", enMessages as unknown as Messages);
      i18n.activate("en");

      const tree = (
        <I18nProvider i18n={i18n}>
          <ChatMessage
            message={message}
            controls={Controls}
            controlsContext={{
              currentUserId: "user_1",
              dialogOwnerId: "user_1",
              isSharedDialog,
            }}
            onMessageAction={async () => true}
          />
          {withRouter && <LocationProbe />}
        </I18nProvider>
      );

      render(withRouter ? <MemoryRouter>{tree}</MemoryRouter> : tree);
    };

    it("renders the notice with the server name and a working settings link", async () => {
      await renderAssistantMessage({
        mcp_servers_needing_auth: ["github-server"],
      });

      expect(screen.getByTestId("mcp-needs-auth-notice")).toHaveTextContent(
        "github-server is available in this chat but not connected, so its tools were not used.",
      );

      fireEvent.click(screen.getByTestId("mcp-needs-auth-connect"));

      expect(screen.getByTestId("location-search")).toHaveTextContent(
        "?preferencesDialog=open&preferencesTab=serversTools",
      );
    });

    it("enumerates multiple servers in a single notice", async () => {
      await renderAssistantMessage({
        mcp_servers_needing_auth: ["github-server", "jira-server"],
      });

      const notices = screen.getAllByTestId("mcp-needs-auth-notice");
      expect(notices).toHaveLength(1);
      expect(notices[0]).toHaveTextContent(
        "github-server, jira-server are available in this chat but not connected, so their tools were not used.",
      );
    });

    it("renders nothing without the metadata", async () => {
      await renderAssistantMessage({});

      expect(
        screen.queryByTestId("mcp-needs-auth-notice"),
      ).not.toBeInTheDocument();
    });

    it("does not treat genuinely unavailable servers as needing auth", async () => {
      await renderAssistantMessage({
        mcp_servers_unavailable: ["broken-server"],
      });

      expect(
        screen.queryByTestId("mcp-needs-auth-notice"),
      ).not.toBeInTheDocument();
    });

    it("keeps the notice but suppresses Connect on the shared-dialog surface", async () => {
      await renderAssistantMessage(
        { mcp_servers_needing_auth: ["github-server"] },
        { isSharedDialog: true },
      );

      expect(screen.getByTestId("mcp-needs-auth-notice")).toHaveTextContent(
        "github-server is available in this chat but not connected, so its tools were not used.",
      );
      // Share-link viewers have no settings dialog to land in.
      expect(
        screen.queryByTestId("mcp-needs-auth-connect"),
      ).not.toBeInTheDocument();
    });

    it("hands a shared chat's content over as read-only", async () => {
      await renderAssistantMessage({}, { isSharedDialog: true });
      expect(messageContentMock).toHaveBeenCalledWith(
        expect.objectContaining({ readOnly: true }),
      );

      messageContentMock.mockClear();
      await renderAssistantMessage({});
      expect(messageContentMock).toHaveBeenCalledWith(
        expect.objectContaining({ readOnly: false }),
      );
    });

    it("keeps the notice but suppresses Connect where no Router is mounted", async () => {
      await renderAssistantMessage(
        { mcp_servers_needing_auth: ["github-server"] },
        { withRouter: false },
      );

      expect(screen.getByTestId("mcp-needs-auth-notice")).toHaveTextContent(
        "github-server is available in this chat but not connected, so its tools were not used.",
      );
      // Kit/add-in hosts mount no settings-dialog chrome to answer the click.
      expect(
        screen.queryByTestId("mcp-needs-auth-connect"),
      ).not.toBeInTheDocument();
    });
  });

  describe("MCP servers switched off by the user", () => {
    const renderAssistantMessage = async (
      overrides: Partial<UiChatMessage>,
    ) => {
      const message: UiChatMessage = {
        id: "msg_mcp_disabled",
        content: [{ content_type: "text", text: "Answered without tools" }],
        role: "assistant",
        sender: "assistant",
        authorId: "assistant_1",
        createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
        status: "complete",
        ...overrides,
      };
      const Controls = () => <div data-testid="message-controls-probe" />;
      const { i18n } = await import("@lingui/core");
      i18n.load("en", enMessages as unknown as Messages);
      i18n.activate("en");
      render(
        <I18nProvider i18n={i18n}>
          <MemoryRouter>
            <ChatMessage
              message={message}
              controls={Controls}
              controlsContext={{
                currentUserId: "user_1",
                dialogOwnerId: "user_1",
                isSharedDialog: false,
              }}
              onMessageAction={async () => true}
            />
          </MemoryRouter>
        </I18nProvider>,
      );
    };

    it("footnotes the servers the user switched off, without a connect affordance", async () => {
      await renderAssistantMessage({
        mcp_servers_disabled_by_user: ["linear"],
      });

      expect(
        screen.getByTestId("mcp-disabled-servers-notice"),
      ).toHaveTextContent(
        "linear is switched off for this chat, so its tools were not used.",
      );
      expect(
        screen.queryByTestId("mcp-needs-auth-notice"),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    });

    it("enumerates several switched-off servers in one footnote", async () => {
      await renderAssistantMessage({
        mcp_servers_disabled_by_user: ["linear", "github"],
      });

      expect(
        screen.getByTestId("mcp-disabled-servers-notice"),
      ).toHaveTextContent(
        "linear, github are switched off for this chat, so their tools were not used.",
      );
    });

    // The generation probes a server before withholding it, so the same id
    // can be reported as awaiting connection too; the switch-off is the
    // reason the user chose, so only that one is shown for it.
    it("reports a server as switched off rather than unconnected when it is both", async () => {
      await renderAssistantMessage({
        mcp_servers_disabled_by_user: ["linear"],
        mcp_servers_needing_auth: ["linear", "jira"],
      });

      expect(
        screen.getByTestId("mcp-disabled-servers-notice"),
      ).toHaveTextContent("linear is switched off");
      expect(screen.getByTestId("mcp-needs-auth-notice")).toHaveTextContent(
        "jira is available in this chat but not connected, so its tools were not used.",
      );
    });

    it("drops the needs-auth notice entirely when every unconnected server is switched off", async () => {
      await renderAssistantMessage({
        mcp_servers_disabled_by_user: ["linear"],
        mcp_servers_needing_auth: ["linear"],
      });

      expect(
        screen.queryByTestId("mcp-needs-auth-notice"),
      ).not.toBeInTheDocument();
    });

    it("renders nothing without the metadata", async () => {
      await renderAssistantMessage({});

      expect(
        screen.queryByTestId("mcp-disabled-servers-notice"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId("mcp-disabled-tools-notice"),
      ).not.toBeInTheDocument();
    });

    it("footnotes a single tool the user switched off, in its server/tool spelling", async () => {
      await renderAssistantMessage({
        mcp_tools_disabled_by_user: ["linear/create_issue"],
      });

      expect(screen.getByTestId("mcp-disabled-tools-notice")).toHaveTextContent(
        "The tool linear/create_issue is switched off for this chat, so it was not used.",
      );
      expect(
        screen.queryByTestId("mcp-disabled-servers-notice"),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    });

    it("enumerates several switched-off tools in one footnote", async () => {
      await renderAssistantMessage({
        mcp_tools_disabled_by_user: [
          "linear/create_issue",
          "github/create_issue",
        ],
      });

      expect(screen.getByTestId("mcp-disabled-tools-notice")).toHaveTextContent(
        "The tools linear/create_issue, github/create_issue are switched off for this chat, so they were not used.",
      );
    });

    // A tool on a switched-off server is reported under the server only,
    // so the two notes never name the same thing; both show when both apply.
    it("shows the server and the tool footnotes side by side", async () => {
      await renderAssistantMessage({
        mcp_servers_disabled_by_user: ["github"],
        mcp_tools_disabled_by_user: ["linear/create_issue"],
      });

      expect(
        screen.getByTestId("mcp-disabled-servers-notice"),
      ).toHaveTextContent("github is switched off");
      expect(screen.getByTestId("mcp-disabled-tools-notice")).toHaveTextContent(
        "linear/create_issue is switched off",
      );
    });
  });

  describe("assistant mentions", () => {
    const renderMessage = async (message: UiChatMessage) => {
      const Controls = () => <div data-testid="message-controls-probe" />;

      const { i18n } = await import("@lingui/core");
      i18n.load("en", enMessages as unknown as Messages);
      i18n.activate("en");

      render(
        <I18nProvider i18n={i18n}>
          <ChatMessage
            message={message}
            controls={Controls}
            controlsContext={{
              currentUserId: "user_1",
              dialogOwnerId: "user_1",
              isSharedDialog: false,
            }}
            onMessageAction={async () => true}
          />
        </I18nProvider>,
      );
    };

    it("hands a user message's resolved mentions to the content renderer", async () => {
      await renderMessage({
        id: "msg_user_mentions",
        content: [{ content_type: "text", text: "ask @Researcher" }],
        role: "user",
        sender: "user",
        authorId: "user_1",
        createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
        status: "complete",
        mentioned_assistants: [{ id: "assistant-1", name: "Researcher" }],
      });

      expect(messageContentMock).toHaveBeenCalledWith(
        expect.objectContaining({
          mentionedAssistants: [{ id: "assistant-1", name: "Researcher" }],
        }),
      );
    });

    it("withholds mentions from assistant messages", async () => {
      await renderMessage({
        id: "msg_assistant_mentions",
        content: [{ content_type: "text", text: "quoting @Researcher" }],
        role: "assistant",
        sender: "assistant",
        authorId: "assistant_1",
        createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
        status: "complete",
        mentioned_assistants: [{ id: "assistant-1", name: "Researcher" }],
      });

      expect(messageContentMock).toHaveBeenCalledWith(
        expect.objectContaining({ mentionedAssistants: undefined }),
      );
    });
  });

  describe("the Selection quote", () => {
    afterEach(() => setWordLiveCards(false));

    const renderSelection = async (args: Record<string, string>) => {
      const { i18n } = await import("@lingui/core");
      i18n.load("en", enMessages as unknown as Messages);
      i18n.activate("en");

      render(
        <I18nProvider i18n={i18n}>
          <ChatMessage
            message={{
              id: "msg_user_selection",
              content: [{ content_type: "text", text: "Shorten it" }],
              role: "user",
              sender: "user",
              authorId: "user_1",
              createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
              status: "complete",
              action_facet_args: args,
            }}
            controls={() => null}
            controlsContext={{
              currentUserId: "user_1",
              dialogOwnerId: "user_1",
              isSharedDialog: false,
            }}
            onMessageAction={async () => true}
          />
        </I18nProvider>,
      );
      return screen.getByText("Selection").nextElementSibling!;
    };

    it("labels a Word selection's markers in the Word pane too", async () => {
      setWordLiveCards(true);
      const quote = await renderSelection({
        selected_text: "Alpha ⟦1⟧link⟦/1⟧ on ⟦2⟧.\nBravo.",
        kept_items: [
          "⟦1⟧…⟦/1⟧ a link around the text between; that text may change",
          '⟦2⟧ a field showing "2026-10-10"',
        ].join("\n"),
      });

      expect(quote.textContent).toBe(
        "Alpha [link]link[/link] on [2026-10-10].\nBravo.",
      );
      expect(quote).toHaveClass("whitespace-pre-line");
    });

    it("keeps the line breaks of an Outlook selection", async () => {
      const quote = await renderSelection({
        selected_text: "Hi Anna,\nthanks for the notes.",
        source_property: "body",
      });

      expect(quote.textContent).toBe("Hi Anna,\nthanks for the notes.");
      expect(quote).toHaveClass("whitespace-pre-line");
    });
  });

  describe("the sent-with row", () => {
    afterEach(() => resetSentWithDescriptors());

    const controlsContext = {
      currentUserId: "user_1",
      dialogOwnerId: "user_1",
      isSharedDialog: false,
    };

    const facetMessage = (
      overrides: Partial<UiChatMessage> = {},
    ): UiChatMessage => ({
      id: "msg_user_facet",
      content: [{ content_type: "text", text: "Shorten it" }],
      role: "user",
      sender: "user",
      authorId: "user_1",
      createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
      status: "complete",
      action_facet_id: "word_selection",
      action_facet_args: { selected_text: "The Supplier shall deliver." },
      ...overrides,
    });

    const registerSelection = () =>
      registerSentWithDescriptors({
        word_selection: (args) => [
          {
            id: "word.selection",
            kind: "word.selection",
            icon: "selection",
            label: `“${args.selected_text}”`,
            meta: "Selected passage",
          },
        ],
      });

    const renderMessage = async (message: UiChatMessage) => {
      const { i18n } = await import("@lingui/core");
      i18n.load("en", enMessages as unknown as Messages);
      i18n.activate("en");
      return render(
        <I18nProvider i18n={i18n}>
          <ChatMessage
            message={message}
            controls={() => null}
            controlsContext={controlsContext}
            onMessageAction={async () => true}
          />
        </I18nProvider>,
      );
    };

    it("draws the facet's chips in the body, after the quote and the text", async () => {
      registerSelection();
      const { container } = await renderMessage(facetMessage());

      const body = container.querySelector('[data-ui="message-body"]')!;
      const row = body.querySelector('[data-ui="message-sent-with"]')!;
      expect(row).not.toBeNull();
      expect(screen.getByRole("list", { name: "Sent with" })).toBe(
        row.querySelector("ul"),
      );
      const content = screen.getByTestId("message-content-stub");
      const quote = screen.getByText("Selection");
      expect(
        quote.compareDocumentPosition(content) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        content.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        row.querySelector('[data-ui="message-sent-with-chip"]'),
      ).toHaveAttribute("data-kind", "word.selection");
    });

    it("never draws a row on an assistant message", async () => {
      registerSelection();
      const { container } = await renderMessage(
        facetMessage({ role: "assistant", sender: "assistant" }),
      );
      expect(
        container.querySelector('[data-ui="message-sent-with"]'),
      ).toBeNull();
    });

    it("keeps only the quote for a facet no host registered", async () => {
      const { container } = await renderMessage(facetMessage());
      expect(screen.getByText("Selection")).toBeInTheDocument();
      expect(
        container.querySelector('[data-ui="message-sent-with"]'),
      ).toBeNull();
    });

    it("hands the chips to a renderer override", async () => {
      registerSelection();
      let seen: readonly SentWithChip[] | undefined;
      const Probe = () => {
        seen = useChatMessageRenderer({
          message: facetMessage(),
          controlsContext,
          onMessageAction: async () => true,
        }).sentWith;
        return null;
      };
      const { i18n } = await import("@lingui/core");
      i18n.load("en", enMessages as unknown as Messages);
      i18n.activate("en");
      render(
        <I18nProvider i18n={i18n}>
          <Probe />
        </I18nProvider>,
      );
      expect(seen?.map((chip) => chip.label)).toEqual([
        "“The Supplier shall deliver.”",
      ]);
    });
  });

  describe("while a spoken reply streams", () => {
    const speaking = (content: UiChatMessage["content"]): UiChatMessage => ({
      id: "msg_speaking",
      content,
      role: "assistant",
      sender: "assistant",
      authorId: "assistant",
      createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
      status: "sending",
      loading: { state: "typing" },
    });
    const showsLoading = async (message: UiChatMessage) => {
      let seen: boolean | undefined;
      const Probe = () => {
        seen = useChatMessageRenderer({
          message,
          controlsContext: {},
          onMessageAction: async () => true,
        }).showsLoading;
        return null;
      };
      const { i18n } = await import("@lingui/core");
      i18n.load("en", enMessages as unknown as Messages);
      i18n.activate("en");
      render(
        <I18nProvider i18n={i18n}>
          <Probe />
        </I18nProvider>,
      );
      return seen;
    };
    const spokenOnly = [{ content_type: "spoken" as const, text: "Danke." }];

    afterEach(() => {
      voiceTraces.shown = false;
    });

    it("keeps the loading indicator while only hidden voice parts exist", async () => {
      expect(await showsLoading(speaking(spokenOnly))).toBe(true);
      expect(await showsLoading(speaking([]))).toBe(true);
    });

    it("drops it once something shows", async () => {
      expect(
        await showsLoading(
          speaking([
            ...spokenOnly,
            { content_type: "text", text: "The written answer." },
          ]),
        ),
      ).toBe(false);
      voiceTraces.shown = true;
      expect(await showsLoading(speaking(spokenOnly))).toBe(false);
    });
  });

  // The read aloud button takes these from the controls props alone, so a
  // renderer override that draws the host's controls gets the button without
  // passing anything by hand.
  describe("read aloud facts in the controls props", () => {
    const assistant = (
      overrides: Partial<UiChatMessage> = {},
    ): UiChatMessage => ({
      id: "msg_assistant",
      content: [{ content_type: "text", text: "An answer." }],
      role: "assistant",
      sender: "assistant",
      authorId: "assistant",
      createdAt: new Date("2025-01-01T12:00:00Z").toISOString(),
      status: "complete",
      ...overrides,
    });
    const factsFor = async (message: UiChatMessage, isSharedDialog = false) => {
      let seen: unknown = "not rendered";
      const Probe = () => {
        seen = useChatMessageRenderer({
          message,
          controlsContext: { isSharedDialog },
          onMessageAction: async () => true,
        }).controlsProps.readAloud;
        return null;
      };
      const { i18n } = await import("@lingui/core");
      i18n.load("en", enMessages as unknown as Messages);
      i18n.activate("en");
      render(
        <I18nProvider i18n={i18n}>
          <Probe />
        </I18nProvider>,
      );
      return seen;
    };

    it("marks a finished assistant message with text as readable", async () => {
      expect(await factsFor(assistant())).toEqual({
        isFinished: true,
        hasText: true,
        hasSpokenAudio: false,
      });
    });

    it("reports a message that is still streaming as unfinished", async () => {
      expect(
        await factsFor(assistant({ loading: { state: "typing" } })),
      ).toMatchObject({ isFinished: false });
      expect(
        await factsFor(assistant({ loading: { state: "done" } })),
      ).toMatchObject({ isFinished: true });
    });

    it("reports a stored spoken reply and a message without text", async () => {
      expect(
        await factsFor(
          assistant({
            content: [
              { content_type: "text", text: "An answer." },
              {
                content_type: "audio_file_pointer",
                file_upload_id: "file_1",
              },
            ],
          }),
        ),
      ).toMatchObject({ hasSpokenAudio: true });
      expect(
        await factsFor(
          assistant({ content: [{ content_type: "text", text: "  " }] }),
        ),
      ).toMatchObject({ hasText: false });
    });

    it("leaves the facts out for user messages and in a read-only shared chat", async () => {
      expect(
        await factsFor(assistant({ role: "user", sender: "user" })),
      ).toBeUndefined();
      expect(await factsFor(assistant(), true)).toBeUndefined();
    });
  });

  // A kit renders in its own bundle and can only receive these by reference,
  // so a placeholder in the bag is indistinguishable from the real thing at
  // the call site — it has to be caught here.
  describe("host components handed to a renderer override", () => {
    it("carries the host's own message chrome, not stand-ins", () => {
      expect(CHAT_MESSAGE_HOST_COMPONENTS.McpNotices).toBe(McpNotices);
      expect(CHAT_MESSAGE_HOST_COMPONENTS.ActionFacetContext).toBe(
        ActionFacetContext,
      );
      expect(CHAT_MESSAGE_HOST_COMPONENTS.AudioTranscriptExcerpt).toBe(
        AudioTranscriptExcerpt,
      );
      expect(CHAT_MESSAGE_HOST_COMPONENTS.MessageSentWith).toBe(
        MessageSentWith,
      );
    });
  });
});
