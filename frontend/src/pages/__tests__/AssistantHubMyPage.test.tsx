import {
  QueryClient,
  QueryClientProvider,
  useMutation,
} from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useToastStore } from "@/components/ui/Toast/toastStore";

import AssistantHubMyPage, {
  getVisibleAssistantHubVersions,
  groupVersionsByAssistant,
} from "../AssistantHubMyPage";

import type { AssistantHubVersion } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

const versions = [
  { version_id: "latest" },
  { version_id: "previous" },
  { version_id: "oldest" },
] as AssistantHubVersion[];

const groupedVersions = [
  {
    version_id: "older-assistant-version",
    hub_assistant_id: "older-assistant",
    submitted_at: "2026-08-04T12:00:00Z",
    assistant: { name: "Alpha" },
  },
  {
    version_id: "newer-assistant-version",
    hub_assistant_id: "newer-assistant",
    submitted_at: "2026-08-05T12:00:00Z",
    assistant: { name: "Zulu" },
  },
] as AssistantHubVersion[];

const makeVersion = (
  versionId: string,
  overrides: Partial<AssistantHubVersion> = {},
): AssistantHubVersion => ({
  assistant: {
    created_at: "2026-01-01T00:00:00Z",
    description: "Assistant description",
    starter_prompts: [],
    enforce_facet_settings: false,
    id: `${versionId}-assistant`,
    name: `Assistant ${versionId}`,
    prompt: "Assistant prompt",
    updated_at: "2026-01-02T00:00:00Z",
  },
  assistant_id: `${versionId}-assistant`,
  audience_grants: [],
  can_make_current: false,
  can_publish: overrides.status !== "submitted" && !overrides.is_published,
  can_unpublish: false,
  category_ids: [],
  created_at: "2026-01-01T00:00:00Z",
  creator: { display_name: "Assistant creator", id: "creator" },
  diff_summary: {},
  featured: false,
  hub_assistant_id: `${versionId}-hub`,
  is_current_published_version: false,
  is_published: false,
  is_submission_owner: true,
  keywords: [],
  long_description: "Long assistant description",
  review_average_score: null,
  review_count: 0,
  source_assistant_id: `${versionId}-source`,
  status: "review_accepted",
  submitted_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
  version_id: versionId,
  version_number: "1.0.0",
  ...overrides,
});

let myVersions: AssistantHubVersion[];
let sharedHistory: { id: string; name: string }[];
const historyPage = vi.fn();
let listError: Error | null;
const withdrawVersion = vi.fn();
const setPublished = vi.fn();
const setCurrent = vi.fn();

vi.mock("@/hooks/ui", () => ({
  usePageAlignment: () => ({
    containerClasses: "container",
    horizontalPadding: "px-4",
  }),
}));

vi.mock("@/components/ui/Feedback/Alert", () => ({
  Alert: ({ children }: { children: React.ReactNode }) => (
    <div role="alert">{children}</div>
  ),
}));

vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  useAssistantHubConfig: () => ({
    data: { enabled: true, can_review: false, categories: [] },
  }),
  useListMyAssistantHubVersions: () => ({
    data: { versions: myVersions, shared_history: sharedHistory },
    isLoading: false,
    error: listError,
  }),
  fetchListAssistantHubHistory: (...args: unknown[]) => historyPage(...args),
  listAssistantHubHistoryQuery: ({
    pathParams,
  }: {
    pathParams: { hubAssistantId: string };
  }) => ({ queryKey: ["history", pathParams.hubAssistantId] }),
  useGetAssistant: () => ({ data: undefined }),
  useListAssistantHubReviews: () => ({ data: undefined, isLoading: false }),
  useWithdrawAssistantHubVersion: () =>
    useMutation({ mutationFn: withdrawVersion }),
  useSetAssistantHubVersionPublished: () =>
    useMutation({ mutationFn: setPublished }),
  useSetAssistantHubVersionCurrent: () =>
    useMutation({ mutationFn: setCurrent }),
  assistantHubConfigQuery: () => ({
    queryKey: ["api", "v1beta", "assistant-hub", "config"],
  }),
  frequentAssistantsQuery: () => ({
    queryKey: ["api", "v1beta", "me", "frequent_assistants"],
  }),
  assistantPinsQuery: () => ({
    queryKey: ["api", "v1beta", "me", "assistant-pins"],
  }),
  listAssistantsQuery: () => ({ queryKey: ["api", "v1beta", "assistants"] }),
  startingAssistantQuery: () => ({
    queryKey: ["api", "v1beta", "me", "starting-assistant"],
  }),
  getAssistantQuery: ({
    pathParams,
  }: {
    pathParams: { assistantId: string };
  }) => ({ queryKey: ["api", "v1beta", "assistants", pathParams.assistantId] }),
}));

