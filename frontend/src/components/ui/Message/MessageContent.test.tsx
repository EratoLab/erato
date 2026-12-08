import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { userEvent } from "storybook/test";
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
  THEME_MODE_LOCAL_STORAGE_KEY,
  ThemeProvider,
} from "@/components/providers/ThemeProvider";
import { componentRegistry } from "@/config/componentRegistry";
import {
  closeShellVoiceAudio,
  openShellVoiceAudio,
} from "@/hooks/audio/shellVoiceAudio";
import { useClientToolFileApprovalStore } from "@/hooks/chat/store/clientToolFileApprovalStore";
import {
  clearSidecarLocalTrace,
  recordSidecarLocalTrace,
} from "@/lib/desktopSidecar/localTraceStore";
import {
  askForReviewAgain,
  markReviewEnded,
  markTaskReviewEnded,
  rememberReview,
  reviewLinkKey,
  useSidecarReviewLinks,
} from "@/lib/desktopSidecar/sidecarReviewLinks";
import { markAwaitingReview } from "@/lib/desktopSidecar/sidecarReviewStore";
import { chatDetailQuery } from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { messages as enMessages } from "@/locales/en/messages.json";
import { ChatContextProviders } from "@/providers/ChatProvider";
import { StaticFeatureConfigProvider } from "@/providers/FeatureConfigProvider";
import { testChatValue } from "@/test/chatContextValue";
import {
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";
import { FileTypeUtil } from "@/utils/fileTypes";

import { APPROVAL_CARD_SHELL_CLASS } from "./ApprovalDecisionActions";
import { MessageContent, useHostArtifact } from "./MessageContent";

const mermaidMock = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async () => ({
    svg: '<svg data-testid="mermaid-svg"><text>Rendered diagram</text></svg>',
  })),
}));

vi.mock("mermaid", () => ({ default: mermaidMock }));
const voiceTraces = vi.hoisted(() => ({ shown: true }));
vi.mock("@/hooks/audio/voiceTraces", () => ({
  useVoiceTracesShown: (needed: boolean) => needed && voiceTraces.shown,
}));

import type {
  ChatDetail,
  ContentPart,
  FileUploadItem,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Messages } from "@lingui/core";
import type React from "react";

beforeAll(() => {
  i18n.load("en", enMessages as unknown as Messages);
  i18n.activate("en");
});

const renderWithTheme = (ui: React.ReactElement) => {
  return render(
    <I18nProvider i18n={i18n}>
      <StaticFeatureConfigProvider>
        <ThemeProvider enableCustomTheme={false}>{ui}</ThemeProvider>
      </StaticFeatureConfigProvider>
    </I18nProvider>,
  );
};

/** Approval cards read cached chat state, so they need a query client. */
const renderWithQueryClient = (ui: React.ReactElement) =>
  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>,
  );

const planApprovalRequest = (): ContentPart =>
  ({
    content_type: "tool_approval_request",
    tool_call_id: "call-a",
    tool_name: "delegate_task",
    mcp_server_id: "",
    input: { task: "Draft the changelog" },
    annotations: {
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    },
    preset: "",
    allow_always: false,
    requested_at: "2026-08-06T00:00:00Z",
    kind: "task_plan",
    approvals: [
      {
        approval_id: "plan:0:0",
        tool_call_id: "call-a",
        tool_name: "delegate_task",
        input: { task: "Draft the changelog" },
      },
      {
        approval_id: "plan:0:1",
        tool_call_id: "call-b",
        tool_name: "delegate_task",
        input: { task: "Check the migration notes" },
      },
    ],
  }) as unknown as ContentPart;

/**
 * The parent's stop on a parked child. A re-park of the same child reuses the
 * parent's `delegate_task` call id as both the approval id and the part's, which
 * is what makes the second stop indistinguishable from the first by id alone.
 */
const childApprovalRequest = (): ContentPart =>
  ({
    content_type: "tool_approval_request",
    tool_call_id: "call-task",
    tool_name: "delegate_task",
    mcp_server_id: "",
    input: { task: "Publish the notes" },
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
      readOnlyHint: false,
    },
    preset: "",
    allow_always: false,
    requested_at: "2026-08-06T00:00:00Z",
    kind: "delegated_task",
    approvals: [
      {
        approval_id: "call-task",
        tool_call_id: "call-task",
        tool_name: "delegate_task",
        input: { task: "Publish the notes" },
        child: {
          child_chat_id: "33333333-3333-3333-3333-333333333333",
          child_message_id: "44444444-4444-4444-4444-444444444444",
          child_tool_call_id: "child-call-1",
          tool_name: "publish_approval_probe",
          mcp_server_id: "mock_mcp_approval",
          input: { channel: "release" },
          annotations: {
            destructiveHint: false,
            idempotentHint: false,
            openWorldHint: false,
            readOnlyHint: false,
          },
          preset: "restrictive",
          requested_at: "2026-08-06T00:00:00Z",
        },
      },
    ],
  }) as unknown as ContentPart;

const planDecision = (approvalId: string, toolCallId: string): ContentPart =>
  ({
    content_type: "tool_approval",
    tool_call_id: toolCallId,
    approval_id: approvalId,
    always_allow: false,
    approved_at: "2026-08-06T00:01:00Z",
  }) as unknown as ContentPart;

const textContent = (text: string): ContentPart[] => [
  { content_type: "text", text },
];

const multipleTextContent = (...texts: string[]): ContentPart[] =>
  texts.map((text) => ({ content_type: "text", text }));

const reasoningContent = (
  text: string,
  startedAt?: string | null,
  endedAt?: string | null,
): ContentPart =>
  ({
    content_type: "reasoning",
    text,
    started_at: startedAt,
    ended_at: endedAt,
  }) as ContentPart;

const toolUseContent = ({
  startedAt,
  endedAt,
}: {
  startedAt?: string | null;
  endedAt?: string | null;
}) =>
  ({
    content_type: "tool_use",
    status: "success",
    tool_call_id: "tool-call-123",
    tool_name: "search",
    input: null,
    output: null,
    progress_message: null,
    started_at: startedAt,
    ended_at: endedAt,
  }) as Extract<ContentPart, { content_type: "tool_use" }>;

const makeFile = (overrides: Partial<FileUploadItem> = {}): FileUploadItem => ({
  id: "file_123",
  filename: "sample-report-compressed.pdf",
  download_url: "https://files.example.com/sample-report-compressed.pdf",
  preview_url: "https://files.example.com/preview/sample-report-compressed.pdf",
  file_contents_unavailable_missing_permissions: false,
  is_sharepoint_file: false,
  file_capability: FileTypeUtil.createMockFileCapability(
    "sample-report-compressed.pdf",
  ),
  ...overrides,
});

const imagePointerContent = (
  fileUploadId: string,
  previewUrl = "https://files.example.com/preview/generated.png",
): ContentPart => ({
  content_type: "image_file_pointer",
  file_upload_id: fileUploadId,
  preview_url: previewUrl,
  download_url: previewUrl.replace("/preview/", "/downloads/"),
});

beforeAll(() => {
  const store = new Map<string, string>();
  const stub: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key) => (store.has(key) ? store.get(key)! : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
    key: (index) => Array.from(store.keys())[index] ?? null,
  };

  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: stub,
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: stub,
  });
});

