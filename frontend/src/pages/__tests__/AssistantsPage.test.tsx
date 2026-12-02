import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { userEvent } from "@storybook/test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FrequentAssistantsList } from "@/components/ui/Chat/FrequentAssistantsList";
import { useToastStore } from "@/components/ui/Toast/toastStore";
import {
  frequentAssistantsQuery,
  getAssistantQuery,
  listAssistantsQuery,
  startingAssistantQuery,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { messages as enMessages } from "@/locales/en/messages.json";

import AssistantsPage from "../AssistantsPage";

import type {
  Assistant,
  AssistantHubVersion,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Messages } from "@lingui/core";

let assistantHubEnabled = true;
let assistantHubCategoriesEnabled = true;
let assistantHubConfigLoading = false;
let assistants: Assistant[] = [];
let publishedHubVersions: AssistantHubVersion[] = [];
let hubVersions: AssistantHubVersion[] = [];

const useListAssistants = vi.fn((_variables?: unknown) => ({
  data: assistants,
  isLoading: false,
  error: null,
  refetch: vi.fn(),
}));
const useListAssistantHubAssistants = vi.fn((_variables?: unknown) => ({
  data: { versions: publishedHubVersions },
  isLoading: false,
  error: null,
}));
const useListMyAssistantHubVersions = vi.fn((_variables?: unknown) => ({
  data: { versions: hubVersions },
  isLoading: false,
  error: null,
}));
const archiveAssistant = vi.fn();

vi.mock("@/providers/FeatureConfigProvider", () => ({
  useAssistantsFeature: () => ({ enabled: true, usageViewEnabled: false }),
}));

vi.mock("@/hooks/ui", () => ({
  usePageAlignment: () => ({
    containerClasses: "container",
    horizontalPadding: "px-4",
  }),
}));

vi.mock("@/hooks/useDateFnsLocale", () => ({
  useDateFnsLocale: () => undefined,
}));

vi.mock("@/hooks/ui/useThemedIcon", () => ({
  useThemedIcon: () => null,
}));

vi.mock(
  "@/lib/generated/v1betaApi/v1betaApiComponents",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/generated/v1betaApi/v1betaApiComponents")
    >()),
    useFrequentAssistants: () => ({
      data: { assistants: [{ id: "recent", name: "Recent" }] },
      isLoading: false,
    }),
    useArchiveAssistant: () => ({
      mutateAsync: archiveAssistant,
    }),
    useAssistantHubConfig: () => ({
      data: assistantHubConfigLoading
        ? undefined
        : {
            enabled: assistantHubEnabled,
            enable_categories: assistantHubCategoriesEnabled,
            can_review: true,
            categories: [
              {
                id: "productivity",
                display_name: "Productivity",
                icon: "Sparkles",
              },
            ],
          },
      isLoading: assistantHubConfigLoading,
      error: null,
    }),
    useListAssistantHubAssistants: (variables: unknown) =>
      useListAssistantHubAssistants(variables),
    useListAssistants: (variables: unknown) => useListAssistants(variables),
    useListMyAssistantHubVersions: (variables: unknown) =>
      useListMyAssistantHubVersions(variables),
  }),
);

