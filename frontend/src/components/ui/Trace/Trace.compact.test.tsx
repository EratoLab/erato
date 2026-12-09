import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { ToolCallFilesContext } from "@/components/ui/ToolCall/ToolCallFiles";
import { messages as enMessages } from "@/locales/en/messages.json";

import { Trace } from "./Trace";

import type { ToolDecision } from "./Trace";
import type {
  ContentPart,
  FileUploadItem,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Messages } from "@lingui/core";

beforeAll(() => {
  i18n.load("en", enMessages as unknown as Messages);
  i18n.activate("en");
});

afterEach(() => {
  localStorage.clear();
  // `load` merges into the catalog, so the added entry is blanked again.
  i18n.load("en", { "client_tools.namespaces.desktop.display_name": "" });
});

vi.mock("@/providers/FeatureConfigProvider", () => ({
  useTraceFeature: () => ({ maskReasoningText: false }),
}));

type ToolCall = Extract<ContentPart, { content_type: "tool_use" }>;

const call = (id: string, overrides: Record<string, unknown> = {}): ToolCall =>
  ({
    content_type: "tool_use",
    status: "success",
    tool_call_id: id,
    tool_name: "get_note",
    input: { id },
    output: { ok: true },
    progress_message: null,
    started_at: null,
    ended_at: null,
    ...overrides,
  }) as unknown as ToolCall;

const READ = {
  title: "get_note",
  description_truncated: false,
  server_name: "Notes",
  read_only: true,
};

const read = (id: string, display: Record<string, unknown> = {}) =>
  call(id, { display: { ...READ, ...display } });

/** A labelled call whose line names the page it touched. */
const labelled = (
  id: string,
  name: string,
  overrides: Record<string, unknown> = {},
) =>
  call(id, {
    input: { page_id: `page-${name}` },
    display: {
      ...READ,
      label: {
        action: "update",
        object_kind: "page",
        source: "rules",
        items: [
          {
            id: {
              pointer: "/page_id",
              values: [
                { path: "/page_id", text: `page-${name}`, resolved: name },
              ],
            },
          },
        ],
      },
    },
    ...overrides,
  });

const reasoning = (text: string): ContentPart => ({
  content_type: "reasoning",
  text,
});

const files = (ids: string[]): Record<string, FileUploadItem> =>
  Object.fromEntries(
    ids.map((id) => [
      id,
      {
        id,
        filename: `${id}.md`,
        download_url: `https://files.example/${id}`,
        file_capability: {} as FileUploadItem["file_capability"],
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
      },
    ]),
  );

const renderTrace = (
  parts: ContentPart[],
  {
    isStreaming = false,
    hasLaterContent = false,
    durationMs = null,
    toolDecisions,
    byCall = new Map<string, string[]>(),
  }: {
    isStreaming?: boolean;
    hasLaterContent?: boolean;
    durationMs?: number | null;
    toolDecisions?: Record<string, ToolDecision>;
    byCall?: Map<string, string[]>;
  } = {},
) =>
  render(
    <ThemeProvider enableCustomTheme={false}>
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider i18n={i18n}>
          <ToolCallFilesContext.Provider
            value={{ byCall, filesById: files([...byCall.values()].flat()) }}
          >
            <Trace
              parts={parts as Parameters<typeof Trace>[0]["parts"]}
              isStreaming={isStreaming}
              hasLaterContent={hasLaterContent}
              renderMarkdown={(text) => <span>{text}</span>}
              durationMs={durationMs}
              toolDecisions={toolDecisions}
            />
          </ToolCallFilesContext.Provider>
        </I18nProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );

const header = () => screen.getAllByRole("button")[0];