describe("MessageContent", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it.each(["<br>", "<br/>", "<br />"])(
    "renders %s as line breaks in Markdown table cells",
    (lineBreak) => {
      renderWithTheme(
        <MessageContent
          content={textContent(
            `| Task | Notes |\n| :--- | :--- |\n| Design review | Review results${lineBreak}Approve design${lineBreak}Send files |`,
          )}
        />,
      );

      const cell = screen.getByRole("cell", {
        name: "Review results Approve design Send files",
      });
      expect(cell.querySelectorAll("br")).toHaveLength(2);
      expect(Array.from(cell.childNodes, (node) => node.textContent)).toEqual([
        "Review results",
        "",
        "Approve design",
        "",
        "Send files",
      ]);
    },
  );

  it("renders allowed inline HTML while sanitizing unsafe HTML", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          '<strong onclick="alert(1)">Bold</strong> <em>Emphasis</em> <a href="https://example.com">Safe link</a> <a href="javascript:alert(1)">Unsafe link</a> <a href="data:text/html,unsafe">Data link</a> <img src="javascript:alert(1)" onerror="alert(1)" /> <script>alert(1)</script><iframe src="https://example.com"></iframe>',
        )}
      />,
    );

    expect(screen.getByText("Bold").tagName).toBe("STRONG");
    expect(screen.getByText("Emphasis").tagName).toBe("EM");
    expect(screen.getByRole("link", { name: "Safe link" })).toHaveAttribute(
      "href",
      "https://example.com",
    );
    expect(screen.getByText("Unsafe link")).toHaveAttribute(
      "href",
      "#missing-link-target",
    );
    expect(screen.getByText("Data link")).toHaveAttribute(
      "href",
      "#missing-link-target",
    );
    expect(
      container.querySelector("script, iframe, [onclick], [onerror]"),
    ).toBeNull();
    expect(container.querySelector('img[src^="javascript:"]')).toBeNull();
    expect(container).not.toHaveTextContent("alert(1)");
  });

  it("keeps HTML in inline and fenced code literal", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          "`<br>`\n\n```html\n<strong>Example</strong><br /><script>alert(1)</script>\n```",
        )}
      />,
    );

    expect(container.querySelector("p code")).toHaveTextContent("<br>");
    expect(container.querySelector("pre")).toHaveTextContent(
      "<strong>Example</strong><br /><script>alert(1)</script>",
    );
    expect(container.querySelector("br, script")).toBeNull();
  });

  it("preserves footnote targets and back references after sanitization", () => {
    const { container } = renderWithTheme(
      <MessageContent content={textContent("A note[^1].\n\n[^1]: Details.")} />,
    );

    const links = container.querySelectorAll(
      "a[data-footnote-ref], a[data-footnote-backref]",
    );
    expect(links).toHaveLength(2);
    for (const link of links) {
      const target = link.getAttribute("href")!.slice(1);
      expect(container.querySelector(`[id="${target}"]`)).toBeInTheDocument();
    }
    expect(screen.getAllByRole("heading", { name: "Footnotes" })).toHaveLength(
      1,
    );
  });

  it("keeps sanitized footnotes scoped to each message", () => {
    const { container } = renderWithTheme(
      <>
        {["first", "second"].map((messageId) => (
          <MessageContent
            key={messageId}
            messageId={messageId}
            content={textContent("A note[^1].\n\n[^1]: Details.")}
          />
        ))}
      </>,
    );

    const references = container.querySelectorAll(
      'a[data-footnote-ref="true"]',
    );
    expect(references).toHaveLength(2);
    for (const [index, messageId] of ["first", "second"].entries()) {
      expect(references[index]).toHaveAttribute(
        "href",
        `#message-${messageId}-fn-1`,
      );
      expect(references[index]).toHaveAttribute(
        "id",
        `message-${messageId}-fnref-1`,
      );
      expect(references[index]).not.toHaveAttribute("target");
      expect(
        container.querySelectorAll(`[id="message-${messageId}-fn-1"]`),
      ).toHaveLength(1);
      expect(
        container.querySelector(
          `a[data-footnote-backref][href="#message-${messageId}-fnref-1"]`,
        ),
      ).toBeInTheDocument();
    }
  });

  it("keeps its markdown elements while a streamed message re-renders", () => {
    const tree = (text: string) => (
      <I18nProvider i18n={i18n}>
        <StaticFeatureConfigProvider>
          <ThemeProvider enableCustomTheme={false}>
            <MessageContent
              content={[{ content_type: "text", text }]}
              messageId="m1"
              filesById={{}}
              isStreaming
            />
          </ThemeProvider>
        </StaticFeatureConfigProvider>
      </I18nProvider>
    );
    const text = "A [link](https://example.com) and **bold**\n\n- item";
    const { container, rerender } = render(tree(text));
    const tags = ["p", "a", "strong", "li"];
    const before = tags.map((tag) => container.querySelector(tag));

    rerender(tree(`${text} more`));

    expect(before.every(Boolean)).toBe(true);
    tags.forEach((tag, index) => {
      expect(container.querySelector(tag)).toBe(before[index]);
    });
  });

  it("adopts the theme typography hooks for headings and inline code", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          "# Title\n\n## Section\n\nText with **strong** and `code`.",
        )}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Title" }),
    ).toHaveClass("font-heading-bold");
    expect(
      screen.getByRole("heading", { level: 2, name: "Section" }),
    ).toHaveClass("font-heading");
    expect(
      screen.getByRole("heading", { level: 1, name: "Title" }),
    ).not.toHaveAttribute("node");
    expect(container.querySelector("article")).toHaveClass("font-sans");
    expect(container.querySelector("p")).not.toHaveAttribute("node");
    expect(container.querySelector("strong")).toHaveClass("font-body-semibold");
    expect(container.querySelector("code")).toHaveClass("font-mono");
    expect(container.querySelector("code")).not.toHaveAttribute("node");
    expect(container.querySelector("code")).toHaveClass(
      "border-theme-code-inline-border",
    );
    expect(container.querySelector("code")).toHaveClass(
      "bg-theme-code-inline-bg",
    );
  });

  it("renders fenced code blocks with the built-in Prism light theme", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("```javascript\nconst answer = 42;\n```")}
      />,
    );

    const scroller = container.querySelector("pre.message-content-code-block");
    const themedBlock = container.querySelector(
      "pre.message-content-code-block > div",
    );

    expect(scroller).toBeInTheDocument();
    expect(container.querySelectorAll("pre")).toHaveLength(1);
    expect(container.querySelector("pre pre")).toBeNull();
    // The preset's box is painted by the element that clips, one above the one
    // that scrolls — a box sized to the code would round its right corners
    // somewhere off past the visible edge.
    expect(scroller?.parentElement).toHaveAttribute(
      "style",
      expect.stringContaining("background: white;"),
    );
    expect(themedBlock).toHaveAttribute(
      "style",
      expect.stringContaining("margin: 0px;"),
    );
    expect(
      container.querySelector("pre.message-content-code-block code"),
    ).toHaveTextContent("const answer = 42;");
  });

  it("uses the same Prism block renderer for untagged fenced code", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          "```\nline one of untagged code\nline two of untagged code\n```",
        )}
      />,
    );

    expect(container.querySelectorAll("pre")).toHaveLength(1);
    expect(container.querySelector("pre pre")).toBeNull();
    expect(
      container.querySelector("pre.message-content-code-block > div"),
    ).toBeInTheDocument();
    expect(
      container.querySelector("pre.message-content-code-block code"),
    ).toHaveTextContent(
      /line one of untagged code\s+line two of untagged code/,
    );
    expect(
      container.querySelector("pre.message-content-code-block code"),
    ).not.toHaveAttribute("node");
  });

  it("treats single-line fenced code as block code instead of inline code", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("```\nsingle line of untagged code\n```")}
      />,
    );

    const blockCode = container.querySelector(
      "pre.message-content-code-block code",
    );

    expect(container.querySelectorAll("pre")).toHaveLength(1);
    expect(container.querySelector("pre pre")).toBeNull();
    expect(
      container.querySelector("pre.message-content-code-block > div"),
    ).toBeInTheDocument();
    expect(blockCode).toHaveTextContent("single line of untagged code");
    expect(blockCode).not.toHaveClass("border-theme-code-inline-border");
    expect(blockCode).not.toHaveClass("bg-theme-code-inline-bg");
    expect(blockCode).not.toHaveAttribute("node");
  });

  it("switches fenced code blocks to Prism Dark+ in dark mode", () => {
    window.localStorage.setItem(THEME_MODE_LOCAL_STORAGE_KEY, "dark");

    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("```javascript\nconst answer = 42;\n```")}
      />,
    );

    expect(
      container.querySelector("pre.message-content-code-block")?.parentElement,
    ).toHaveAttribute(
      "style",
      expect.stringContaining("background: rgb(30, 30, 30);"),
    );
    expect(
      container.querySelector("pre.message-content-code-block > div"),
    ).toHaveAttribute(
      "style",
      expect.stringContaining("color: rgb(212, 212, 212);"),
    );
  });

  it("routes Mermaid fences through the diagram block outside the generic pre", async () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("```mermaid\nflowchart TD\n  A --> B\n```")}
      />,
    );

    await waitFor(() => {
      expect(
        container.querySelector("svg[data-testid='mermaid-svg']"),
      ).toBeInTheDocument();
    });

    expect(
      container.querySelector("pre.message-content-code-block"),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Show code" }),
    ).toBeInTheDocument();
  });

  it("uses the same code block contract for raw markdown view", () => {
    const { container } = renderWithTheme(
      <MessageContent content={textContent("`code`")} showRaw />,
    );

    expect(
      container.querySelector("pre.message-content-raw-block"),
    ).toHaveClass("whitespace-pre-wrap");
  });

  it("renders distinct text content parts with paragraph spacing between them", () => {
    renderWithTheme(
      <MessageContent
        content={multipleTextContent("First text part.", "Second text part.")}
      />,
    );

    const paragraphs = screen.getAllByText(/text part\./);
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0].tagName).toBe("P");
    expect(paragraphs[1].tagName).toBe("P");
  });

  it("can preserve soft line breaks while keeping markdown lists", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("First line\nSecond line\n\n- One\n- Two")}
        preserveSoftLineBreaks
      />,
    );

    expect(container.querySelector("article")).toHaveClass(
      "whitespace-pre-wrap",
    );
    expect(screen.getByText(/First line\s+Second line/).tagName).toBe("P");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("One").tagName).toBe("LI");
    expect(screen.getByText("Two").tagName).toBe("LI");
  });

  it("renders inline and display math with KaTeX", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          "Inline math: $x^2 + y^2 = z^2$\n\n$$\n\\frac{\\partial u}{\\partial t} = 0\n$$",
        )}
      />,
    );

    expect(
      container.querySelector(".katex:not(.katex-display)"),
    ).toBeInTheDocument();
    expect(container.querySelector(".katex-display")).toBeInTheDocument();
    expect(container.querySelector(".katex .mord")).toBeInTheDocument();
    expect(
      container.querySelector(".katex-display .mfrac"),
    ).toBeInTheDocument();
  });

  it("renders cold-load reasoning behind a 'Thought for' pill that toggles the timeline", () => {
    renderWithTheme(
      <MessageContent
        createdAt="2026-05-07T12:00:00Z"
        updatedAt="2026-05-07T12:00:23Z"
        content={[
          reasoningContent("I checked the input and compared options."),
          { content_type: "text", text: "Final answer." },
        ]}
      />,
    );

    const pill = screen.getByRole("button", { name: /Thought for 23s/ });
    expect(pill).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Final answer.")).toBeInTheDocument();

    fireEvent.click(pill);
    expect(pill).toHaveAttribute("aria-expanded", "true");
  });

  it("labels the cold-load pill 'Stopped after X' when the message has an error", () => {
    renderWithTheme(
      <MessageContent
        createdAt="2026-05-07T12:00:00Z"
        updatedAt="2026-05-07T12:00:05Z"
        hasError
        content={[reasoningContent("Tried to think about it.")]}
      />,
    );

    expect(
      screen.getByRole("button", { name: /Stopped after 5s/ }),
    ).toBeInTheDocument();
  });

  it("renders the cold-load pill without a duration when timestamps are missing", () => {
    renderWithTheme(
      <MessageContent content={[reasoningContent("I checked the input.")]} />,
    );

    expect(
      screen.getByRole("button", { name: /^Thought$/ }),
    ).toBeInTheDocument();
  });

  it("prefers trace-part timing over message timestamps", () => {
    renderWithTheme(
      <MessageContent
        createdAt="2026-05-07T12:00:00Z"
        updatedAt="2026-05-07T12:00:30Z"
        content={[
          reasoningContent(
            "I checked the input.",
            "2026-05-07T12:00:00Z",
            "2026-05-07T12:00:01Z",
          ),
          toolUseContent({
            startedAt: "2026-05-07T12:00:10Z",
            endedAt: "2026-05-07T12:00:15Z",
          }),
          { content_type: "text", text: "Final answer." },
        ]}
      />,
    );

    expect(
      screen.getByRole("button", { name: /2 steps 6s$/ }),
    ).toBeInTheDocument();
  });

  it("keeps one cold-load stretch when file pointers sit between its parts", () => {
    renderWithTheme(
      <MessageContent
        createdAt="2026-05-07T12:00:00Z"
        updatedAt="2026-05-07T12:00:30Z"
        content={[
          reasoningContent(
            "Inspecting the input.",
            "2026-05-07T12:00:00Z",
            "2026-05-07T12:00:02Z",
          ),
          toolUseContent({
            startedAt: "2026-05-07T12:00:02Z",
            endedAt: "2026-05-07T12:00:06Z",
          }),
          { content_type: "text_file_pointer", file_upload_id: "file-a" },
          { content_type: "text_file_pointer", file_upload_id: "file-b" },
          reasoningContent(
            "Reviewing the result.",
            "2026-05-07T12:00:10Z",
            "2026-05-07T12:00:12Z",
          ),
        ]}
      />,
    );

    const summaries = screen.getAllByTestId("trace-summary");
    expect(summaries).toHaveLength(1);
    expect(summaries[0].closest("button")).toHaveAccessibleName(
      "1 tool step 2 thinking steps 3 steps 8s",
    );
  });

  it.each([false, true])(
    "preserves compact disclosure across live updates and resets on finish (stopped %s)",
    async (hasError) => {
      localStorage.setItem("activity-while-responding", '"compact"');
      const client = new QueryClient();
      const view = (content: ContentPart[], isStreaming = true) => (
        <ThemeProvider enableCustomTheme={false}>
          <QueryClientProvider client={client}>
            <StaticFeatureConfigProvider
              config={{ trace: { maskReasoningText: true } }}
            >
              <MessageContent
                content={content}
                isStreaming={isStreaming}
                hasError={hasError && !isStreaming}
                createdAt="2026-05-07T12:00:00Z"
                updatedAt="2026-05-07T12:00:12Z"
              />
            </StaticFeatureConfigProvider>
          </QueryClientProvider>
        </ThemeProvider>
      );
      const reasoning = reasoningContent("Private reasoning");
      const first = { ...toolUseContent({}), tool_call_id: "first" };
      const { rerender } = render(view([reasoning, first]));
      const header = screen.getByRole("button", {
        name: "Thinking…",
        expanded: false,
      });
      header.focus();
      await act(() => userEvent.keyboard("{Enter}"));
      expect(header).toHaveAttribute("aria-expanded", "true");
      rerender(view([reasoningContent("Private reasoning continued"), first]));
      expect(header).toHaveAttribute("aria-expanded", "true");
      expect(screen.queryByText(/Private reasoning/)).toBeNull();

      const calls = Array.from(
        { length: 12 },
        (_, index): Extract<ContentPart, { content_type: "tool_use" }> => ({
          ...toolUseContent({}),
          tool_call_id: String(index),
          status: index === 10 ? "in_progress" : "success",
        }),
      );
      rerender(view([reasoning, ...calls]));
      expect(header).toHaveAccessibleName("Search…");
      expect(header).toHaveAttribute("aria-expanded", "true");
      await act(() => userEvent.keyboard(" "));
      expect(
        screen
          .getAllByRole("button")
          .filter((button) => !button.closest("[inert]")),
      ).toEqual([header]);
      rerender(
        view([
          reasoning,
          ...calls,
          {
            content_type: "client_tool_pending",
            tool_call_id: "10",
            attempt_id: "attempt",
            pending_tool_calls: [],
          },
        ]),
      );
      expect(header).toHaveAccessibleName(/Waiting/);
      expect(header).toHaveAttribute("aria-expanded", "false");
      const answer: ContentPart = { content_type: "text", text: "The answer" };
      rerender(
        view([
          reasoning,
          ...calls,
          answer,
          reasoningContent("More private reasoning"),
          { ...toolUseContent({}), tool_call_id: "after" },
        ]),
      );
      expect(header).toHaveAccessibleName(
        "12 tool steps 1 thinking step 13 steps",
      );
      expect(header).toHaveAttribute("aria-expanded", "false");
      const next = screen.getByRole("button", {
        name: "Thinking…",
        expanded: false,
      });
      expect(
        header.compareDocumentPosition(screen.getByText("The answer")) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        screen.getByText("The answer").compareDocumentPosition(next) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      fireEvent.click(header);
      rerender(view([reasoning, ...calls, answer], false));
      expect(
        screen.getByRole("button", {
          name: hasError
            ? "Stopped after 12s"
            : "12 tool steps 1 thinking step 13 steps 12s",
          expanded: false,
        }),
      ).toBeVisible();
    },
  );

  it("allows a pending approval with its compact trace closed", () => {
    localStorage.setItem("activity-while-responding", '"compact"');
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        isStreaming
        content={[reasoningContent("Planning"), planApprovalRequest()]}
      />,
    );
    const header = screen.getByRole("button", {
      name: "Thought",
      expanded: false,
    });
    const actions = screen.getAllByRole("button", { name: "Allow once" });
    expect(actions[0].closest("[inert]")).toBeNull();
    fireEvent.click(actions[0]);
    expect(screen.getAllByRole("button", { name: "Allow once" })).toHaveLength(
      actions.length - 1,
    );
    expect(header).toHaveAttribute("aria-expanded", "false");
  });

  it("streams reasoning expanded and collapses it once answer text arrives", () => {
    const { rerender } = renderWithTheme(
      <MessageContent
        isStreaming
        content={[reasoningContent("Inspecting context")]}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Inspecting context" }),
    ).toHaveAttribute("aria-expanded", "true");

    rerender(
      <I18nProvider i18n={i18n}>
        <StaticFeatureConfigProvider>
          <ThemeProvider enableCustomTheme={false}>
            <MessageContent
              isStreaming
              content={[
                reasoningContent("Inspecting context"),
                { content_type: "text", text: "Final answer" },
              ]}
            />
          </ThemeProvider>
        </StaticFeatureConfigProvider>
      </I18nProvider>,
    );

    expect(
      screen.getByRole("button", { name: "Inspecting context" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(/Final answer/)).toBeInTheDocument();
  });

  it("preserves reasoning and text ordering from content parts", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={[
          { content_type: "text", text: "First answer part." },
          reasoningContent("Second reasoning part."),
          { content_type: "text", text: "Third answer part." },
        ]}
      />,
    );

    const articleText = container.querySelector("article")?.textContent ?? "";
    expect(articleText.indexOf("First answer part.")).toBeLessThan(
      articleText.indexOf("Second reasoning part."),
    );
    expect(articleText.indexOf("Second reasoning part.")).toBeLessThan(
      articleText.indexOf("Third answer part."),
    );
  });

  it("passes PDF page anchors through to the preview callback for erato-file links", () => {
    const onFileLinkPreview = vi.fn();
    const file = makeFile();

    renderWithTheme(
      <MessageContent
        content={textContent("[Link](erato-file://file_123#page=4)")}
        filesById={{ [file.id]: file }}
        onFileLinkPreview={onFileLinkPreview}
      />,
    );

    fireEvent.click(screen.getByText("Link"));

    expect(onFileLinkPreview).toHaveBeenCalledTimes(1);
    expect(onFileLinkPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "file_123",
        preview_url:
          "https://files.example.com/preview/sample-report-compressed.pdf#page=4",
      }),
    );
  });

  it("passes Teams message anchors through to the preview callback for erato-file links", () => {
    const onFileLinkPreview = vi.fn();
    const file = makeFile({
      filename: "teams-Product_sync.md",
      download_url: "https://files.example.com/teams-Product_sync.md",
      preview_url: "https://files.example.com/preview/teams-Product_sync.md",
      file_capability: FileTypeUtil.createMockFileCapability(
        "teams-Product_sync.md",
      ),
    });

    renderWithTheme(
      <MessageContent
        content={textContent("[3](erato-file://file_123#msg=3)")}
        filesById={{ [file.id]: file }}
        onFileLinkPreview={onFileLinkPreview}
      />,
    );

    fireEvent.click(screen.getByText("3"));

    expect(onFileLinkPreview).toHaveBeenCalledTimes(1);
    expect(onFileLinkPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "file_123",
        preview_url:
          "https://files.example.com/preview/teams-Product_sync.md#msg=3",
      }),
    );
  });

  it("resolves preview-only erato-file links without requiring a download url", () => {
    const onFileLinkPreview = vi.fn();
    const file = makeFile({
      download_url: "",
    });

    renderWithTheme(
      <MessageContent
        content={textContent("[Link](erato-file://file_123#page=4)")}
        filesById={{ [file.id]: file }}
        onFileLinkPreview={onFileLinkPreview}
      />,
    );

    fireEvent.click(screen.getByText("Link"));

    expect(onFileLinkPreview).toHaveBeenCalledTimes(1);
    expect(onFileLinkPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "file_123",
        download_url: "",
        preview_url:
          "https://files.example.com/preview/sample-report-compressed.pdf#page=4",
      }),
    );
  });

  it("does not use download URLs for erato-file previews", () => {
    const onFileLinkPreview = vi.fn();
    const file = makeFile({
      preview_url: undefined,
    });

    renderWithTheme(
      <MessageContent
        content={textContent("[Link](erato-file://file_123#page=4)")}
        filesById={{ [file.id]: file }}
        onFileLinkPreview={onFileLinkPreview}
      />,
    );

    const link = screen.getByRole("link", { name: "Link" });

    expect(link).toHaveAttribute("href", "erato-file://file_123#page=4");

    fireEvent.click(link);
    expect(onFileLinkPreview).not.toHaveBeenCalled();
  });

  it("keeps inaccessible erato-file links previewable so the modal can explain the permission issue", () => {
    const onFileLinkPreview = vi.fn();
    const file = makeFile({
      download_url: "",
      preview_url: undefined,
      file_contents_unavailable_missing_permissions: true,
    });

    renderWithTheme(
      <MessageContent
        content={textContent("[Link](erato-file://file_123)")}
        filesById={{ [file.id]: file }}
        onFileLinkPreview={onFileLinkPreview}
      />,
    );

    fireEvent.click(screen.getByText("Link"));

    expect(onFileLinkPreview).toHaveBeenCalledTimes(1);
    expect(onFileLinkPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "file_123",
        file_contents_unavailable_missing_permissions: true,
      }),
    );
  });

  it("previews each Markdown or HTML image with its own source", () => {
    const onImageClick = vi.fn();
    const markdownSrc = "https://images.intranet.example/map.png?size=full";
    const htmlSrc = "./diagram.png?revision=2";

    renderWithTheme(
      <MessageContent
        content={textContent(
          `Before ![Map](${markdownSrc}) after\n\n| Figure |\n| --- |\n| <img src="${htmlSrc}" alt="Diagram" width="48" height="32"> |`,
        )}
        previewInlineImages
        onImageClick={onImageClick}
      />,
    );

    const map = screen.getByRole("button", { name: "Open image preview: Map" });
    const diagram = screen.getByRole("button", {
      name: "Open image preview: Diagram",
    });
    const thumbnail = screen.getByRole("img", { name: "Diagram" });
    expect(map.closest("p")).toHaveTextContent("Before after");
    expect(screen.getByRole("cell")).toContainElement(diagram);
    expect(thumbnail).toHaveAttribute("width", "48");
    expect(thumbnail).toHaveAttribute("height", "32");
    expect(thumbnail).toHaveAttribute("loading", "lazy");

    fireEvent.click(map);
    fireEvent.click(diagram);

    expect(onImageClick).toHaveBeenCalledTimes(2);
    expect(onImageClick).toHaveBeenNthCalledWith(1, {
      type: "image",
      src: markdownSrc,
      id: expect.any(String),
    });
    expect(onImageClick).toHaveBeenNthCalledWith(2, {
      type: "image",
      src: htmlSrc,
      id: expect.any(String),
    });
    expect(onImageClick.mock.calls[0][0].id).not.toBe(
      onImageClick.mock.calls[1][0].id,
    );
  });

  it("names the preview button for an image with empty alt text", () => {
    renderWithTheme(
      <MessageContent
        content={textContent("![](/diagram.png)")}
        previewInlineImages
        onImageClick={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Open image preview" }),
    ).toBeInTheDocument();
  });

  it.each([
    "[![Linked image](/map.png)](/destination)",
    "[**![Linked image](/map.png)**](/destination)",
    '<a href="/destination"><em><img src="/map.png" alt="Linked image"></em></a>',
  ])("keeps linked images navigable in %s", (text) => {
    const onImageClick = vi.fn();
    renderWithTheme(
      <MessageContent
        content={textContent(text)}
        previewInlineImages
        onImageClick={onImageClick}
      />,
    );

    const link = screen.getByRole("link", { name: "Linked image" });
    expect(link).toHaveAttribute("href", "/destination");
    expect(link).toContainElement(
      screen.getByRole("img", { name: "Linked image" }),
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    '<img alt="Unavailable">',
    '<img src=" " alt="Unavailable">',
    "![Unavailable](javascript:alert%281%29)",
    '<img src="data:image/png;base64,AAAA" alt="Unavailable">',
  ])("keeps the image fallback without a preview button in %s", (text) => {
    renderWithTheme(
      <MessageContent
        content={textContent(text)}
        previewInlineImages
        onImageClick={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("img", { name: "Unavailable" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    { previewInlineImages: false, onImageClick: vi.fn() },
    { previewInlineImages: true },
  ])("keeps ordinary images static with %o", (previewProps) => {
    renderWithTheme(
      <MessageContent
        content={textContent("![Map](/map.png)")}
        {...previewProps}
      />,
    );

    expect(screen.getByRole("img", { name: "Map" })).toHaveAttribute(
      "src",
      "/map.png",
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps image syntax in the raw Markdown view", () => {
    const text = "![Map](/map.png)";
    renderWithTheme(
      <MessageContent
        content={textContent(text)}
        previewInlineImages
        onImageClick={vi.fn()}
        showRaw
      />,
    );

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders inline markdown image links that point to erato-file URLs", () => {
    const onImageClick = vi.fn();
    const imageFile = makeFile({
      id: "dog_123",
      filename: "dog.png",
      download_url: "https://files.example.com/downloads/dog.png",
      preview_url: "https://files.example.com/preview/dog.png",
      file_capability: FileTypeUtil.createMockFileCapability("dog.png"),
    });

    renderWithTheme(
      <MessageContent
        content={textContent("![Generated dog](erato-file://dog_123)")}
        filesById={{ [imageFile.id]: imageFile }}
        onImageClick={onImageClick}
      />,
    );

    const image = screen.getByRole("img", { name: "Generated dog" });

    expect(image).toHaveAttribute(
      "src",
      "https://files.example.com/preview/dog.png",
    );

    fireEvent.click(image);
    expect(onImageClick).toHaveBeenCalledTimes(1);
    expect(onImageClick).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "dog_123",
        fileUploadId: "dog_123",
      }),
    );
  });

  it("does not render a standalone image part when text already renders the same generated image inline", () => {
    i18n.load("en", {
      ...(enMessages as unknown as Messages),
      "chat.message.image_advisory": "AI-generated image advisory.",
    });
    i18n.activate("en");

    const imageFile = makeFile({
      id: "dog_123",
      filename: "dog.png",
      download_url: "https://files.example.com/downloads/dog.png",
      preview_url: "https://files.example.com/preview/dog.png",
      file_capability: FileTypeUtil.createMockFileCapability("dog.png"),
    });

    renderWithTheme(
      <MessageContent
        content={[
          {
            content_type: "text",
            text: "Here is the image:\n\n![Generated dog](erato-file://dog_123)",
          },
          imagePointerContent("dog_123", imageFile.preview_url ?? ""),
        ]}
        filesById={{ [imageFile.id]: imageFile }}
      />,
    );

    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(
      screen.getByRole("img", { name: "Generated dog" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: "Message attachment" }),
    ).toBeNull();
    expect(
      screen.getByText("AI-generated image advisory."),
    ).toBeInTheDocument();
  });

  it("keeps rendering a standalone image part when text does not reference it", () => {
    const imageFile = makeFile({
      id: "dog_123",
      filename: "dog.png",
      download_url: "https://files.example.com/downloads/dog.png",
      preview_url: "https://files.example.com/preview/dog.png",
      file_capability: FileTypeUtil.createMockFileCapability("dog.png"),
    });

    renderWithTheme(
      <MessageContent
        content={[
          { content_type: "text", text: "Here is the generated image." },
          imagePointerContent("dog_123", imageFile.preview_url ?? ""),
        ]}
        filesById={{ [imageFile.id]: imageFile }}
      />,
    );

    expect(
      screen.getByRole("img", { name: "Message attachment" }),
    ).toHaveAttribute("src", imageFile.preview_url);
  });

  it("adds #unresolved-link when an inline erato-file markdown image cannot be resolved", () => {
    renderWithTheme(
      <MessageContent
        content={textContent("![Missing](erato-file://missing_image)")}
        filesById={{}}
      />,
    );

    const unresolvedLink = screen.getByRole("link", { name: "Missing" });

    expect(unresolvedLink).toHaveAttribute(
      "href",
      "erato-file://missing_image#unresolved-link",
    );
  });

  it("keeps external links opening in a new tab", () => {
    renderWithTheme(
      <MessageContent
        content={textContent("[External](https://example.com/docs)")}
      />,
    );

    const link = screen.getByRole("link", { name: "External" });
    expect(link).toHaveAttribute("href", "https://example.com/docs");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders erato-email code blocks as EratoEmailSuggestion instead of syntax highlighter", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          "```erato-email\nHere is a rewritten version of your email.\n```",
        )}
      />,
    );

    // Should NOT render as a syntax-highlighted code block
    expect(
      container.querySelector("pre.message-content-code-block code"),
    ).toBeNull();

    // Should render the suggestion text
    expect(screen.getByText(/Here is a rewritten version/)).toBeInTheDocument();

    // Should have a Copy button
    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
  });

  it("still renders other hyphenated language tags as code blocks", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          "```objective-c\n#import <Foundation/Foundation.h>\n```",
        )}
      />,
    );

    expect(
      container.querySelector("pre.message-content-code-block"),
    ).toBeInTheDocument();
    expect(
      container.querySelector("pre.message-content-code-block code"),
    ).toHaveTextContent(/#import/);
  });

  it("treats a drifted email fence as the artifact when an Outlook facet produced the message", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("```email\nHere is the rewritten passage.\n```")}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "text",
          renderMode: "body",
        }}
      />,
    );

    // Rendered as the insert/replace artifact, not a syntax-highlighted block.
    expect(
      container.querySelector("pre.message-content-code-block code"),
    ).toBeNull();
    expect(
      screen.getByText(/Here is the rewritten passage/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
  });

  it("does NOT treat an email-ish fence as the artifact without facet context", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("```email\nnot an outlook artifact\n```")}
      />,
    );

    // No facet → stays an ordinary code block, no insert/replace UI.
    // The code block does have its own copy button, but NOT the email artifact UI.
    expect(
      container.querySelector("pre.message-content-code-block"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Copy code/ }),
    ).toBeInTheDocument();
  });

  it("renders a drifted email fence as HTML when the facet body_format is html", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("```email\n<b>Bold reply</b>\n```")}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "html",
          renderMode: "body",
        }}
      />,
    );

    // body_format drives HTML rendering even though the tag isn't `-html`.
    expect(container.querySelector("b")).toHaveTextContent("Bold reply");
  });

  it("renders a CANONICAL erato-email fence as HTML when the facet body_format is html", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("```erato-email\n<b>Bold reply</b>\n```")}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "html",
          renderMode: "body",
        }}
      />,
    );

    // "-html suffix dropped" drift: rescued because the facet asked for html
    // AND the content demonstrably contains markup.
    expect(container.querySelector("b")).toHaveTextContent("Bold reply");
  });

  it.each([
    ["erato-email", "text"],
    ["erato-email", undefined],
    ["email", "text"],
    ["erato-email-html", "text"],
  ] as const)(
    "renders a %s fence whose body starts with a tag as HTML (body_format %s)",
    (language, bodyFormat) => {
      const { container } = renderWithTheme(
        <MessageContent
          content={textContent(
            `\`\`\`${language}\n<p>Hi,</p><ul><li>one</li></ul>\n\`\`\``,
          )}
          outlookArtifact={{
            facetId: "outlook_reply_from_read",
            bodyFormat,
            renderMode: "body",
          }}
        />,
      );

      expect(container.querySelector("li")).toHaveTextContent("one");
      expect(container.querySelector(".whitespace-pre-wrap")).toBeNull();
    },
  );

  it.each(["```erato-email\n", "```html\n", "```email\n", ""])(
    "renders a draft that opens with text and has tags further in as HTML (%j, body_format text)",
    (fenceStart) => {
      const draft =
        "Hi Sam,<br><br>thanks for the <strong>signed</strong> copy.";
      const { container } = renderWithTheme(
        <MessageContent
          content={textContent(
            fenceStart ? `${fenceStart}${draft}\n\`\`\`` : draft,
          )}
          outlookArtifact={{
            facetId: "outlook_review_draft",
            bodyFormat: "text",
            renderMode: fenceStart ? "suggestions" : "body",
          }}
        />,
      );

      expect(container.querySelector("strong")).toHaveTextContent("signed");
      expect(container).not.toHaveTextContent("<br>");
    },
  );

  it("renders an unfenced reply that starts with a tag as HTML when the facet says text", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("<p>Hi,</p><p>thanks.</p>")}
        outlookArtifact={{
          facetId: "outlook_review_draft",
          bodyFormat: "text",
          renderMode: "body",
        }}
      />,
    );

    expect(container.querySelectorAll("p")).toHaveLength(2);
    expect(container.querySelector(".whitespace-pre-wrap")).toBeNull();
  });

  it("shows an HTML draft without remote images or hidden text", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          '```erato-email-html\n<p>Hi<img src="https://tracker.example/p.gif"></p><p style="display:none">secret</p>\n```',
        )}
      />,
    );

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[style]")).toBeNull();
    expect(container).toHaveTextContent("secret");
  });

  it("keeps a plain-text draft under the canonical tag as text even when the facet says html", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          "```erato-email\nHallo <Name>,\n\nvielen Dank.\n\nViele Grüße\n```",
        )}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "html",
          renderMode: "body",
        }}
      />,
    );

    // Must use the pre-wrap text branch: the html branch collapses newlines
    // and DOMPurify deletes the "<Name>" placeholder.
    const pre = container.querySelector(".whitespace-pre-wrap");
    expect(pre?.textContent).toContain("Hallo <Name>,");
    expect(pre?.textContent).toContain("vielen Dank.\n\nViele Grüße");
  });

  it("demotes an erato-email-html fence whose content is actually plain text", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          "```erato-email-html\nHallo Frau Berger,\n\nvielen Dank.\n```",
        )}
      />,
    );

    const pre = container.querySelector(".whitespace-pre-wrap");
    expect(pre?.textContent).toContain("Hallo Frau Berger,\n\nvielen Dank.");
  });

  it("keeps a drifted-tag plain draft as text when the facet says html", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("```email\nHallo,\n\nvielen Dank.\n```")}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "html",
          renderMode: "body",
        }}
      />,
    );

    expect(
      container.querySelector(".whitespace-pre-wrap")?.textContent,
    ).toContain("Hallo,\n\nvielen Dank.");
  });

  it("renders an unfenced plain reply draft as text even when the reply facet says html", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          "Hallo Frau Berger,\n\nvielen Dank für Ihre Nachricht.",
        )}
        outlookArtifact={{
          facetId: "outlook_reply_from_read",
          bodyFormat: "html",
          renderMode: "body",
          allowedClientActions: ["outlook.reply"],
          proposedClientAction: "outlook.reply",
        }}
      />,
    );

    expect(
      container.querySelector(".whitespace-pre-wrap")?.textContent,
    ).toContain("Hallo Frau Berger,\n\nvielen Dank");
  });

  it("copies an HTML draft as text/html plus text/plain clipboard flavors", async () => {
    class ClipboardItemStub {
      constructor(public data: Record<string, Blob>) {}
    }
    const write = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { write, writeText: vi.fn() },
    });
    vi.stubGlobal("ClipboardItem", ClipboardItemStub);

    try {
      renderWithTheme(
        <MessageContent
          content={textContent("```erato-email-html\n<p>Hi</p>\n```")}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: /Copy/ }));

      await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      const item = write.mock.calls[0][0][0] as InstanceType<
        typeof ClipboardItemStub
      >;
      expect(Object.keys(item.data).sort()).toEqual([
        "text/html",
        "text/plain",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back to the whole body as the artifact for an unfenced rewrite_selection response", () => {
    renderWithTheme(
      <MessageContent
        content={textContent(
          "Hallo Frau Berger,\n\nvielen Dank fuer Ihre Nachricht.",
        )}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "text",
          renderMode: "body",
        }}
      />,
    );

    // The unfenced email still gets the insert/replace UI.
    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
    expect(screen.getByText(/vielen Dank/)).toBeInTheDocument();
  });

  it("gives the host email renderer the artifact for an unfenced whole-body response", () => {
    const original = componentRegistry.EratoEmailCodeBlock;
    componentRegistry.EratoEmailCodeBlock = function EmailBlockStub({
      content,
    }) {
      const artifact = useHostArtifact();
      return (
        <div data-testid="email-block">
          {artifact?.facetId ?? "no artifact"}: {content}
        </div>
      );
    };
    try {
      renderWithTheme(
        <MessageContent
          content={textContent("Bring your laptop and charger.")}
          hostArtifact={{
            facetId: "outlook_rewrite_selection",
            bodyFormat: "text",
            renderMode: "body",
          }}
        />,
      );

      expect(screen.getByTestId("email-block")).toHaveTextContent(
        "outlook_rewrite_selection: Bring your laptop and charger.",
      );
    } finally {
      componentRegistry.EratoEmailCodeBlock = original;
    }
  });

  it("renders ONE whole-body artifact from the joined text across multiple text parts", () => {
    renderWithTheme(
      <MessageContent
        content={multipleTextContent(
          "Hallo Frau Berger,",
          "vielen Dank fuer Ihre Nachricht.",
        )}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "text",
          renderMode: "body",
        }}
      />,
    );

    // A single artifact (one Copy button), not one per text part, and it
    // carries the full joined body rather than only the first fragment.
    expect(screen.getAllByRole("button", { name: /Copy/ })).toHaveLength(1);
    expect(screen.getByText(/Hallo Frau Berger/)).toBeInTheDocument();
    expect(screen.getByText(/vielen Dank/)).toBeInTheDocument();
  });

  it("keeps the whole-body artifact fallback fast for newline-heavy unfenced text", () => {
    renderWithTheme(
      <MessageContent
        content={textContent(`Hallo Frau Berger,${"\n".repeat(20_000)}`)}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "text",
          renderMode: "body",
        }}
      />,
    );

    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
    expect(screen.getByText(/Hallo Frau Berger/)).toBeInTheDocument();
  });

  it("does NOT whole-body-fallback when the response contains an indented markdown fence", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("  ```email\nHere is the rewritten passage.\n```")}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "text",
          renderMode: "body",
        }}
      />,
    );

    expect(
      container.querySelector("pre.message-content-code-block code"),
    ).toBeNull();
    expect(
      screen.getByText(/Here is the rewritten passage/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
  });

  it("does NOT whole-body-fallback for an action facet without a bodyFormat", () => {
    renderWithTheme(
      <MessageContent
        content={textContent(
          "Tuesday 10:00 works well; Wednesday is fully booked.",
        )}
        outlookArtifact={{
          facetId: "outlook_schedule",
          renderMode: "body",
          allowedClientActions: ["outlook.create_appointment"],
          proposedClientAction: "outlook.create_appointment",
        }}
      />,
    );

    // Scheduling prose is prose — no bodyFormat means no insertable email,
    // even though the facet proposed a (non-email) client action.
    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
    expect(screen.getByText(/Tuesday 10:00 works well/).tagName).toBe("P");
  });

  it("does NOT rescue drifted email tags for an action facet without a bodyFormat", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent("```text\nsome quoted schedule data\n```")}
        outlookArtifact={{
          facetId: "outlook_schedule",
          renderMode: "body",
          allowedClientActions: ["outlook.create_appointment"],
        }}
      />,
    );

    // A generic fence in scheduling prose stays an ordinary code block.
    expect(
      container.querySelector("pre.message-content-code-block code"),
    ).toHaveTextContent("some quoted schedule data");
  });

  it("dispatches erato-appointment fences to a registered renderer", () => {
    const original = componentRegistry.EratoAppointmentCodeBlock;
    function AppointmentBlockStub({ content }: { content: string }) {
      return <div data-testid="appointment-block">{content}</div>;
    }
    componentRegistry.EratoAppointmentCodeBlock = AppointmentBlockStub;
    try {
      const { container } = renderWithTheme(
        <MessageContent
          content={textContent(
            '```erato-appointment\n{"start":"2026-07-09T10:00:00+02:00"}\n```',
          )}
          outlookArtifact={{
            facetId: "outlook_schedule",
            renderMode: "body",
            allowedClientActions: ["outlook.create_appointment"],
          }}
        />,
      );

      expect(screen.getByTestId("appointment-block")).toHaveTextContent(
        '"start":"2026-07-09T10:00:00+02:00"',
      );
      expect(
        container.querySelector("pre.message-content-code-block"),
      ).toBeNull();
    } finally {
      componentRegistry.EratoAppointmentCodeBlock = original;
    }
  });

  it("renders the default summary card without a registered renderer", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          '```erato-appointment\n{"start":"2026-07-09T10:00:00+02:00","end":"2026-07-09T11:00:00+02:00","subject":"Quarterly sync"}\n```',
        )}
      />,
    );

    expect(screen.getByText("Quarterly sync")).toBeInTheDocument();
    expect(screen.getByText("Suggested appointment")).toBeInTheDocument();
    expect(
      container.querySelector("pre.message-content-code-block"),
    ).toBeNull();
  });

  it("shows the raw payload muted while an erato-appointment fence is incomplete", () => {
    const { container } = renderWithTheme(
      <MessageContent
        content={textContent(
          '```erato-appointment\n{"start":"2026-07-09T10:00:00+02:00"}\n```',
        )}
      />,
    );

    expect(screen.getByText(/"start"/)).toBeInTheDocument();
    expect(screen.queryByText("Suggested appointment")).toBeNull();
    expect(
      container.querySelector("pre.message-content-code-block"),
    ).toBeNull();
  });

  it("does NOT whole-body-fallback for review_draft (feedback stays markdown)", () => {
    renderWithTheme(
      <MessageContent
        content={textContent(
          "Your draft looks good. Consider a shorter intro.",
        )}
        outlookArtifact={{
          facetId: "outlook_review_draft",
          bodyFormat: "text",
          renderMode: "suggestions",
        }}
      />,
    );

    // review_draft is feedback, not a single drop-in body — no artifact UI.
    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
    expect(screen.getByText(/Consider a shorter intro/).tagName).toBe("P");
  });

  it("does NOT whole-body-fallback while the message is still streaming", () => {
    renderWithTheme(
      <MessageContent
        isStreaming
        content={textContent("Hallo Frau Berger, vielen Dank")}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "text",
          renderMode: "body",
        }}
      />,
    );

    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
  });

  it("renders the artifact for an unknown facet id as long as renderMode is body (id-agnostic)", () => {
    renderWithTheme(
      <MessageContent
        content={textContent("Hallo, hier ist die kurze Email.")}
        outlookArtifact={{
          facetId: "compose_email",
          bodyFormat: "text",
          renderMode: "body",
        }}
      />,
    );

    // A facet added only in config (no frontend id allowlist) still renders.
    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
    expect(screen.getByText(/kurze Email/)).toBeInTheDocument();
  });

  it("does NOT whole-body-fallback for a client-action facet (reply) with no proposed action", () => {
    renderWithTheme(
      <MessageContent
        content={textContent(
          "It is a long thread about several tickets. The latest message is from Jakob.",
        )}
        outlookArtifact={{
          facetId: "outlook_reply_from_read",
          bodyFormat: "html",
          renderMode: "body",
          allowedClientActions: ["outlook.reply", "outlook.reply_all"],
          // The producer (AddinChat) stamps suppression for an ambient reply
          // facet that produced a plain answer (offerable actions but no
          // proposal). The gate reads this single verdict.
          shouldRenderEmailCard: false,
        }}
      />,
    );

    // The reply facet is attached ambiently to every read-mode message; a plain
    // summary (no fence, suppressed by the producer) must NOT become an email card.
    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
    expect(screen.getByText(/latest message is from Jakob/).tagName).toBe("P");
  });

  it("DOES whole-body-fallback for a reply facet when the model proposed a client action", () => {
    renderWithTheme(
      <MessageContent
        content={textContent(
          "Hallo Herr Wolf-Sebottendorff,\n\nvielen Dank fuer das Update.",
        )}
        outlookArtifact={{
          facetId: "outlook_reply_from_read",
          bodyFormat: "html",
          renderMode: "body",
          allowedClientActions: ["outlook.reply", "outlook.reply_all"],
          proposedClientAction: "outlook.reply",
          // The producer did NOT suppress (the model proposed), so the
          // verdict is absent → the gate defaults to card. The proposal field
          // itself is not read by the gate; it is the producer's reason.
        }}
      />,
    );

    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
    expect(screen.getByText(/vielen Dank/)).toBeInTheDocument();
  });

  it("still cards a FENCED reply draft for a client-action facet even without a proposed action", () => {
    renderWithTheme(
      <MessageContent
        content={textContent("```erato-email\nHallo, anbei mein Entwurf.\n```")}
        outlookArtifact={{
          facetId: "outlook_reply_from_read",
          bodyFormat: "html",
          renderMode: "body",
          allowedClientActions: ["outlook.reply", "outlook.reply_all"],
          // Even with the producer's verdict set to SUPPRESS, a fenced draft
          // must still card: the fence path runs ahead of the whole-body gate.
          shouldRenderEmailCard: false,
        }}
      />,
    );

    // A fenced draft routes through the fenced-block path, never the whole-body
    // gate, so the suppression verdict must not reach it.
    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
    expect(screen.getByText(/anbei mein Entwurf/)).toBeInTheDocument();
  });

  it("treats an empty allowedClientActions list as a non-client-action facet (still cards)", () => {
    renderWithTheme(
      <MessageContent
        content={textContent("Hallo Frau Berger,\n\nvielen Dank.")}
        outlookArtifact={{
          facetId: "outlook_rewrite_selection",
          bodyFormat: "text",
          renderMode: "body",
          allowedClientActions: [],
        }}
      />,
    );

    // A non-suppressed artifact (the producer stamps nothing for a compose /
    // rewrite facet, so the flag is absent → defaults to card).
    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
    expect(screen.getByText(/vielen Dank/)).toBeInTheDocument();
  });

  describe("host artifact envelope (hostArtifact prop)", () => {
    it("renders a saved tool submission through the host card without an assistant text fence", () => {
      const original = componentRegistry.HostCardCodeBlock;
      componentRegistry.HostCardCodeBlock = function SubmittedCardStub({
        content,
      }) {
        const artifact = useHostArtifact();
        return (
          <div data-testid="submitted-card">
            {artifact?.facetId}: {content}
          </div>
        );
      };
      try {
        const tool = toolUseContent({});
        const artifact = {
          facetId: "editor",
          renderMode: "suggestions" as const,
          cardFenceLanguages: ["editor-draft"],
          submittedCard: {
            toolCallId: "tool-call-123",
            language: "editor-draft",
            content: "Saved draft",
          },
        };
        const view = renderWithTheme(
          <MessageContent content={[tool]} hostArtifact={artifact} />,
        );
        expect(screen.getByTestId("submitted-card")).toHaveTextContent(
          "editor: Saved draft",
        );
        view.unmount();
        renderWithTheme(
          <MessageContent
            content={[{ ...tool, status: "error" }]}
            hostArtifact={artifact}
          />,
        );
        expect(screen.queryByTestId("submitted-card")).toBeNull();
      } finally {
        componentRegistry.HostCardCodeBlock = original;
      }
    });

    it("renders a pending submitted card while its call is still being written", () => {
      const original = componentRegistry.HostCardCodeBlock;
      componentRegistry.HostCardCodeBlock = function SubmittedCardStub({
        content,
      }) {
        return <div data-testid="submitted-card">{content}</div>;
      };
      try {
        renderWithTheme(
          <MessageContent
            content={[{ ...toolUseContent({}), status: "preparing" }]}
            hostArtifact={{
              facetId: "editor",
              renderMode: "suggestions",
              cardFenceLanguages: ["editor-draft"],
              submittedCard: {
                toolCallId: "tool-call-123",
                language: "editor-draft",
                content: "Planning",
                pending: true,
              },
            }}
            isStreaming
          />,
        );
        expect(screen.getByTestId("submitted-card")).toHaveTextContent(
          "Planning",
        );
      } finally {
        componentRegistry.HostCardCodeBlock = original;
      }
    });

    it("renders each submitted card after the step that made its call", () => {
      const original = componentRegistry.HostCardCodeBlock;
      componentRegistry.HostCardCodeBlock = function SubmittedCardStub({
        content,
      }) {
        return <div data-testid="submitted-card">{content}</div>;
      };
      try {
        const call = (id: string) =>
          ({ ...toolUseContent({}), tool_call_id: id }) as ContentPart;
        renderWithTheme(
          <MessageContent
            content={[
              call("call-1"),
              ...textContent("First step applied, now the second."),
              call("call-2"),
              ...textContent("Both steps are done."),
            ]}
            hostArtifact={{
              facetId: "editor",
              renderMode: "suggestions",
              cardFenceLanguages: ["editor-draft"],
              submittedCards: [
                {
                  toolCallId: "call-2",
                  language: "editor-draft",
                  content: "Second change",
                },
                {
                  toolCallId: "call-1",
                  language: "editor-draft",
                  content: "First change",
                },
              ],
            }}
          />,
        );
        const cards = screen.getAllByTestId("submitted-card");
        expect(cards.map((card) => card.textContent)).toEqual([
          "First change",
          "Second change",
        ]);
        const between = screen.getByText("First step applied, now the second.");
        const last = screen.getByText("Both steps are done.");

        const follows = (a: Node, b: Node) =>
          (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !==
          0;
        expect(follows(cards[0], between)).toBe(true);
        expect(follows(between, cards[1])).toBe(true);
        expect(follows(cards[1], last)).toBe(true);
      } finally {
        componentRegistry.HostCardCodeBlock = original;
      }
    });

    it("renders one submitted card when a model also echoes the legacy fence", () => {
      const original = componentRegistry.HostCardCodeBlock;
      componentRegistry.HostCardCodeBlock = function SubmittedCardStub({
        content,
      }) {
        return <div data-testid="submitted-card">{content}</div>;
      };
      try {
        renderWithTheme(
          <MessageContent
            content={[
              ...textContent("```editor-draft\nOld echo\n```"),
              toolUseContent({}),
            ]}
            hostArtifact={{
              facetId: "editor",
              renderMode: "suggestions",
              cardFenceLanguages: ["editor-draft"],
              submittedCard: {
                toolCallId: "tool-call-123",
                language: "editor-draft",
                content: "Accepted draft",
              },
            }}
          />,
        );
        expect(screen.getAllByTestId("submitted-card")).toHaveLength(1);
        expect(screen.getByTestId("submitted-card")).toHaveTextContent(
          "Accepted draft",
        );
      } finally {
        componentRegistry.HostCardCodeBlock = original;
      }
    });

    it("treats a drifted email fence as the artifact via hostArtifact", () => {
      const { container } = renderWithTheme(
        <MessageContent
          content={textContent("```email\nHere is the rewritten passage.\n```")}
          hostArtifact={{
            facetId: "outlook_rewrite_selection",
            bodyFormat: "text",
            renderMode: "body",
          }}
        />,
      );

      expect(
        container.querySelector("pre.message-content-code-block code"),
      ).toBeNull();
      expect(
        screen.getByText(/Here is the rewritten passage/),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
    });

    it("falls back to the whole body as the artifact via hostArtifact", () => {
      renderWithTheme(
        <MessageContent
          content={textContent(
            "Hallo Frau Berger,\n\nvielen Dank fuer Ihre Nachricht.",
          )}
          hostArtifact={{
            facetId: "outlook_rewrite_selection",
            bodyFormat: "text",
            renderMode: "body",
          }}
        />,
      );

      expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
      expect(screen.getByText(/vielen Dank/)).toBeInTheDocument();
    });

    it("prefers hostArtifact over the deprecated outlookArtifact when both are set", () => {
      renderWithTheme(
        <MessageContent
          content={textContent("Hallo Frau Berger, vielen Dank.")}
          // The new envelope suppresses the card; the deprecated one would
          // card. The resolved value must be the new one.
          hostArtifact={{
            facetId: "outlook_reply_from_read",
            bodyFormat: "text",
            renderMode: "body",
            shouldRenderEmailCard: false,
          }}
          outlookArtifact={{
            facetId: "outlook_rewrite_selection",
            bodyFormat: "text",
            renderMode: "body",
          }}
        />,
      );

      expect(
        screen.queryByRole("button", { name: /Copy/ }),
      ).not.toBeInTheDocument();
      expect(screen.getByText(/vielen Dank/)).toBeInTheDocument();
    });
  });

  describe("host-supplied fence rules", () => {
    const docxEditsFence =
      '```erato-docx-edits\n{"edits":[{"paragraph":3,"text":"Revised."}]}\n```';

    it("renders a host card fence through the HostCardCodeBlock slot in a card wrapper", () => {
      const original = componentRegistry.HostCardCodeBlock;
      function HostCardStub({
        language,
        content,
      }: {
        language: string;
        content: string;
      }) {
        return (
          <div data-testid="host-card" data-language={language}>
            {content}
          </div>
        );
      }
      componentRegistry.HostCardCodeBlock = HostCardStub;
      try {
        const { container } = renderWithTheme(
          <MessageContent
            content={textContent(docxEditsFence)}
            hostArtifact={{
              facetId: "word_apply_edits",
              renderMode: "suggestions",
              cardFenceLanguages: ["erato-docx-edits"],
            }}
          />,
        );

        // Both halves of the seam agree: the <pre> wrapper is skipped AND the
        // registered renderer gets the fence (not highlighted code in a div).
        const card = screen.getByTestId("host-card");
        expect(card).toHaveAttribute("data-language", "erato-docx-edits");
        expect(card).toHaveTextContent('"paragraph":3');
        expect(
          container.querySelector("pre.message-content-code-block"),
        ).toBeNull();
        expect(container.querySelector("code")).toBeNull();
      } finally {
        componentRegistry.HostCardCodeBlock = original;
      }
    });

    it("keeps a stamped card language an ordinary code block while no renderer is registered", () => {
      expect(componentRegistry.HostCardCodeBlock).toBeNull();
      const { container } = renderWithTheme(
        <MessageContent
          content={textContent(docxEditsFence)}
          hostArtifact={{
            facetId: "word_apply_edits",
            renderMode: "suggestions",
            cardFenceLanguages: ["erato-docx-edits"],
          }}
        />,
      );

      expect(
        container.querySelector("pre.message-content-code-block code"),
      ).toHaveTextContent('"paragraph":3');
    });

    it("does not let host card languages hijack fences outside the list", () => {
      const original = componentRegistry.HostCardCodeBlock;
      function HostCardStub() {
        return <div data-testid="host-card" />;
      }
      componentRegistry.HostCardCodeBlock = HostCardStub;
      try {
        const { container } = renderWithTheme(
          <MessageContent
            content={textContent("```json\n{}\n```")}
            hostArtifact={{
              facetId: "word_apply_edits",
              renderMode: "suggestions",
              cardFenceLanguages: ["erato-docx-edits"],
            }}
          />,
        );

        expect(screen.queryByTestId("host-card")).toBeNull();
        expect(
          container.querySelector("pre.message-content-code-block code"),
        ).toHaveTextContent("{}");
      } finally {
        componentRegistry.HostCardCodeBlock = original;
      }
    });

    it("lets the artifact narrow the drifted email tag set", () => {
      const artifact = {
        facetId: "word_rewrite",
        bodyFormat: "text" as const,
        renderMode: "body" as const,
        driftedEmailFenceTags: ["email"],
      };

      const narrowed = renderWithTheme(
        <MessageContent
          content={textContent("```text\nNot an email card.\n```")}
          hostArtifact={artifact}
        />,
      );
      // `text` is in the DEFAULT drifted set but not in the narrowed one.
      expect(
        narrowed.container.querySelector("pre.message-content-code-block code"),
      ).toHaveTextContent("Not an email card.");
      narrowed.unmount();

      const kept = renderWithTheme(
        <MessageContent
          content={textContent("```email\nStill an email card.\n```")}
          hostArtifact={artifact}
        />,
      );
      expect(
        kept.container.querySelector("pre.message-content-code-block code"),
      ).toBeNull();
      expect(screen.getByText(/Still an email card/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
    });
  });

  describe("showRaw with maskReasoningTraceText", () => {
    it("includes reasoning text in raw view when masking is disabled", () => {
      const { container } = render(
        <StaticFeatureConfigProvider
          config={{ trace: { maskReasoningText: false } }}
        >
          <ThemeProvider enableCustomTheme={false}>
            <MessageContent
              content={[
                {
                  content_type: "reasoning" as const,
                  text: "secret model reasoning",
                },
                { content_type: "text" as const, text: "Final answer" },
              ]}
              showRaw
            />
          </ThemeProvider>
        </StaticFeatureConfigProvider>,
      );

      const rawBlock = container.querySelector("pre.message-content-raw-block");
      expect(rawBlock).toHaveTextContent("secret model reasoning");
      expect(rawBlock).toHaveTextContent("Final answer");
    });

    it("omits reasoning text in raw view when masking is enabled", () => {
      const { container } = render(
        <StaticFeatureConfigProvider
          config={{ trace: { maskReasoningText: true } }}
        >
          <ThemeProvider enableCustomTheme={false}>
            <MessageContent
              content={[
                {
                  content_type: "reasoning" as const,
                  text: "secret model reasoning",
                },
                { content_type: "text" as const, text: "Final answer" },
              ]}
              showRaw
            />
          </ThemeProvider>
        </StaticFeatureConfigProvider>,
      );

      const rawBlock = container.querySelector("pre.message-content-raw-block");
      expect(rawBlock).not.toHaveTextContent("secret model reasoning");
      expect(rawBlock).toHaveTextContent("Final answer");
    });
  });

  describe("assistant mentions", () => {
    const dataMention = { id: "assistant-data", name: "Data Analyst" };
    const bobMention = { id: "assistant-bob", name: "Bob" };

    it("highlights resolved mentions while markdown keeps working around them", () => {
      renderWithTheme(
        <MessageContent
          content={textContent(
            "Please ask @Data Analyst about **quarterly numbers**",
          )}
          preserveSoftLineBreaks
          mentionedAssistants={[dataMention]}
        />,
      );

      const mention = screen.getByTestId("message-assistant-mention");
      expect(mention).toHaveTextContent("@Data Analyst");
      expect(mention).toHaveAttribute("data-mention-id", "assistant-data");
      // Same tone tokens as the composer backdrop highlight.
      expect(mention.className).toContain("bg-theme-info-bg");
      expect(screen.getByText("quarterly numbers").tagName).toBe("STRONG");
    });

    it("highlights each of several mentions", () => {
      renderWithTheme(
        <MessageContent
          content={textContent("ask @Data Analyst and @Bob please")}
          mentionedAssistants={[dataMention, bobMention]}
        />,
      );

      const mentions = screen.getAllByTestId("message-assistant-mention");
      expect(mentions).toHaveLength(2);
      expect(mentions[0]).toHaveTextContent("@Data Analyst");
      expect(mentions[1]).toHaveTextContent("@Bob");
    });

    it("leaves tokens that resolve to no mention as plain text", () => {
      renderWithTheme(
        <MessageContent
          content={textContent("ask @Ghost and @Data Analyst")}
          mentionedAssistants={[dataMention]}
        />,
      );

      expect(screen.getByTestId("message-assistant-mention")).toHaveTextContent(
        "@Data Analyst",
      );
      expect(screen.getByText(/@Ghost/)).toBeInTheDocument();
    });

    it("renders identical text unchanged without the mentions prop", () => {
      renderWithTheme(
        <MessageContent content={textContent("ask @Data Analyst please")} />,
      );

      expect(
        screen.queryByTestId("message-assistant-mention"),
      ).not.toBeInTheDocument();
      expect(screen.getByText(/ask @Data Analyst please/)).toBeInTheDocument();
    });

    it("does not style a hand-typed erato-mention link for a foreign id", () => {
      renderWithTheme(
        <MessageContent
          content={textContent("[@Faker](erato-mention://other-id)")}
          mentionedAssistants={[dataMention]}
        />,
      );

      expect(
        screen.queryByTestId("message-assistant-mention"),
      ).not.toBeInTheDocument();
      expect(screen.getByText("@Faker")).toBeInTheDocument();
    });
  });

  describe("approval stops", () => {
    it("keeps the card up while part of the stop is still open", () => {
      renderWithQueryClient(
        <MessageContent
          messageId="message-1"
          content={[planApprovalRequest(), planDecision("plan:0:0", "call-a")]}
        />,
      );

      // The server takes the whole stop in one request, so a card that hid on
      // the first decision would leave the rest unanswerable.
      expect(screen.getByTestId("task-plan-approval")).toBeInTheDocument();
    });

    it("asks again when the same child parks a second time", () => {
      renderWithQueryClient(
        <MessageContent
          messageId="message-1"
          content={[
            childApprovalRequest(),
            planDecision("call-task", "call-task"),
            childApprovalRequest(),
          ]}
        />,
      );

      // The second stop reuses the first's ids, so only its position says that
      // the decision above answered the question below it. Read unscoped, both
      // cards vanish and the turn can never be finished.
      expect(screen.getAllByTestId("approval-queue")).toHaveLength(1);
    });

    it("asks a later park of the same turn through the same queue", () => {
      const mixedRequest = {
        ...(childApprovalRequest() as unknown as Record<string, unknown>),
        tool_call_id: "own-call",
        tool_name: "publish_approval_probe",
        mcp_server_id: "mock_mcp_approval",
        kind: "mcp_tool",
        approvals: [
          {
            approval_id: "own-call",
            tool_call_id: "own-call",
            tool_name: "publish_approval_probe",
            input: {},
          },
          ...(childApprovalRequest() as unknown as { approvals: unknown[] })
            .approvals,
        ],
      } as unknown as ContentPart;
      renderWithQueryClient(
        <MessageContent
          messageId="message-1"
          content={[
            mixedRequest,
            planDecision("own-call", "own-call"),
            planDecision("call-task", "call-task"),
            childApprovalRequest(),
          ]}
        />,
      );

      const queue = screen.getByTestId("approval-queue");
      expect(queue).toHaveAttribute("data-approval-kind", "delegated_task");
      expect(queue).toHaveAttribute("data-item-count", "1");
      expect(screen.getByText("Publish the notes")).toBeInTheDocument();
    });

    it("hides the card once every item of the stop is decided", () => {
      renderWithQueryClient(
        <MessageContent
          messageId="message-1"
          content={[
            planApprovalRequest(),
            planDecision("plan:0:0", "call-a"),
            planDecision("plan:0:1", "call-b"),
          ]}
        />,
      );

      // The decisions are represented beside their steps in the trace from
      // here on.
      expect(
        screen.queryByTestId("task-plan-approval"),
      ).not.toBeInTheDocument();
    });
  });
});

describe("a submission written in parts", () => {
  const call = (id: string, output: Record<string, unknown>): ContentPart =>
    ({
      ...(toolUseContent({}) as unknown as Record<string, unknown>),
      tool_call_id: id,
      tool_name: id === "finish" ? "submit_draft" : "write_section",
      output,
    }) as unknown as ContentPart;
  const part = { tries_remaining: 2, calls_remaining: 30 };

  it("shows one step when Erato writes text between its part calls", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          call("plan", { status: "success", part }),
          ...textContent("Now the second section."),
          call("part-2", { status: "success", part }),
          call("finish", {
            status: "success",
            submission: { status: "accepted", attempts_remaining: 4 },
          }),
          ...textContent("Ready to apply."),
        ]}
      />,
    );
    expect(screen.getAllByTestId("trace-submission-step")).toHaveLength(1);
    expect(screen.getByText("Now the second section.")).toBeInTheDocument();
  });
});