vi.mock("../assistantHubUtils", () => ({
  AssistantHubBreadcrumb: ({
    children,
    onClick,
  }: {
    children: React.ReactNode;
    onClick: () => void;
  }) => <button onClick={onClick}>{children}</button>,
  AssistantHubVersionCard: ({
    actions,
    onOpen,
  }: {
    actions?: React.ReactNode;
    onOpen?: () => void;
  }) => (
    <div>
      <button data-testid="hub-card" onClick={onOpen}>
        Hub card
      </button>
      {actions}
    </div>
  ),
  EmptyAssistantHubState: ({
    action,
    description,
    title,
  }: {
    action?: React.ReactNode;
    description: string;
    title: string;
  }) => (
    <div>
      <h2>{title}</h2>
      <p>{description}</p>
      {action}
    </div>
  ),
  isAssistantHubReviewAcceptedStatus: (status: string) =>
    status === "review_accepted" || status === "accepted",
  isAssistantHubReviewDeclinedStatus: (status: string) =>
    status === "review_declined" || status === "declined",
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

const createAssistant = (
  id: string,
  name: string,
  archivedAt?: string,
): Assistant => ({
  id,
  name,
  description: `${name} description`,
  prompt: `${name} prompt`,
  can_edit: true,
  can_share: true,
  can_transfer_ownership: true,
  starter_prompts: [],
  enforce_facet_settings: false,
  archived_at: archivedAt,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});

const createHubVersion = ({
  sourceAssistantId,
  status,
  isPublished = false,
}: {
  sourceAssistantId: string;
  status: string;
  isPublished?: boolean;
}) =>
  ({
    source_assistant_id: sourceAssistantId,
    status,
    is_published: isPublished,
    submitted_at: "2026-01-02T00:00:00Z",
  }) as AssistantHubVersion;

function renderRoutes(
  initialEntry: string,
  queryClient = new QueryClient(),
  sidebar = false,
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <I18nProvider i18n={i18n}>
          {sidebar && (
            <aside>
              <FrequentAssistantsList />
            </aside>
          )}
          <Routes>
            <Route
              path="/assistant-hub"
              element={<AssistantsPage view="hub" />}
            />
            <Route
              path="/assistants"
              element={<AssistantsPage view="shared_with_user" />}
            />
            <Route
              path="/assistants/created"
              element={<AssistantsPage view="owned_by_user" />}
            />
          </Routes>
          <LocationProbe />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("AssistantsPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    assistantHubEnabled = true;
    assistantHubCategoriesEnabled = true;
    assistantHubConfigLoading = false;
    assistants = [];
    publishedHubVersions = [];
    hubVersions = [];
    useListAssistants.mockClear();
    useListAssistantHubAssistants.mockClear();
    useListMyAssistantHubVersions.mockClear();
    archiveAssistant.mockReset();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ assistants: [], limit: 5 })),
    );
    useToastStore.setState({ toasts: [] });
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");
  });

  it("shows all three URL-backed views when the hub is enabled", () => {
    const { container } = renderRoutes("/assistant-hub");

    const toolbar = container.querySelector(
      '[data-ui="assistants-page-toolbar"]',
    );
    const scrollContainer = container.querySelector(
      '[data-ui="assistants-page-scroll-container"]',
    );
    const hubTab = screen.getByRole("tab", { name: "Assistant Hub" });

    expect(scrollContainer).toHaveClass("[scrollbar-gutter:stable_both-edges]");
    expect(hubTab).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("tab", { name: "My assistants" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Shared with me" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Assistant Hub",
      "My assistants",
      "Shared with me",
    ]);
    expect(
      screen.getByRole("heading", { name: "Assistants" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create Assistant" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("searchbox", { name: "Search assistants" }),
    ).toBeInTheDocument();
    expect(toolbar).toContainElement(hubTab);
    expect(toolbar).toContainElement(
      screen.getByRole("button", { name: "My submissions" }),
    );
    expect(toolbar).toContainElement(
      screen.getByRole("button", { name: "Review queue" }),
    );
    expect(useListAssistantHubAssistants).toHaveBeenCalledOnce();
    expect(useListAssistants).not.toHaveBeenCalled();
  });

  it("falls back from the hub URL to shared assistants when the hub is disabled", () => {
    assistantHubEnabled = false;

    renderRoutes("/assistant-hub");

    expect(screen.getByTestId("location")).toHaveTextContent("/assistants");
    expect(useListAssistants).toHaveBeenCalledWith({
      queryParams: { sharing_relation: "shared_with_user" },
    });
  });

  it("highlights featured assistants with an introduction", () => {
    publishedHubVersions = [
      {
        ...createHubVersion({
          sourceAssistantId: "featured",
          status: "review_accepted",
          isPublished: true,
        }),
        assistant: {
          created_at: "2026-01-01T00:00:00Z",
          description: "Featured assistant description",
          starter_prompts: [],
          enforce_facet_settings: false,
          id: "featured-snapshot",
          name: "Featured assistant",
          prompt: "Featured assistant prompt",
          updated_at: "2026-01-02T00:00:00Z",
        },
        category_ids: [],
        featured: true,
        hub_assistant_id: "featured-hub-assistant",
        published_at: "2026-01-02T00:00:00Z",
        updated_at: "2026-01-02T00:00:00Z",
        version_id: "featured-version",
      },
    ];

    renderRoutes("/assistant-hub");

    expect(
      screen.getByRole("heading", { name: "Featured assistants" }),
    ).toBeInTheDocument();
    expect(screen.getByText("✨")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Hand-picked assistants that have proven useful to colleagues.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "View" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByTestId("hub-card")[0]);
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/assistant-hub/featured-hub-assistant",
    );
  });

  it("hides categories on the hub landing page when they are disabled", () => {
    assistantHubCategoriesEnabled = false;
    publishedHubVersions = [
      {
        ...createHubVersion({
          sourceAssistantId: "uncategorized",
          status: "review_accepted",
          isPublished: true,
        }),
        assistant: {
          created_at: "2026-01-01T00:00:00Z",
          starter_prompts: [],
          enforce_facet_settings: false,
          id: "uncategorized-snapshot",
          name: "Uncategorized assistant",
          prompt: "Assistant prompt",
          updated_at: "2026-01-02T00:00:00Z",
        },
        category_ids: ["productivity"],
        featured: false,
        hub_assistant_id: "uncategorized-hub-assistant",
        updated_at: "2026-01-02T00:00:00Z",
        version_id: "uncategorized-version",
      },
    ];

    renderRoutes("/assistant-hub");

    expect(
      screen.queryByRole("heading", { name: "Categories" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "All assistants" }),
    ).toBeInTheDocument();
  });

  it("orders pins before Hub pagination and keeps search membership", async () => {
    let intersectionCallback: IntersectionObserverCallback | undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        readonly root = null;
        readonly rootMargin = "0px";
        readonly thresholds = [0];

        constructor(callback: IntersectionObserverCallback) {
          intersectionCallback = callback;
        }

        disconnect() {}
        observe() {}
        takeRecords() {
          return [];
        }
        unobserve() {}
      },
    );
    publishedHubVersions = Array.from({ length: 19 }, (_, index) => ({
      ...createHubVersion({
        sourceAssistantId: `source-${index}`,
        status: "review_accepted",
        isPublished: true,
      }),
      assistant: {
        created_at: "2026-01-01T00:00:00Z",
        starter_prompts: [],
        enforce_facet_settings: false,
        id: `assistant-${index}`,
        name: `Assistant ${index}`,
        prompt: `Prompt ${index}`,
        updated_at: "2026-01-02T00:00:00Z",
      },
      category_ids: [],
      keywords: [],
      long_description: "",
      version_number: "1.0",
      assistant_id: `assistant-${index}`,
      featured: false,
      hub_assistant_id: `hub-${index}`,
      published_at: "2026-01-02T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
      version_id: `version-${index}`,
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          limit: 5,
          assistants: [
            {
              id: "assistant-18",
              name: "Assistant 18",
              hub_assistant_id: "hub-18",
            },
          ],
        }),
      ),
    );
    renderRoutes("/assistant-hub");
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: /^Actions for/ })[0],
      ).toHaveAccessibleName("Actions for Assistant 18"),
    );

    expect(
      screen.getByRole("heading", { name: "All assistants" }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId("hub-card")).toHaveLength(18);
    expect(
      screen.getByTestId("assistant-hub-load-more-sentinel"),
    ).toBeInTheDocument();

    act(() => {
      intersectionCallback?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });

    expect(screen.getAllByTestId("hub-card")).toHaveLength(19);
    expect(
      screen.queryByTestId("assistant-hub-load-more-sentinel"),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "Assistant 13" },
    });
    expect(
      screen.getByRole("button", { name: "Actions for Assistant 13" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Actions for Assistant 18" }),
    ).toBeNull();
  });

  it("keeps the shared assistants URL available when the hub is enabled", () => {
    renderRoutes("/assistants");

    expect(screen.getByTestId("location")).toHaveTextContent("/assistants");
    expect(screen.getByRole("tab", { name: "Shared with me" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(useListAssistants).toHaveBeenCalledWith({
      queryParams: {
        sharing_relation: "shared_with_user",
        include_published: true,
      },
    });
  });

  it("keeps archived assistants hidden when the Hub is disabled", () => {
    assistantHubEnabled = false;

    renderRoutes("/assistants/created");

    expect(useListAssistants).toHaveBeenCalledWith({
      queryParams: {
        sharing_relation: "owned_by_user",
      },
    });
    expect(screen.getByRole("tab", { name: "My assistants" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("filters my assistants by their latest Hub lifecycle status", () => {
    assistants = [
      createAssistant("pending", "Pending assistant"),
      createAssistant("published", "Published assistant"),
      createAssistant("unpublished", "Unpublished assistant"),
      createAssistant("declined", "Declined assistant"),
      createAssistant("draft", "Draft assistant"),
      createAssistant("archived", "Archived assistant", "2026-01-03T00:00:00Z"),
    ];
    hubVersions = [
      createHubVersion({
        sourceAssistantId: "pending",
        status: "submitted",
      }),
      createHubVersion({
        sourceAssistantId: "published",
        status: "review_accepted",
        isPublished: true,
      }),
      createHubVersion({
        sourceAssistantId: "unpublished",
        status: "review_accepted",
      }),
      createHubVersion({
        sourceAssistantId: "declined",
        status: "review_declined",
      }),
    ];

    renderRoutes("/assistants/created");

    expect(useListAssistants).toHaveBeenCalledWith({
      queryParams: {
        include_archived: true,
        sharing_relation: "owned_by_user",
      },
    });
    expect(
      screen.getByRole("group", {
        name: "Filter my assistants by Hub status",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All (6)" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("button", { name: "Not submitted (1)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Archived (1)" }),
    ).toBeInTheDocument();
    expect(
      screen
        .getByRole("group", {
          name: "Filter my assistants by Hub status",
        })
        .querySelectorAll("button"),
    ).toHaveLength(7);
    expect(
      Array.from(
        screen
          .getByRole("group", {
            name: "Filter my assistants by Hub status",
          })
          .querySelectorAll("button"),
      ).map((button) => button.textContent),
    ).toEqual([
      "All (6)",
      "Not submitted (1)",
      "In review (1)",
      "Published (1)",
      "Unpublished (1)",
      "Declined (1)",
      "Archived (1)",
    ]);
    expect(useListMyAssistantHubVersions).toHaveBeenCalledWith({});

    const allFilter = screen.getByRole("button", { name: "All (6)" });
    const inReviewFilter = screen.getByRole("button", {
      name: "In review (1)",
    });

    fireEvent.click(inReviewFilter);
    expect(allFilter).toHaveClass("font-medium");
    expect(inReviewFilter).toHaveClass("font-medium");
    // Guards the selected filter against being repainted by the hover fill.
    expect(inReviewFilter).toHaveClass(
      "aria-pressed:hover:bg-theme-bg-selected",
    );
    expect(allFilter).not.toHaveClass(
      "aria-pressed:hover:bg-theme-bg-selected",
    );
    expect(screen.getByText("Pending assistant")).toBeInTheDocument();
    expect(screen.queryByText("Published assistant")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Archived (1)" }));
    expect(screen.getByText("Archived assistant")).toBeInTheDocument();
    expect(screen.queryByText("Pending assistant")).not.toBeInTheDocument();
  });

  it("keeps assistant lists available when the hub is disabled", () => {
    assistantHubEnabled = false;

    renderRoutes("/assistants");

    expect(screen.getByRole("tab", { name: "Shared with me" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(useListAssistants).toHaveBeenCalledWith({
      queryParams: { sharing_relation: "shared_with_user" },
    });
    expect(useListAssistantHubAssistants).not.toHaveBeenCalled();
  });

  it("renders a clamped Markdown excerpt inside the assistant's chat button", () => {
    assistants = [
      {
        ...createAssistant("writer", "Writer"),
        description:
          "**Draft reports.**\n\n- Check facts\n- Read the [style guide][guide].\n\n[guide]: https://example.com/style",
      },
    ];

    renderRoutes("/assistants");

    const card = within(screen.getByTestId("assistant-list-item"));
    const button = card.getByRole("button", { name: /^Writer/ });
    expect(button).toBeEnabled();
    button.focus();
    expect(button).toHaveFocus();
    expect(
      within(button).getByText(
        "Draft reports. Check facts Read the style guide.",
      ),
    ).toHaveClass("line-clamp-2");
    expect(card.queryByRole("link")).not.toBeInTheDocument();
  });

  it.each([true, false])(
    "uses the editor's server sharing permission (%s)",
    (canShare) => {
      assistants = [
        {
          ...createAssistant("writer", "Writer"),
          can_share: canShare,
          can_transfer_ownership: false,
        },
      ];
      renderRoutes("/assistants");
      fireEvent.click(
        screen.getByRole("button", { name: "Actions for Writer" }),
      );
      expect(screen.getByRole("menuitem", { name: "Edit" })).toBeVisible();
      expect(Boolean(screen.queryByRole("menuitem", { name: "Share" }))).toBe(
        canShare,
      );
      for (const action of ["Archive", "Transfer ownership", "Submit to Hub"]) {
        expect(screen.queryByRole("menuitem", { name: action })).toBeNull();
      }
    },
  );

  it("shares pins across the Hub, sidebar and read-only listing, including after reload", async () => {
    const user = userEvent.setup();
    const writer = {
      ...createAssistant("published", "Writer"),
      can_edit: false,
      can_transfer_ownership: false,
      can_share: false,
    };
    assistants = [createAssistant("other", "Other"), writer];
    publishedHubVersions = [
      {
        ...createHubVersion({
          sourceAssistantId: "draft",
          status: "review_accepted",
          isPublished: true,
        }),
        assistant_id: writer.id,
        assistant: writer,
        featured: false,
        category_ids: [],
        hub_assistant_id: "hub",
        version_id: "v1",
      },
    ];
    let pinned: string | null = null;
    let reject = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init: RequestInit) => {
        if (init.method === "PUT") {
          if (reject) return new Response(null, { status: 409 });
          const body = JSON.parse(String(init.body));
          pinned = body.pinned ? body.assistant_id : null;
          return new Response(null, { status: 204 });
        }
        return Response.json({
          assistants: pinned
            ? [
                {
                  id: pinned,
                  hub_assistant_id: pinned === writer.id ? "hub" : null,
                  name: pinned === writer.id ? "Writer" : "Recent",
                },
              ]
            : [],
          limit: 1,
        });
      }),
    );
    async function choose(region: HTMLElement, label: string, name = "Writer") {
      const button = within(region).getByRole("button", {
        name: `Actions for ${name}`,
      });
      button.focus();
      await act(() => user.keyboard("{ArrowDown}"));
      const item = await screen.findByRole("menuitem", { name: label });
      await waitFor(() => expect(item).toBeEnabled());
      await waitFor(() => expect(item).toHaveFocus());
      await act(() => user.keyboard("{Enter}"));
      await waitFor(() =>
        expect(screen.queryByRole("menu")).not.toBeInTheDocument(),
      );
    }

    const client = new QueryClient();
    const hub = renderRoutes("/assistant-hub", client, true);
    await waitFor(() => expect(client.isFetching()).toBe(0));
    const hubCards = document.querySelector<HTMLElement>(
      '[data-ui="assistant-hub-all-assistants"]',
    )!;
    await choose(hubCards, "Pin assistant");
    const sidebar = () => screen.getByRole("complementary");
    const first = () => within(sidebar()).getAllByRole("button")[0];
    await waitFor(() => expect(first()).toHaveTextContent("Writer"));
    expect(screen.getByTestId("location")).toHaveTextContent("/assistant-hub");
    await choose(hubCards, "Unpin assistant");
    await waitFor(() => expect(first()).toHaveTextContent("Recent"));
    await choose(hubCards, "Pin assistant");
    await waitFor(() => expect(first()).toHaveTextContent("Writer"));
    hub.unmount();

    renderRoutes("/assistants", new QueryClient(), true);
    await waitFor(() => expect(first()).toHaveTextContent("Writer"));
    const writerCard = () =>
      screen
        .getByText("Writer", { selector: "h3" })
        .closest<HTMLElement>('[data-ui="assistant-list-card"]')!;
    expect(screen.getAllByTestId("assistant-list-item")[0]).toBe(writerCard());
    await choose(writerCard(), "Unpin assistant");
    await waitFor(() => expect(first()).toHaveTextContent("Recent"));
    expect(screen.getAllByTestId("assistant-list-item")[1]).toBe(writerCard());
    reject = true;
    await choose(writerCard(), "Pin assistant");
    await waitFor(() =>
      expect(useToastStore.getState().toasts[0]?.title).toMatch(/Unpin one/),
    );
    reject = false;
    await choose(writerCard(), "Pin assistant");
    await waitFor(() => expect(first()).toHaveTextContent("Writer"));
    await choose(sidebar(), "Unpin assistant");
    await waitFor(() => expect(first()).toHaveTextContent("Recent"));
    await choose(sidebar(), "Pin assistant", "Recent");
    await waitFor(() => expect(pinned).toBe("recent"));
    expect(
      within(sidebar()).getAllByRole("button", { name: "Recent" }),
    ).toHaveLength(1);
    fireEvent.click(
      within(writerCard()).getByRole("button", { name: "Actions for Writer" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: /Pin assistant.*Unpin one/ }),
    ).toBeDisabled();
    expect(screen.getByTestId("location")).toHaveTextContent("/assistants");
  });

  it("opens the current Hub publication from a previously rendered sidebar pin", async () => {
    let version = "old";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          assistants: [
            {
              id: version,
              hub_assistant_id: "hub",
              name: "Published assistant",
            },
          ],
          limit: 5,
        }),
      ),
    );
    renderRoutes("/assistants", new QueryClient(), true);
    const open = await within(screen.getByRole("complementary")).findByRole(
      "button",
      { name: "Published assistant" },
    );
    version = "new";
    fireEvent.click(open);
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/a/new"),
    );
  });

  describe("archiving an assistant", () => {
    const settle = () =>
      act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    const card = () => screen.getByTestId("assistant-list-item");
    const confirmArchive = () => {
      fireEvent.click(
        within(card()).getByRole("button", { name: "Actions for Writer" }),
      );
      fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    };
    const archived = { id: "writer", archived_at: "2026-01-04T00:00:00Z" };

    beforeEach(() => {
      assistantHubEnabled = false;
      assistants = [createAssistant("writer", "Writer")];
    });

    it("shows the card as archiving until the archive lands", async () => {
      let finish!: (value: typeof archived) => void;
      archiveAssistant.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      renderRoutes("/assistants/created");

      confirmArchive();

      expect(within(card()).getByRole("status")).toHaveTextContent(
        "Archiving...",
      );
      expect(
        within(card()).queryByRole("button", { name: "New Chat" }),
      ).not.toBeInTheDocument();

      finish(archived);
      await settle();

      expect(within(card()).queryByRole("status")).not.toBeInTheDocument();
      expect(archiveAssistant).toHaveBeenCalledTimes(1);
    });

    it("reports a failed archive in a toast and keeps the card usable", async () => {
      archiveAssistant.mockRejectedValue(new Error("boom"));
      renderRoutes("/assistants/created");

      confirmArchive();
      await settle();

      expect(
        useToastStore
          .getState()
          .toasts.map((toast) => [toast.variant, toast.title]),
      ).toEqual([["error", "Failed to archive assistant. Please try again."]]);
      expect(
        within(card()).getByRole("button", { name: "New Chat" }),
      ).toBeEnabled();
    });

    it("marks the other assistant listings stale so they drop the archived assistant", async () => {
      const queryClient = new QueryClient();
      const startingPickerKey = listAssistantsQuery({
        queryParams: { sharing_relation: "all" },
      }).queryKey;
      const frequentKey = frequentAssistantsQuery({
        queryParams: { limit: 5 },
      }).queryKey;
      const startingAssistantKey = startingAssistantQuery({}).queryKey;
      const detailKey = getAssistantQuery({
        pathParams: { assistantId: "writer" },
      }).queryKey;
      queryClient.setQueryData(detailKey, { id: "writer" });
      queryClient.setQueryData(startingPickerKey, []);
      queryClient.setQueryData(frequentKey, { assistants: [] });
      queryClient.setQueryData(startingAssistantKey, {});
      archiveAssistant.mockResolvedValue(archived);
      renderRoutes("/assistants/created", queryClient);

      confirmArchive();
      await settle();

      expect(queryClient.getQueryState(detailKey)).toBeUndefined();
      for (const queryKey of [
        startingPickerKey,
        frequentKey,
        startingAssistantKey,
      ]) {
        expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
      }
    });
  });
});