describe("Trace — repeated reads", () => {
  it("merges a finished run of reads into one row named like its reads", () => {
    renderTrace(Array.from({ length: 14 }, (_, index) => read(`r${index}`)));

    const row = screen.getByTestId("trace-repeated-step");
    expect(row).toHaveTextContent("Get note");
    expect(row).toHaveTextContent("×14");
    expect(row).toHaveTextContent("14 calls");
    expect(within(row).getAllByTestId("tool-call-item")).toHaveLength(14);
  });

  it("titles a merged run of labelled reads by their shared line", () => {
    renderTrace([labelled("a", "Alpha"), labelled("b", "Alpha")]);

    const row = screen.getByTestId("trace-repeated-step");
    const [first] = within(row).getAllByTestId("tool-call-gist-line");
    expect(first.textContent).not.toBe("");
    expect(row.textContent.startsWith(first.textContent)).toBe(true);
  });

  it("merges reads that returned files and keeps each call's files in the row", () => {
    const reads = ["a", "b", "c"].map((id) =>
      call(id, {
        display: { ...READ },
        output: { files: [{ fileId: `file-${id}` }] },
      }),
    );
    renderTrace(reads, {
      byCall: new Map(["a", "b", "c"].map((id) => [id, [`file-${id}`]])),
    });

    const row = screen.getByTestId("trace-repeated-step");
    expect(row).toHaveTextContent("×3");
    const items = within(row).getAllByTestId("tool-call-item");
    expect(items).toHaveLength(3);
    items.forEach((item, index) => {
      expect(within(item).getByTestId("tool-call-files")).toHaveTextContent(
        `file-${"abc"[index]}.md`,
      );
    });
  });

  it("merges a client tool's reads only when its config marks it read-only", () => {
    const device = (id: string, readOnly: boolean) =>
      call(id, {
        tool_name: "get_device_document",
        display: {
          title: "get_device_document",
          description_truncated: false,
          client_namespace: "desktop",
          ...(readOnly ? { read_only: true } : {}),
        },
      });

    const { unmount } = renderTrace(["a", "b"].map((id) => device(id, false)));
    expect(screen.queryByTestId("trace-repeated-step")).toBeNull();
    unmount();

    renderTrace(["a", "b"].map((id) => device(id, true)));
    expect(screen.getByTestId("trace-repeated-step")).toHaveTextContent("×2");
  });

  it("keeps a read with on-device steps in its own row", () => {
    const search = (id: string) =>
      call(id, {
        tool_name: "search_sidecar_mailbox",
        display: {
          title: "search_sidecar_mailbox",
          description_truncated: false,
          client_namespace: "desktop",
          read_only: true,
        },
      });

    renderTrace([search("a"), search("b")]);

    expect(screen.queryByTestId("trace-repeated-step")).toBeNull();
  });

  it.each([
    [
      "a decision",
      [read("a"), read("b"), read("c")],
      { b: { status: "approved", alwaysAllow: false } as ToolDecision },
    ],
    [
      "a result link",
      [
        read("a"),
        call("b", {
          display: { ...READ },
          result_details: {
            links: [{ uri: "https://notes.example/b" }],
          },
        }),
        read("c"),
      ],
      undefined,
    ],
  ])("never merges across %s", (_case, parts, toolDecisions) => {
    renderTrace(parts, { toolDecisions });

    expect(screen.queryByTestId("trace-repeated-step")).toBeNull();
    expect(screen.getAllByTestId("tool-call-item")).toHaveLength(3);
  });

  it("keeps reads with different lines apart", () => {
    renderTrace([labelled("a", "Alpha"), labelled("b", "Beta")]);

    expect(screen.queryByTestId("trace-repeated-step")).toBeNull();
  });

  it("never merges failed reads or writes", () => {
    renderTrace([
      call("a", {
        status: "error",
        display: { ...READ },
      }),
      call("b", {
        status: "error",
        display: { ...READ },
      }),
      call("c", {
        display: { ...READ, read_only: undefined },
      }),
      call("d", {
        display: { ...READ, read_only: undefined },
      }),
    ]);

    expect(screen.queryByTestId("trace-repeated-step")).toBeNull();
    expect(screen.getAllByTestId("tool-call-item")).toHaveLength(4);
  });

  it("keeps one row per read while the message streams", () => {
    renderTrace([read("a"), read("b"), read("c")], { isStreaming: true });

    expect(screen.queryByTestId("trace-repeated-step")).toBeNull();
    expect(screen.getAllByTestId("tool-call-item")).toHaveLength(3);
  });
});