describe("decisions in the trace", () => {
  const call = {
    ...(toolUseContent({}) as unknown as Record<string, unknown>),
    tool_call_id: "call-x",
    tool_name: "create_record",
  } as unknown as ContentPart;

  it.each([
    [
      { content_type: "tool_approval", always_allow: true },
      "You chose “Always allow”",
    ],
    [
      { content_type: "tool_approval", always_allow: false, covers: "turn" },
      "You allowed this for this response",
    ],
    [
      { content_type: "tool_rejection", never_allow: true },
      "You chose “Never allow”",
    ],
    [
      {
        content_type: "tool_rejection",
        never_allow: false,
        reason: "withdrawn",
      },
      "Not run: you no longer allow this tool",
    ],
    [
      {
        content_type: "tool_approval",
        always_allow: false,
        voice: { matched_words: "ich bestaetige" },
      },
      "You allowed this by voice",
    ],
    [
      {
        content_type: "tool_rejection",
        never_allow: false,
        voice: { matched_words: "nein" },
      },
      "You denied this by voice",
    ],
  ])("keeps what %o recorded beside the call", (decision, text) => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          {
            ...decision,
            tool_call_id: "call-x",
            approved_at: "2026-11-07T00:00:00Z",
            rejected_at: "2026-11-07T00:00:00Z",
          } as unknown as ContentPart,
          call,
          ...textContent("Done."),
        ]}
      />,
    );

    expect(screen.getByTestId("tool-decision-row")).toHaveTextContent(text);
  });

  it("keeps a decision recorded under the id __proto__ to that id", () => {
    const refused = (id: string) =>
      ({
        ...(toolUseContent({}) as unknown as Record<string, unknown>),
        tool_call_id: id,
        tool_name: "create_record",
        status: "error",
        output: { status: "rejected" },
      }) as unknown as ContentPart;
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          {
            content_type: "tool_rejection",
            tool_call_id: "__proto__",
            never_allow: true,
            rejected_at: "2026-11-07T00:00:00Z",
          } as unknown as ContentPart,
          refused("status"),
          {
            content_type: "tool_approval",
            tool_call_id: "call-x",
            always_allow: false,
            approved_at: "2026-11-07T00:00:00Z",
          } as unknown as ContentPart,
          call,
          ...textContent("Done."),
        ]}
      />,
    );

    expect(
      screen.getAllByTestId("tool-decision-row").map((row) => row.textContent),
    ).toEqual(["Not run", "You allowed this once"]);
  });
});