function renderPage(queryClient = new QueryClient()) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/assistant-hub/my"]}>
        <Routes>
          <Route path="/assistant-hub/my" element={<AssistantHubMyPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe("getVisibleAssistantHubVersions", () => {
  it("shows only the latest version initially when more than two exist", () => {
    expect(
      getVisibleAssistantHubVersions(versions, false).map(
        (version) => version.version_id,
      ),
    ).toEqual(["latest"]);
  });

  it("shows all versions after expansion", () => {
    expect(
      getVisibleAssistantHubVersions(versions, true).map(
        (version) => version.version_id,
      ),
    ).toEqual(["latest", "previous", "oldest"]);
  });

  it("keeps groups with two or fewer versions fully visible", () => {
    expect(
      getVisibleAssistantHubVersions(versions.slice(0, 2), false).map(
        (version) => version.version_id,
      ),
    ).toEqual(["latest", "previous"]);
  });
});

describe("groupVersionsByAssistant", () => {
  it("orders assistants by their most recent submission", () => {
    expect(
      groupVersionsByAssistant(groupedVersions).map(
        (group) => group.hubAssistantId,
      ),
    ).toEqual(["newer-assistant", "older-assistant"]);
  });
});

describe("AssistantHubMyPage", () => {
  beforeEach(() => {
    myVersions = [makeVersion("first"), makeVersion("second")];
    sharedHistory = [];
    historyPage.mockReset();
    listError = null;
    for (const mutation of [withdrawVersion, setPublished, setCurrent]) {
      mutation.mockReset();
      mutation.mockResolvedValue({});
    }
    useToastStore.setState({ toasts: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens one history for every version of an assistant", async () => {
    myVersions = [
      makeVersion("first"),
      makeVersion("second", { hub_assistant_id: "first-hub" }),
    ];
    historyPage
      .mockResolvedValueOnce({
        events: [
          {
            id: "b",
            action: "published",
            actor_display_name: "Reviewer",
            created_at: "2026-12-01T10:00:00Z",
            version_number: "2.0.0",
          },
          {
            id: "a",
            action: "submitted",
            actor_display_name: "Creator",
            created_at: "2026-11-30T10:00:00Z",
            version_number: "1.0.0",
          },
        ],
        next_cursor: "a",
      })
      .mockRejectedValueOnce({ status: 403 });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    await screen.findByText("Reviewer");
    const rows = screen
      .getAllByRole("listitem")
      .filter((row) => row.querySelector("time"));
    expect(rows[0]).toHaveTextContent("PublishedReviewerVersion 2.0.0");
    expect(rows[1]).toHaveTextContent(
      "Submitted to the HubCreatorVersion 1.0.0",
    );
    fireEvent.click(screen.getByRole("button", { name: "Load more history" }));
    await screen.findByText("Could not load this assistant’s history.");
    expect(screen.queryByText("Reviewer")).toBeNull();
    expect(historyPage.mock.calls[1][0].queryParams.before).toBe("a");
  });

  it("shows empty history for an editor with no visible version cards", async () => {
    myVersions = [];
    sharedHistory = [{ id: "shared-hub", name: "Pending assistant" }];
    historyPage.mockResolvedValue({ events: [] });
    renderPage();
    expect(
      screen.getByRole("heading", { name: "Pending assistant" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(
      await screen.findByText("No activity recorded yet."),
    ).toBeInTheDocument();
  });

  it.each([
    ["owner", true],
    ["shared editor", false],
  ])("shows the actions allowed for the %s on each version", (_, isOwner) => {
    myVersions = [
      makeVersion("unpublished", { is_submission_owner: isOwner }),
      makeVersion("previous", {
        is_submission_owner: isOwner,
        is_published: true,
        can_make_current: true,
      }),
    ];

    renderPage();

    expect(screen.getByRole("button", { name: "Publish" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Make current" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Unpublish" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryAllByRole("button", { name: "Submit new version" }),
    ).toHaveLength(isOwner ? 2 : 0);
    expect(
      screen.queryByRole("button", { name: "Review queue" }),
    ).not.toBeInTheDocument();
  });

  it("hides publication controls on the owner's versions under reviewer-only access", () => {
    myVersions = [
      makeVersion("unpublished", { can_publish: false }),
      makeVersion("published", { is_published: true }),
    ];

    renderPage();

    expect(
      screen.queryByRole("button", {
        name: /^(Publish|Unpublish|Make current)$/,
      }),
    ).not.toBeInTheDocument();
  });

  it("keeps a withdrawal busy until the list has refetched, then confirms it", async () => {
    myVersions = [makeVersion("pending", { status: "submitted" })];
    const queryClient = new QueryClient();
    const refetch = deferred();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockReturnValue(refetch.promise);

    renderPage(queryClient);

    const withdraw = screen.getByRole("button", { name: "Withdraw" });
    fireEvent.click(withdraw);
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await settle();

    expect(withdrawVersion).toHaveBeenCalledTimes(1);
    expect(withdraw).toHaveAttribute("aria-busy", "true");
    expect(invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: ["api", "v1beta", "assistant-hub"] },
      { queryKey: ["api", "v1beta", "me", "assistant-pins"] },
      { queryKey: ["api", "v1beta", "me", "frequent_assistants"] },
      { queryKey: ["api", "v1beta", "assistants"] },
      { queryKey: ["api", "v1beta", "me", "starting-assistant"] },
      { queryKey: ["api", "v1beta", "assistants", "pending-assistant"] },
    ]);

    await act(async () => {
      refetch.resolve();
      await refetch.promise;
    });

    expect(withdraw).not.toHaveAttribute("aria-busy");
    expect(useToastStore.getState().toasts).toMatchObject([
      { variant: "success", title: "Submission withdrawn." },
    ]);
  });

  it("spins only the clicked row, and reports a failure in a toast instead of an alert", async () => {
    let failPublish!: (error: Error) => void;
    setPublished.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          failPublish = reject;
        }),
    );

    renderPage();

    const [firstPublish, secondPublish] = screen.getAllByRole("button", {
      name: "Publish",
    });
    fireEvent.click(firstPublish);
    await settle();

    expect(firstPublish).toHaveAttribute("aria-busy", "true");
    expect(secondPublish).not.toHaveAttribute("aria-busy");

    failPublish(new Error("boom"));
    await settle();

    expect(firstPublish).not.toHaveAttribute("aria-busy");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(useToastStore.getState().toasts).toMatchObject([
      { variant: "error", title: "Failed to update hub submissions." },
    ]);
  });

  it("says the submissions could not be loaded when the list fails", () => {
    listError = new Error("500");

    renderPage();

    expect(
      screen.getByText("Could not load your hub submissions."),
    ).toBeInTheDocument();
  });
});