describe("Trace — summary of a finished stretch", () => {
  it("counts the steps per source, the thinking, the steps and the time", () => {
    renderTrace(
      [
        reasoning("Looking"),
        call("a", {
          display: { ...READ, read_only: false },
        }),
        call("b", {
          tool_name: "list_notes",
          display: { ...READ, title: "list_notes" },
        }),
        call("c", {
          tool_name: "get_sidecar_document",
          display: {
            title: "get_sidecar_document",
            description_truncated: false,
            client_namespace: "desktop",
          },
        }),
      ],
      { durationMs: 6_000 },
    );

    expect(header()).toHaveAccessibleName(
      "Notes: 2 steps Erato Desktop: 1 step 1 thinking step 4 steps 6s",
    );
  });

  it("names a client tool's source by the name content gives its namespace", () => {
    i18n.load("en", {
      "client_tools.namespaces.desktop.display_name": "Desktop app",
    });
    renderTrace([
      call("c", {
        display: {
          title: "get_sidecar_document",
          description_truncated: false,
          client_namespace: "desktop",
        },
      }),
    ]);

    expect(header()).toHaveAccessibleName(/^Desktop app: 1 step/);
  });

  it("counts a call without a known source under a nameless counter", () => {
    renderTrace([call("old", { tool_name: "get_sidecar_document" })]);

    expect(header()).toHaveAccessibleName(/^1 tool step$/);
  });

  it("counts a failed call, but not a denied one", () => {
    const failed = call("a", {
      status: "error",
      display: { ...READ },
    });
    const denied = call("b", {
      status: "error",
      display: { ...READ },
    });
    renderTrace([failed, denied], {
      toolDecisions: {
        b: { status: "denied", neverAllow: false, withdrawn: false },
      },
    });

    expect(header()).toHaveAccessibleName(/2 steps 1 failed$/);
    expect(screen.getByText("1 failed")).toHaveClass("text-theme-error-fg");
  });

  it("keeps Thought for a stretch with only reasoning", () => {
    renderTrace([reasoning("Looking")], { durationMs: 23_000 });

    expect(header()).toHaveAccessibleName("Thought for 23s");
  });

  it("keeps the line to one row: the sources clip, the totals stay", () => {
    renderTrace(
      [
        reasoning("Looking"),
        read("a", { server_name: "N".repeat(200) }),
        read("b", { server_name: "Records" }),
        call("c", { status: "error", display: { ...READ } }),
      ],
      { durationMs: 6_000 },
    );

    const summary = screen.getByTestId("trace-summary");
    expect(summary).toHaveClass("whitespace-nowrap");
    const [sources, totals] = [...summary.children];
    expect(sources).toHaveClass("truncate", "min-w-0");
    expect(sources).toHaveTextContent("Records");
    expect(totals).toHaveClass("shrink-0");
    expect(totals).toHaveTextContent(/4 steps\s*·\s*6s\s*·\s*1 failed$/);
  });

  it("leaves out the total when one counter already says it", () => {
    renderTrace([read("a"), read("b", { tool_name: "list_notes" })], {
      durationMs: 6_000,
    });

    expect(header()).toHaveAccessibleName("Notes: 2 steps 6s");
  });
});

describe("Trace — summary of a writing step", () => {
  it("counts the thinking, reads and part calls the writing step holds", () => {
    const own = (
      id: string,
      name: string,
      output: Record<string, unknown>,
      status = "success",
    ) =>
      call(id, {
        tool_name: name,
        status,
        output,
        display: {
          title: name,
          description_truncated: false,
          client_namespace: "word",
        },
      });
    const PART = { tries_remaining: 2, calls_remaining: 30 };

    renderTrace(
      [
        reasoning("Reading"),
        own("r1", "read_document_blocks", { status: "success", result: {} }),
        reasoning("Planning"),
        own("r2", "read_comments", { status: "error" }, "error"),
        own("p", "plan_document_sections", {
          status: "success",
          result: {},
          part: PART,
        }),
        own("f", "submit_document_plan", {
          status: "success",
          result: {},
          submission: { status: "accepted", attempts_remaining: 4 },
          submission_outcome: {
            status: "accepted",
            attempts_used: 1,
            max_attempts: 5,
          },
        }),
      ],
      { durationMs: 9_000 },
    );

    expect(screen.getByTestId("trace-submission-step")).toBeInTheDocument();
    expect(header()).toHaveAccessibleName(
      "Word: 4 steps 2 thinking steps 6 steps 9s 1 failed",
    );
  });
});