describe("tasks waiting in their own chat", () => {
  const childChatId = "33333333-3333-3333-3333-333333333333";
  const taskSlot = (status: string): ContentPart =>
    ({
      content_type: "tool_use",
      tool_call_id: "call-task",
      tool_name: "delegate_task",
      input: { task: "Publish the notes" },
      status: status === "input_required" ? "in_progress" : "success",
      output: {
        status,
        child_run_id: childChatId,
        delegate_chat_id: childChatId,
      },
    }) as unknown as ContentPart;

  it("points at a parked task nothing in this chat asks for", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[taskSlot("input_required"), ...textContent("Stopped.")]}
      />,
    );

    expect(screen.getByTestId("parked-task-notice")).toHaveTextContent(
      "Publish the notes",
    );
    expect(screen.getByTestId("parked-task-open")).toHaveAttribute(
      "href",
      `/chat/${childChatId}`,
    );
  });

  it("points at it beside the turn's own open approval", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          taskSlot("input_required"),
          {
            ...(childApprovalRequest() as unknown as Record<string, unknown>),
            tool_call_id: "own-call",
            kind: "mcp_tool",
            approvals: [
              {
                approval_id: "own-call",
                tool_call_id: "own-call",
                tool_name: "publish_approval_probe",
                input: {},
              },
            ],
          } as unknown as ContentPart,
        ]}
      />,
    );

    expect(screen.getByTestId("parked-task-notice")).toBeInTheDocument();
  });

  it("says nothing while an open item of the stop asks for the task", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[taskSlot("input_required"), childApprovalRequest()]}
      />,
    );

    expect(screen.queryByTestId("parked-task-notice")).not.toBeInTheDocument();
    expect(screen.getByTestId("approval-queue")).toBeInTheDocument();
  });

  // The tool-call limit's stop carries the task's question after its own
  // choice; Stop at the limit takes the question back off.
  const limitStop = (withTask: boolean): ContentPart => {
    const task = childApprovalRequest() as unknown as {
      approvals: unknown[];
    };
    const budget = {
      approval_id: "tool-budget:1",
      tool_call_id: "tool-budget:1",
      tool_name: "Tool-call budget",
      input: { budget: 15 },
      child: null,
    };
    return {
      ...(childApprovalRequest() as unknown as Record<string, unknown>),
      tool_call_id: "tool-budget:1",
      tool_name: "Tool-call budget",
      input: { budget: 15 },
      kind: "tool_call_limit",
      approvals: withTask ? [budget, ...task.approvals] : [budget],
    } as unknown as ContentPart;
  };

  it("asks the task's question on the tool-call limit's stop", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[taskSlot("input_required"), limitStop(true)]}
      />,
    );

    expect(screen.queryByTestId("parked-task-notice")).not.toBeInTheDocument();
    expect(screen.getByTestId("approval-queue")).toHaveAttribute(
      "data-approval-kind",
      "tool_call_limit",
    );
  });

  it("points at the task once Stop at the tool-call limit sent it back", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          taskSlot("input_required"),
          limitStop(false),
          {
            content_type: "tool_rejection",
            tool_call_id: "tool-budget:1",
            approval_id: "tool-budget:1",
            never_allow: false,
            rejected_at: "2026-08-06T00:01:00Z",
            reason: "withdrawn",
          } as unknown as ContentPart,
        ]}
      />,
    );

    expect(screen.getByTestId("parked-task-notice")).toHaveTextContent(
      "Publish the notes",
    );
    expect(screen.queryByTestId("approval-queue")).not.toBeInTheDocument();
  });

  it("says nothing while the turn is streaming", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        isStreaming
        content={[taskSlot("input_required")]}
      />,
    );

    expect(screen.queryByTestId("parked-task-notice")).not.toBeInTheDocument();
  });

  it("says nothing once the task has settled", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[taskSlot("completed"), ...textContent("Done.")]}
      />,
    );

    expect(screen.queryByTestId("parked-task-notice")).not.toBeInTheDocument();
  });
});

describe("tasks waiting on the device", () => {
  const childChatId = "55555555-5555-5555-5555-555555555555";
  const waitingSlot = (inProgress = true): ContentPart =>
    ({
      content_type: "tool_use",
      tool_call_id: "call-wait",
      tool_name: "delegate_task",
      input: { task: "Check the calendar" },
      status: inProgress ? "in_progress" : "success",
      output: inProgress
        ? {
            status: "input_required",
            reason: "client_pending",
            child_run_id: childChatId,
            delegate_chat_id: childChatId,
          }
        : {
            status: "completed",
            child_run_id: childChatId,
            delegate_chat_id: childChatId,
          },
    }) as unknown as ContentPart;
  const waitingItem = {
    approval_id: "call-wait",
    tool_call_id: "call-wait",
    tool_name: "delegate_task",
    input: { task: "Check the calendar" },
    child: {
      child_chat_id: childChatId,
      child_message_id: "66666666-6666-6666-6666-666666666666",
      child_tool_call_id: "child-read",
      tool_name: "fetch_availability",
      mcp_server_id: "outlook",
      input: {},
      annotations: {
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
        readOnlyHint: false,
      },
      preset: "",
      requested_at: "2026-08-06T00:00:00Z",
      kind: "client_tool",
      waiting_for: { host_context: "outlook_mailbox", attempt_id: "attempt" },
    },
  };
  const stopWith = (approvals: unknown[]): ContentPart =>
    ({
      ...(childApprovalRequest() as unknown as Record<string, unknown>),
      approvals,
    }) as unknown as ContentPart;
  const asking = (childApprovalRequest() as unknown as { approvals: unknown[] })
    .approvals[0];

  it("shows one waiting list when two stops carry the same waiting task", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          waitingSlot(),
          stopWith([asking, waitingItem]),
          planDecision("call-task", "call-task"),
          stopWith([waitingItem]),
        ]}
      />,
    );

    expect(screen.getAllByTestId("approval-queue")).toHaveLength(1);
    expect(screen.getAllByTestId("waiting-task-item")).toHaveLength(1);
    expect(screen.getByTestId("waiting-task-item")).toHaveTextContent(
      "Waiting for Outlook on this device",
    );
    expect(screen.queryByTestId("parked-task-notice")).not.toBeInTheDocument();
  });

  it("hides the card once the waiting task's slot settled", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[waitingSlot(false), stopWith([waitingItem])]}
      />,
    );

    expect(screen.queryByTestId("approval-queue")).not.toBeInTheDocument();
  });

  it("says a waiting task no stop shows waits on the device", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[waitingSlot(), ...textContent("Stopped.")]}
      />,
    );

    expect(screen.getByTestId("parked-task-notice")).toHaveTextContent(
      "This task is waiting for one of its calls to run on this device.",
    );
  });

  it("names the response's own waiting call beside a task that waits on the device", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          waitingSlot(),
          {
            content_type: "client_tool_pending",
            attempt_id: "attempt-own",
            tool_call_id: "call-own",
            pending_tool_calls: [],
          },
          stopWith([waitingItem]),
        ]}
      />,
    );

    const queue = screen.getByTestId("approval-queue");
    expect(queue).toHaveTextContent(
      "It continues on its own once the task and the connected app have finished.",
    );
    expect(queue).not.toHaveTextContent(
      "It continues on its own once the task finishes.",
    );
  });
});