describe("Trace — live header in compact mode", () => {
  const compact = () =>
    localStorage.setItem("activity-while-responding", '"compact"');
  const done = call("done", { tool_name: "get_account_info" });

  it("names the running step and shows its progress without announcing it", () => {
    compact();
    const running = (progress: string) =>
      call("a", {
        status: "in_progress",
        tool_name: "get_sidecar_document",
        progress_message: progress,
      });
    const { rerender } = renderTrace([done, running("Reading page 1")], {
      isStreaming: true,
    });

    expect(header()).toHaveAccessibleName("Get sidecar document…");
    const detail = screen.getByTestId("trace-live-detail");
    expect(detail).toHaveTextContent("Reading page 1");
    expect(detail).toHaveAttribute("aria-hidden", "true");
    expect(detail).toHaveClass("truncate");

    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider i18n={i18n}>
          <Trace
            parts={
              [done, running("x".repeat(200))] as Parameters<
                typeof Trace
              >[0]["parts"]
            }
            isStreaming
            hasLaterContent={false}
            renderMarkdown={(text) => <span>{text}</span>}
          />
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(header()).toHaveAccessibleName("Get sidecar document…");
    expect(screen.getByTestId("trace-live-detail")).toHaveClass("truncate");
  });

  it("puts the counts on top and the running step underneath", () => {
    renderTrace(
      [
        read("a"),
        call("b", { status: "in_progress", tool_name: "search_meetings" }),
      ],
      { isStreaming: true },
    );

    const counts = screen.getByTestId("trace-live-counts");
    const step = screen.getByTestId("trace-live-step");
    expect(counts).toHaveTextContent(/2 steps/);
    expect(step).toHaveTextContent("Search meetings…");
    expect(step).not.toHaveTextContent(/steps/);
    expect(
      counts.compareDocumentPosition(step) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(step.querySelector('[data-ui="spinner"]')).not.toBeNull();
  });

  it("cycles through what runs and counts the steps so far", () => {
    const plan = reasoning("**Planning the overview**\n\nLooking at the month");
    const check = reasoning("**Checking the mails**\n\nTwo threads left");
    const search = (status: string) =>
      call("a", { status, tool_name: "search_meetings" });
    const live = (parts: ContentPart[]) => {
      cleanup();
      renderTrace(parts, { isStreaming: true });
    };

    live([plan]);
    expect(screen.getByText("Planning the overview")).toBeInTheDocument();
    expect(screen.queryByTestId("trace-live-counts")).toBeNull();

    live([plan, search("in_progress")]);
    expect(header()).toHaveAccessibleName("Search meetings…");
    expect(screen.getByTestId("trace-live-counts")).toHaveTextContent(
      /2 steps/,
    );

    live([plan, search("success"), check]);
    expect(header()).toHaveAccessibleName("Checking the mails…");
    expect(screen.queryByTestId("trace-live-detail")).toBeNull();
    expect(screen.getByTestId("trace-live-counts")).toHaveTextContent(
      /3 steps/,
    );
    expect(screen.getByTestId("trace-live-counts")).toHaveAttribute(
      "aria-hidden",
      "true",
    );

    live([
      plan,
      search("success"),
      check,
      call("b", { status: "in_progress", tool_name: "get_sidecar_document" }),
    ]);
    expect(header()).toHaveAccessibleName("Get sidecar document…");
    expect(screen.getByTestId("trace-live-counts")).toHaveTextContent(
      /4 steps/,
    );

    // Between steps, while nothing streams yet, it is waiting on the model.
    live([plan, search("success"), check, call("b")]);
    expect(header()).toHaveAccessibleName("Thinking…");
    expect(screen.getByTestId("trace-live-counts")).toHaveTextContent(
      /4 steps/,
    );
  });

  it("folds a running trace into its latest step by default", () => {
    localStorage.removeItem("activity-while-responding");
    renderTrace(
      [
        call("a", { tool_name: "get_account_info" }),
        call("b", { status: "in_progress", tool_name: "search_meetings" }),
      ],
      { isStreaming: true },
    );

    expect(header()).toHaveAccessibleName("Search meetings…");
    expect(
      screen.getByText("Get account info").closest("[inert]"),
    ).not.toBeNull();
  });

  it("names a labelled call by its line", () => {
    compact();
    renderTrace([done, labelled("a", "Northwind", { status: "in_progress" })], {
      isStreaming: true,
    });

    expect(header()).toHaveAccessibleName(/Northwind…$/);
  });

  it("names a running task by its title", () => {
    compact();
    renderTrace(
      [
        done,
        call("t", {
          status: "in_progress",
          tool_name: "delegate_task",
          output: null,
        }),
      ],
      { isStreaming: true },
    );

    expect(header()).toHaveAccessibleName("Running a task…");
  });
});