it("renders local file consent alongside a submitted host card in the originating message", () => {
  const original = componentRegistry.HostCardCodeBlock;
  componentRegistry.HostCardCodeBlock = function SubmittedCardStub({
    content,
  }) {
    return <div data-testid="submitted-card">{content}</div>;
  };
  const file = new File(["local contents"], "review.txt", {
    type: "text/plain",
  });
  const finish = vi.fn();
  useClientToolFileApprovalStore.setState({
    requests: [
      {
        id: 999,
        files: [file],
        selected: new Set([file]),
        finish,
        context: {
          chatId: "chat",
          messageId: "file-message",
          toolCallId: "file-call",
        },
      },
    ],
  });
  try {
    renderWithQueryClient(
      <MessageContent
        content={[...textContent("Retrieved a file."), toolUseContent({})]}
        messageId="file-message"
        hostArtifact={{
          facetId: "editor",
          renderMode: "suggestions",
          cardFenceLanguages: ["editor-draft"],
          submittedCard: {
            toolCallId: "tool-call-123",
            language: "editor-draft",
            content: "Saved draft",
          },
        }}
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("client-tool-file-approval").closest("article"),
    ).not.toBeNull();
    expect(screen.getByTestId("submitted-card")).toHaveTextContent(
      "Saved draft",
    );
    expect(screen.getByTestId("submitted-card").closest("article")).toBe(
      screen.getByTestId("client-tool-file-approval").closest("article"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Upload selected files" }),
    );
    expect(finish).toHaveBeenCalledWith(new Set([file]));
  } finally {
    componentRegistry.HostCardCodeBlock = original;
    useClientToolFileApprovalStore.setState({ requests: [] });
  }
});

it("names the task of a pending file approval while the parent streams", () => {
  const taskChatId = "77777777-7777-7777-7777-777777777777";
  const running = {
    content_type: "tool_use",
    tool_call_id: "call-task",
    tool_name: "delegate_task",
    input: { task: "Search Jane's mail for the contract" },
    status: "in_progress",
    output: { child_run_id: taskChatId, delegate_chat_id: taskChatId },
  } as unknown as ContentPart;
  const file = new File(["local contents"], "contract.eml");
  useClientToolFileApprovalStore.setState({
    requests: [
      {
        id: 1000,
        files: [file],
        selected: new Set([file]),
        finish: vi.fn(),
        context: {
          chatId: taskChatId,
          messageId: "task-message",
          toolCallId: "task-call",
          hostGrant: {
            ownerChatId: "owner-chat",
            ownerMessageId: "owner-message",
            requestingChatId: taskChatId,
            requestingMessageId: "task-message",
          },
        },
      },
    ],
  });
  try {
    renderWithQueryClient(
      <MessageContent
        content={[running]}
        messageId="owner-message"
        isStreaming
      />,
    );
    expect(
      screen.getByTestId("client-tool-file-approval-task"),
    ).toHaveTextContent(
      "Requested by a task: Search Jane's mail for the contract",
    );
  } finally {
    useClientToolFileApprovalStore.setState({ requests: [] });
  }
});

it("shows a durable app wait in persisted history and hides a consumed marker", () => {
  const pending: ContentPart = {
    content_type: "client_tool_pending",
    attempt_id: "attempt",
    tool_call_id: "call",
    pending_tool_calls: [],
  };
  const view = renderWithTheme(<MessageContent content={[pending]} />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "waiting for a connected app",
  );
  view.unmount();
  renderWithTheme(
    <MessageContent
      content={[pending, { content_type: "text", text: "Finished" }]}
    />,
  );
  expect(screen.queryByRole("status")).toBeNull();
});

it("keeps a waiting call's notice beside the question its task asked", () => {
  const pending: ContentPart = {
    content_type: "client_tool_pending",
    attempt_id: "attempt",
    tool_call_id: "call",
    pending_tool_calls: [],
  };
  const view = renderWithQueryClient(
    <MessageContent
      messageId="message-1"
      content={[pending, childApprovalRequest()]}
    />,
  );
  expect(screen.getByText(/waiting for a connected app/)).toBeInTheDocument();
  expect(screen.getByTestId("approval-queue")).toBeInTheDocument();
  view.unmount();
  // An earlier call's marker, further up the row, is not a wait any more.
  renderWithQueryClient(
    <MessageContent
      messageId="message-1"
      content={[
        pending,
        { content_type: "text", text: "Next step." },
        childApprovalRequest(),
      ]}
    />,
  );
  expect(screen.queryByText(/waiting for a connected app/)).toBeNull();
});

it("says a decision behind the response's own waiting call lets only the task go on", () => {
  const pending: ContentPart = {
    content_type: "client_tool_pending",
    attempt_id: "attempt",
    tool_call_id: "call",
    pending_tool_calls: [],
  };
  const view = renderWithQueryClient(
    <MessageContent
      messageId="message-1"
      content={[pending, childApprovalRequest()]}
    />,
  );
  const queue = screen.getByTestId("approval-queue");
  expect(queue).toHaveTextContent(
    "The task goes on once you decide. The response continues when the connected app has finished.",
  );
  expect(queue).not.toHaveTextContent(
    "The response continues once you decide.",
  );
  view.unmount();
  // Without the waiting call in front, the decision lets the response go on.
  renderWithQueryClient(
    <MessageContent messageId="message-1" content={[childApprovalRequest()]} />,
  );
  expect(screen.getByTestId("approval-queue")).toHaveTextContent(
    "The response continues once you decide.",
  );
});

describe("a turn parked on a review in the Erato desktop app", () => {
  const pending: ContentPart = {
    content_type: "client_tool_pending",
    attempt_id: "attempt",
    tool_call_id: "call",
    pending_tool_calls: [],
  };
  const search: ContentPart = {
    content_type: "tool_use",
    tool_call_id: "call",
    tool_name: "search_sidecar_index",
    status: "in_progress",
    input: { query: "report" } as unknown as undefined,
  };
  const key = reviewLinkKey("message-1", "call");

  afterEach(() => {
    localStorage.clear();
    useSidecarReviewLinks.setState({ links: {} });
  });

  it("shows one item in the slot, in place of the plain line", () => {
    rememberReview(key, "handle-1");
    renderWithTheme(
      <MessageContent messageId="message-1" content={[search, pending]} />,
    );
    const item = screen.getByTestId("sidecar-review-item");
    expect(item).toHaveTextContent("Waiting for your review");
    expect(item).toHaveTextContent("Search local emails and files");
    expect(item).toHaveTextContent("one hour");
    expect(screen.getByTestId("sidecar-review-open")).toBeInTheDocument();
    // The item announces itself in place of the plain line's status.
    expect(screen.getByRole("status")).toHaveTextContent(
      "Waiting for your review in the Erato desktop app",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent(
      "waiting for a connected app",
    );
  });

  it("sits in the approval card shell, as the other approval items do", () => {
    rememberReview(key, "handle-1");
    renderWithTheme(
      <MessageContent messageId="message-1" content={[search, pending]} />,
    );
    const card = screen.getByTestId("sidecar-review-card");
    const item = screen.getByTestId("sidecar-review-item");
    expect(card).toContainElement(item);
    expect(card).toHaveClass(...APPROVAL_CARD_SHELL_CLASS.split(" "));
    // One shell, the card's: the item draws none of its own.
    expect(item).not.toHaveClass("bg-theme-bg-secondary");
    expect(item).not.toHaveClass("border");
  });

  it("says a review ended and offers to ask again", () => {
    markReviewEnded(key);
    renderWithTheme(
      <MessageContent messageId="message-1" content={[search, pending]} />,
    );
    expect(screen.getByTestId("sidecar-review-item")).toHaveTextContent(
      "This review has ended",
    );
    expect(screen.getByTestId("sidecar-review-ask-again")).toBeInTheDocument();
  });

  it("says a task's review ended in the task's own chat, with nothing to ask again", () => {
    // The task's row still ends in the marker while its continuation runs,
    // or for good once that continuation failed.
    rememberReview(key, "handle-1", ["chat", "parent-chat"], { task: true });
    markTaskReviewEnded(key);
    renderWithTheme(
      <MessageContent messageId="message-1" content={[search, pending]} />,
    );
    const item = screen.getByTestId("sidecar-review-item");
    expect(item).toHaveAttribute("data-review-state", "ended");
    expect(item).toHaveTextContent("This review has ended");
    expect(item).toHaveTextContent(
      "Nothing was shared. The task goes on without this result.",
    );
    expect(screen.queryByTestId("sidecar-review-ask-again")).toBeNull();
    expect(screen.queryByTestId("sidecar-review-open")).toBeNull();
  });

  it("says on the call's step that its review ended, as the item does", () => {
    markReviewEnded(key);
    renderWithTheme(
      <MessageContent messageId="message-1" content={[search, pending]} />,
    );
    const step = screen.getByTestId("tool-call-item");
    expect(step).toHaveTextContent("This review has ended");
    expect(step).not.toHaveTextContent("Review in the Erato desktop app");
    // The call waits for the user to ask again, not for an app.
    expect(step).not.toHaveTextContent(
      "Waiting for a connected app on this device",
    );
    expect(step).not.toHaveTextContent("Interrupted");
    expect(screen.queryByText("Done")).toBeNull();
  });

  it("names the review on the call's step again once the user asked again", () => {
    markReviewEnded(key);
    askForReviewAgain(key);
    renderWithTheme(
      <MessageContent messageId="message-1" content={[search, pending]} />,
    );
    const step = screen.getByTestId("tool-call-item");
    expect(step).toHaveTextContent("Review in the Erato desktop app");
    expect(step).not.toHaveTextContent("This review has ended");
  });

  it("takes the call from the message's own last marker, never an earlier one", () => {
    rememberReview(key, "handle-1");
    rememberReview(reviewLinkKey("message-1", "next"), "handle-2");
    const next: ContentPart = {
      ...pending,
      attempt_id: "next-attempt",
      tool_call_id: "next",
    };
    renderWithTheme(
      <MessageContent messageId="message-1" content={[pending, next]} />,
    );
    // One item, and the earlier marker's link is not offered.
    expect(screen.getAllByTestId("sidecar-review-item")).toHaveLength(1);
  });

  it("says one of the chat's calls is in review when the row still names a finished call", () => {
    const reviewEnded = markAwaitingReview("chat");
    try {
      renderWithQueryClient(
        <ChatContextProviders value={testChatValue({ currentChatId: "chat" })}>
          <MessageContent messageId="message-1" content={[pending]} />
        </ChatContextProviders>,
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        "Ready for review in the Erato desktop app",
      );
      expect(screen.queryByTestId("sidecar-review-open")).toBeNull();
    } finally {
      reviewEnded();
    }
  });

  it("keeps the generic text for any other parked call, without saying task", () => {
    renderWithTheme(
      <MessageContent messageId="message-1" content={[pending]} />,
    );
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("waiting for a connected app");
    expect(notice).not.toHaveTextContent("task");
    expect(screen.queryByTestId("sidecar-review-item")).toBeNull();
  });

  it("shows the call's step waiting for its review, neither done nor interrupted", () => {
    rememberReview(key, "handle-1");
    renderWithTheme(
      <MessageContent messageId="message-1" content={[search, pending]} />,
    );
    const step = screen.getByTestId("tool-call-item");
    expect(step).toHaveTextContent("Review in the Erato desktop app");
    expect(step).not.toHaveTextContent("Interrupted");
    expect(screen.queryByText("Done")).toBeNull();
  });

  it("shows any other parked call's step waiting for a connected app", () => {
    renderWithTheme(
      <MessageContent messageId="message-1" content={[search, pending]} />,
    );
    const step = screen.getByTestId("tool-call-item");
    expect(step).toHaveTextContent(
      "Waiting for a connected app on this device",
    );
    expect(step).not.toHaveTextContent("Review in the Erato desktop app");
    expect(step).not.toHaveTextContent("Interrupted");
  });

  it("ends the step on done once the call returned and the turn went on", () => {
    rememberReview(key, "handle-1");
    renderWithTheme(
      <MessageContent
        messageId="message-1"
        content={[
          { ...search, status: "success" },
          pending,
          { content_type: "text", text: "Found the report." },
        ]}
      />,
    );
    const step = screen.getByTestId("tool-call-item");
    expect(step).not.toHaveTextContent("Review in the Erato desktop app");
    expect(step).not.toHaveTextContent("Interrupted");
    expect(screen.getByText("Done")).toBeInTheDocument();
  });

  it("keeps Interrupted for an unfinished call the row no longer waits on", () => {
    renderWithTheme(
      <MessageContent
        messageId="message-1"
        content={[search, pending, { content_type: "text", text: "Stopped." }]}
      />,
    );
    expect(screen.getByTestId("tool-call-item")).toHaveTextContent(
      "Interrupted",
    );
  });
});

describe("a task's own waiting call, in the task's chat (ERMAIN-1165)", () => {
  const pending: ContentPart = {
    content_type: "client_tool_pending",
    attempt_id: "task-attempt",
    tool_call_id: "call",
    pending_tool_calls: [],
  };
  const taskChat: Partial<ChatDetail> = {
    provenance_kind: "delegation",
    can_edit: true,
  };
  const renderInChat = (detail: Partial<ChatDetail>, readOnly = false) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    });
    queryClient.setQueryData(
      chatDetailQuery({ pathParams: { chatId: "task-chat" } }).queryKey,
      { id: "task-chat", ...detail },
    );
    return renderWithTheme(
      <QueryClientProvider client={queryClient}>
        <ChatContextProviders
          value={testChatValue({
            currentChatId: "task-chat",
            refetchMessages: async () => undefined,
          })}
        >
          <MessageContent
            messageId="task-message"
            content={[pending]}
            readOnly={readOnly}
          />
        </ChatContextProviders>
      </QueryClientProvider>,
    );
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("can stop the wait beside the notice, for the call's own attempt", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    renderInChat(taskChat);

    const notice = screen.getByText(/waiting for a connected app/);
    const button = screen.getByRole("button", { name: "Stop waiting" });
    button.focus();
    fireEvent.click(button);

    expect(
      await screen.findByText(
        "You stopped waiting. The task answers without this result.",
      ),
    ).toBe(screen.getByTestId("stop-waiting-status"));
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "/api/v1beta/me/client-operations/task-attempt/cancel",
    );
    // The button that had focus is gone: the notice it stood beside has it.
    expect(
      screen.queryByRole("button", { name: "Stop waiting" }),
    ).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toContainElement(notice);
  });

  it("says the wait had already ended, and keeps the stop away for it", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("Operation already settled", { status: 409 }),
        ),
    );
    renderInChat(taskChat);

    const button = screen.getByRole("button", { name: "Stop waiting" });
    button.focus();
    fireEvent.click(button);

    expect(await screen.findByText("This wait has already ended.")).toBe(
      screen.getByTestId("stop-waiting-status"),
    );
    expect(
      screen.queryByRole("button", { name: "Stop waiting" }),
    ).not.toBeInTheDocument();
    expect(document.activeElement).toContainElement(
      screen.getByText(/waiting for a connected app/),
    );
  });

  it.each([
    ["the user's own chat", { can_edit: true }],
    [
      "a task chat the user took over",
      { ...taskChat, adopted_at: "2026-11-10T10:00:00Z" },
    ],
    [
      "an archived task chat",
      { ...taskChat, archived_at: "2026-11-10T10:00:00Z" },
    ],
    ["a task chat the viewer cannot edit", { ...taskChat, can_edit: false }],
  ])("offers no stop in %s", (_name, detail: Partial<ChatDetail>) => {
    renderInChat(detail);
    expect(screen.getByText(/waiting for a connected app/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop waiting" })).toBeNull();
  });

  it("offers no stop in a read-only view", () => {
    renderInChat(taskChat, true);
    expect(screen.queryByRole("button", { name: "Stop waiting" })).toBeNull();
  });
});

it("offers persisted speech as a compact replay button that shows its length", () => {
  renderWithTheme(
    <MessageContent
      content={[
        {
          content_type: "audio_file_pointer",
          file_upload_id: "saved-speech",
          download_url: "https://storage.example/speech.wav",
        },
      ]}
    />,
  );
  const button = screen.getByRole("button", { name: "Replay audio response" });
  const audio = document.querySelector("audio");
  expect(audio).toHaveAttribute("src", "https://storage.example/speech.wav");
  expect(audio).toHaveAttribute("preload", "metadata");
  expect(audio).not.toHaveAttribute("controls");
  expect(audio).not.toHaveAttribute("autoplay");
  Object.defineProperty(audio, "duration", { value: 72.4 });
  fireEvent.loadedMetadata(audio!);
  expect(button).toHaveTextContent("1:12");
  expect(button).toHaveAccessibleName("Replay audio response, 1:12");
});

it("says when a stored recording cannot be played", async () => {
  renderWithTheme(
    <MessageContent
      content={[
        {
          content_type: "audio_file_pointer",
          file_upload_id: "expired-speech",
          download_url: "https://storage.example/expired.wav",
        },
        { content_type: "audio_file_pointer", file_upload_id: "no-url" },
      ]}
    />,
  );
  const [expired, missing] = screen.getAllByTestId("spoken-reply-replay");
  expect(missing).toBeDisabled();
  expect(
    screen.getByText("The recording is not available."),
  ).toBeInTheDocument();

  const audio = document.querySelector("audio")!;
  audio.play = vi.fn(() => Promise.reject(new Error("403")));
  fireEvent.click(expired);
  expect(
    await screen.findByText(
      "The recording could not be played. Reload the chat to try again.",
    ),
  ).toBeInTheDocument();
});

describe("a replay while the app shell's voice audio has the conversation", () => {
  let answer: (value: unknown) => void = () => {};
  const recording = () =>
    renderWithTheme(
      <MessageContent
        content={[
          {
            content_type: "audio_file_pointer",
            file_upload_id: "saved-speech",
            download_url: "https://storage.example/speech.wav",
          },
        ]}
      />,
    );
  beforeEach(() => {
    installHostShell(
      { voiceAudio: 1 },
      shellAnswers({
        "voiceAudio.open": () => new Promise((resolve) => (answer = resolve)),
        "voiceAudio.close": null,
      }),
    );
  });
  afterEach(async () => {
    closeShellVoiceAudio();
    answer({});
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    removeHostShell();
  });

  it("waits from the moment the shell's audio starts to open until it closes", async () => {
    recording();
    const button = screen.getByTestId("spoken-reply-replay");
    expect(button).toBeEnabled();

    act(() => {
      void openShellVoiceAudio({ bufferMs: 400, maxWaitMs: 350 });
    });
    expect(button).toBeDisabled();
    await act(async () => answer({}));
    expect(button).toBeDisabled();
    act(() => closeShellVoiceAudio());
    expect(button).toBeEnabled();
  });

  it("stops a replay that is playing when the shell's audio opens", () => {
    recording();
    const audio = document.querySelector("audio")!;
    audio.pause = vi.fn();
    fireEvent.play(audio);

    act(() => {
      void openShellVoiceAudio({ bufferMs: 400, maxWaitMs: 350 });
    });
    expect(audio.pause).toHaveBeenCalledOnce();
  });
});

describe("a reply spoken in conversation mode", () => {
  const reply: ContentPart[] = [
    { content_type: "spoken", text: "Morgen um zwei." },
    { content_type: "text", text: "Der Termin ist **morgen um 14:00**." },
  ];

  it("shows what is spoken apart from the written answer while it streams", () => {
    renderWithTheme(<MessageContent content={reply} isStreaming />);
    expect(screen.getByTestId("spoken-reply-live")).toHaveTextContent(
      "Spoken: Morgen um zwei.",
    );
    expect(screen.getByText("morgen um 14:00")).toBeInTheDocument();
  });

  it("shows nothing of the voice unless the user's setting asks for it", () => {
    voiceTraces.shown = false;
    renderWithTheme(
      <MessageContent
        content={[
          ...reply,
          {
            content_type: "audio_file_pointer",
            file_upload_id: "saved-speech",
            download_url: "https://storage.example/speech.wav",
          },
        ]}
      />,
    );
    voiceTraces.shown = true;
    expect(screen.queryByTestId("spoken-reply")).toBeNull();
    expect(screen.queryByText(/Spoken/)).toBeNull();
    expect(document.querySelector("audio")).toBeNull();
    expect(screen.getByText("morgen um 14:00")).toBeInTheDocument();
  });

  it("folds the spoken text without a replay where no recording was kept", () => {
    renderWithTheme(<MessageContent content={reply} />);
    expect(screen.getByTestId("spoken-reply")).toHaveTextContent(
      "Spoken: Morgen um zwei.",
    );
    expect(screen.queryByLabelText("Replay audio response")).toBeNull();
  });

  it("folds the spoken text as the caption of the replay", () => {
    renderWithTheme(
      <MessageContent
        content={[
          ...reply,
          {
            content_type: "audio_file_pointer",
            file_upload_id: "saved-speech",
            download_url: "https://storage.example/speech.wav",
          },
        ]}
      />,
    );
    const audio = screen.getByLabelText("Replay audio response");
    const caption = document.getElementById(
      audio.getAttribute("aria-describedby") ?? "",
    );
    expect(caption).toHaveTextContent("Morgen um zwei.");
    expect(screen.getAllByLabelText("Replay audio response")).toHaveLength(1);
    expect(screen.getByText("morgen um 14:00")).toBeInTheDocument();
  });
});

describe("reminders scheduled from the chat", () => {
  const createReminder = (status: "success" | "error"): ContentPart =>
    ({
      content_type: "tool_use",
      tool_call_id: "call-reminder",
      tool_name: "create_reminder",
      input: { name: "Follow up on the offer" },
      status,
      output:
        status === "success"
          ? {
              status: "created",
              reminder: { id: "item-1" },
              confirmation: {
                item_id: "item-1",
                language: "en",
                heading: "Reminder scheduled",
                name: "Follow up on the offer",
                when: "Friday, 13 Nov, 10:00",
                repeats: null,
                delivery: "Delivered via Teams chat",
                cancel_label: "Cancel",
                open_scheduled_label: "Open in Scheduled",
                scheduled_path: "/scheduled",
              },
            }
          : { status: "refused", code: "limit_reached" },
    }) as unknown as ContentPart;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the confirmation card below the call, outside the folded trace", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        createdAt="2026-11-08T12:00:00Z"
        updatedAt="2026-11-08T12:00:04Z"
        content={[
          createReminder("success"),
          ...textContent("Your reminder is set."),
        ]}
      />,
    );

    const pill = screen.getByRole("button", { name: /^1 tool step 4s$/ });
    expect(pill).toHaveAttribute("aria-expanded", "false");
    const card = screen.getByTestId("reminder-confirmation");
    expect(card).toHaveTextContent("Follow up on the offer");
    expect(card).toHaveTextContent("Friday, 13 Nov, 10:00");
    expect(
      pill.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      card.compareDocumentPosition(screen.getByText("Your reminder is set.")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows a shared chat's card without the owner's live state", () => {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        readOnly
        content={[createReminder("success")]}
      />,
    );

    expect(screen.getByTestId("reminder-confirmation")).toHaveTextContent(
      "Follow up on the offer",
    );
    expect(
      screen.queryByTestId("reminder-confirmation-cancel"),
    ).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows no card for a refused reminder", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          createReminder("error"),
          ...textContent("You have ten already."),
        ]}
      />,
    );

    expect(
      screen.queryByTestId("reminder-confirmation"),
    ).not.toBeInTheDocument();
  });
});

describe("the documents a tool call returned", () => {
  const draft: FileUploadItem = {
    id: "8a1f0c2e-5b7d-4e19-9c3a-6d2e4f1b7a90",
    filename: "draft.pptx",
    download_url: "https://files.example.com/downloads/draft.pptx",
    file_contents_unavailable_missing_permissions: false,
    is_sharepoint_file: false,
    file_capability: FileTypeUtil.createMockFileCapability("draft.pptx"),
  };
  const final: FileUploadItem = {
    ...draft,
    id: "3c9e7b1d-2f4a-4d68-8e0b-5a7c9d1e3f24",
    filename: "final.pptx",
  };
  const renderCall = (id: string, file: FileUploadItem): ContentPart[] => [
    {
      content_type: "tool_use",
      tool_call_id: id,
      tool_name: "render",
      status: "success",
      input: {},
      output: { files: [{ fileReference: `erato-file://${file.id}` }] },
    } as unknown as ContentPart,
    { content_type: "text_file_pointer", file_upload_id: file.id },
  ];

  it("lists them in the call's details, where an earlier version opens in the preview", () => {
    const onFileLinkPreview = vi.fn();
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          ...renderCall("first", draft),
          ...renderCall("second", final),
          ...textContent("Here is the deck."),
        ]}
        filesById={{ [draft.id]: draft, [final.id]: final }}
        onFileLinkPreview={onFileLinkPreview}
      />,
    );

    const [first, second] = screen.getAllByTestId("tool-call-files");
    expect(first).toHaveTextContent("draft.pptx");
    expect(first).not.toHaveTextContent("final.pptx");
    expect(second).toHaveTextContent("final.pptx");

    fireEvent.click(screen.getByRole("button", { name: /draft\.pptx/ }));
    expect(onFileLinkPreview).toHaveBeenCalledWith(
      expect.objectContaining({ id: draft.id }),
    );
  });

  it("lists a client tool's fetched files above its on-device steps", () => {
    const toolCallId = "sidecar-call";
    recordSidecarLocalTrace(toolCallId, {
      steps: [{ sequence: 0, id: "buildIndex", status: "ok" }],
    });
    try {
      renderWithQueryClient(
        <MessageContent
          messageId="message-1"
          content={[
            {
              content_type: "tool_use",
              tool_call_id: toolCallId,
              tool_name: "search_sidecar_mailbox",
              status: "success",
              input: {},
              output: { files: [{ fileId: draft.id }] },
            } as unknown as ContentPart,
            { content_type: "text_file_pointer", file_upload_id: draft.id },
            ...textContent("Found it."),
          ]}
          filesById={{ [draft.id]: draft }}
        />,
      );

      expect(screen.getByTestId("sidecar-trace")).toBeInTheDocument();
      expect(screen.getByTestId("tool-call-files")).toHaveTextContent(
        "draft.pptx",
      );
    } finally {
      clearSidecarLocalTrace(toolCallId);
    }
  });
});

describe("one trace per visible boundary", () => {
  const settled = (id: string, overrides: Record<string, unknown> = {}) =>
    ({
      ...(toolUseContent({}) as unknown as Record<string, unknown>),
      tool_call_id: id,
      ...overrides,
    }) as unknown as ContentPart;
  const request = (id: string): ContentPart =>
    ({
      content_type: "tool_approval_request",
      kind: "mcp_tool",
      tool_call_id: id,
      tool_name: "create_record",
      mcp_server_id: "records",
      input: {},
      annotations: {
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
        readOnlyHint: false,
      },
      preset: "",
      allow_always: false,
      requested_at: "2026-12-01T00:00:00Z",
      approvals: [],
    }) as unknown as ContentPart;
  const allowed = (id: string): ContentPart =>
    ({
      content_type: "tool_approval",
      tool_call_id: id,
      always_allow: false,
      approved_at: "2026-12-01T00:00:01Z",
    }) as unknown as ContentPart;
  const summaries = () => screen.queryAllByTestId("trace-summary");

  it("keeps one trace across a settled approval", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          settled("a"),
          request("b"),
          allowed("b"),
          settled("b", { tool_name: "create_record" }),
          ...textContent("Done."),
        ]}
      />,
    );

    expect(summaries()).toHaveLength(1);
    expect(summaries()[0].closest("button")).toHaveAccessibleName(
      /^2 tool steps/,
    );
  });

  it("ends the trace at an open approval, which shows its card", () => {
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        isStreaming
        content={[settled("a"), request("b")]}
      />,
    );

    expect(
      screen.getAllByRole("button", { name: "Allow once" }).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByTestId("tool-call-item")).toHaveLength(1);
  });

  it("keeps a call's reminder card between its stretch and the next", () => {
    const reminder = settled("r", {
      tool_name: "create_reminder",
      output: {
        status: "created",
        confirmation: {
          item_id: "item-1",
          language: "en",
          heading: "Reminder scheduled",
          name: "Follow up",
          when: "Friday, 13 Nov, 10:00",
          repeats: null,
          delivery: "Delivered via Teams chat",
          cancel_label: "Cancel",
          open_scheduled_label: "Open in Scheduled",
          scheduled_path: "/scheduled",
        },
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    renderWithQueryClient(
      <MessageContent
        messageId="message-1"
        content={[
          reminder,
          request("b"),
          allowed("b"),
          settled("b"),
          ...textContent("Done."),
        ]}
      />,
    );
    vi.unstubAllGlobals();

    const [first, second] = summaries();
    const card = screen.getByTestId("reminder-confirmation");
    expect(
      first.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      card.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("does not split the trace at an image the answer shows itself", () => {
    renderWithTheme(
      <MessageContent
        content={[
          settled("a"),
          imagePointerContent("file_img"),
          settled("b"),
          ...textContent("![Chart](erato-file://file_img)"),
        ]}
      />,
    );

    expect(summaries()).toHaveLength(1);
  });

  it("joins around an image the answer shows only once the answer is done", () => {
    localStorage.setItem("activity-while-responding", '"compact"');
    const client = new QueryClient();
    const view = (content: ContentPart[], isStreaming: boolean) => (
      <I18nProvider i18n={i18n}>
        <ThemeProvider enableCustomTheme={false}>
          <QueryClientProvider client={client}>
            <StaticFeatureConfigProvider>
              <MessageContent
                messageId="message-1"
                content={content}
                isStreaming={isStreaming}
              />
            </StaticFeatureConfigProvider>
          </QueryClientProvider>
        </ThemeProvider>
      </I18nProvider>
    );
    const work = [settled("a"), imagePointerContent("file_img"), settled("b")];
    const shown = [
      ...work,
      ...textContent("Here is the chart. ![Chart](erato-file://file_img)"),
    ];
    const { rerender } = render(
      view([...work, ...textContent("Here is the chart.")], true),
    );
    expect(summaries()).toHaveLength(2);

    rerender(view(shown, true));
    expect(summaries()).toHaveLength(2);

    rerender(view(shown, false));
    expect(summaries()).toHaveLength(1);
    localStorage.clear();
  });

  it("does not split the trace at a later spoken part", () => {
    renderWithTheme(
      <MessageContent
        content={[
          { content_type: "spoken", text: "Looking it up." },
          settled("a"),
          { content_type: "spoken", text: "Still looking." },
          settled("b"),
          ...textContent("Found it."),
        ]}
      />,
    );

    expect(summaries()).toHaveLength(1);
  });

  it("keeps the trace mounted while a settled approval and its call stream in", () => {
    localStorage.setItem("activity-while-responding", '"compact"');
    const client = new QueryClient();
    const view = (content: ContentPart[]) => (
      <I18nProvider i18n={i18n}>
        <ThemeProvider enableCustomTheme={false}>
          <QueryClientProvider client={client}>
            <StaticFeatureConfigProvider>
              <MessageContent
                messageId="message-1"
                content={content}
                isStreaming
              />
            </StaticFeatureConfigProvider>
          </QueryClientProvider>
        </ThemeProvider>
      </I18nProvider>
    );
    const { rerender } = render(view([settled("z"), settled("a")]));
    const header = screen.getAllByRole("button")[0];

    rerender(view([settled("z"), settled("a"), request("b"), allowed("b")]));
    rerender(
      view([
        settled("z"),
        settled("a"),
        request("b"),
        allowed("b"),
        settled("b", { status: "in_progress" }),
      ]),
    );
    expect(screen.getAllByRole("button")[0]).toBe(header);

    // The seeded decision and its call look the same until the run goes on,
    // so the card stays until then and the stretches join after it.
    rerender(
      view([
        settled("z"),
        settled("a"),
        request("b"),
        allowed("b"),
        settled("b"),
        settled("c", { status: "in_progress" }),
      ]),
    );
    expect(screen.getAllByRole("button")[0]).toBe(header);
    expect(header).toHaveAccessibleName("Search…");
    localStorage.clear();
  });
});
