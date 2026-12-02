import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
} from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useToastStore } from "@/components/ui/Toast/toastStore";

import AssistantHubReviewPage from "../AssistantHubReviewPage";

import type { AssistantHubVersion } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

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
  is_submission_owner: false,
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

let versions: AssistantHubVersion[];
let listError: Error | null;
let canReview: boolean;
const fetchHistory = vi.fn();
const reviewVersion = vi.fn();
const setPublished = vi.fn();
const setCurrent = vi.fn();
const setFeatured = vi.fn();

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

vi.mock("../assistantHubUtils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../assistantHubUtils")>()),
  AssistantHubVersionOverviewSection: () => null,
  AssistantHubVersionConfigurationSection: () => null,
}));

vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  useAssistantHubConfig: () => ({
    data: {
      enabled: true,
      can_review: canReview,
      enable_categories: false,
      categories: [],
    },
    isLoading: false,
  }),
  useListReviewAssistantHubVersions: () => ({
    data: { versions },
    isLoading: false,
    error: listError,
  }),
  listAssistantHubHistoryQuery: () => ({ queryKey: ["history"] }),
  fetchListAssistantHubHistory: (...args: unknown[]) => fetchHistory(...args),
  useGetAssistant: () => ({ data: undefined }),
  useReviewAssistantHubVersion: () =>
    useMutation({ mutationFn: reviewVersion }),
  useSetAssistantHubVersionPublished: () =>
    useMutation({ mutationFn: setPublished }),
  useSetAssistantHubVersionCurrent: () =>
    useMutation({ mutationFn: setCurrent }),
  useSetAssistantHubVersionFeatured: () =>
    useMutation({ mutationFn: setFeatured }),
  assistantHubConfigQuery: () => ({
    queryKey: ["api", "v1beta", "assistant-hub", "config"],
  }),
  assistantPinsQuery: () => ({
    queryKey: ["api", "v1beta", "me", "assistant-pins"],
  }),
  listAssistantsQuery: () => ({ queryKey: ["api", "v1beta", "assistants"] }),
  startingAssistantQuery: () => ({
    queryKey: ["api", "v1beta", "me", "starting-assistant"],
  }),
  frequentAssistantsQuery: () => ({
    queryKey: ["api", "v1beta", "me", "frequent_assistants"],
  }),
  getAssistantQuery: ({
    pathParams,
  }: {
    pathParams: { assistantId: string };
  }) => ({ queryKey: ["api", "v1beta", "assistants", pathParams.assistantId] }),
}));

function renderPage(path: string, queryClient = new QueryClient()) {
  return render(
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/assistant-hub/review"
              element={<AssistantHubReviewPage />}
            />
            <Route
              path="/assistant-hub/review/:versionId"
              element={<AssistantHubReviewPage />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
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

describe("AssistantHubReviewPage", () => {
  beforeEach(() => {
    listError = null;
    canReview = true;
    versions = [makeVersion("first"), makeVersion("second")];
    for (const mutation of [
      reviewVersion,
      setPublished,
      setCurrent,
      setFeatured,
    ]) {
      mutation.mockReset();
      mutation.mockResolvedValue({});
    }
    useToastStore.setState({ toasts: [] });
  });

  afterEach(() => {
    delete window.SHARING_USER_DISPLAY_MODE;
    vi.restoreAllMocks();
  });

  it("shows each audience member's directory label or their unresolved subject ID", () => {
    window.SHARING_USER_DISPLAY_MODE = "name_and_email";
    const grants = ["one@example.com", "two@example.com", "  ", null].map(
      (mail, index) => ({
        id: `grant-${index}`,
        resource_type: "assistant",
        resource_id: "first-assistant",
        role: "viewer",
        subject_id: `user-${index}`,
        subject_type: "user",
        subject_id_type: "organization_user_id",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        user_profile:
          mail === null
            ? null
            : {
                id: `user-${index}`,
                display_name: "John Doe",
                subject_type_id: "organization_user_id",
                mail,
              },
      }),
    );
    versions = [makeVersion("first", { audience_grants: grants })];
    renderPage("/assistant-hub/review/first");
    for (const label of [
      "John Doe <one@example.com>",
      "John Doe <two@example.com>",
      "John Doe",
      "user-3",
    ]) {
      expect(screen.getByText(label)).toBeVisible();
    }
  });

  it("opens assistant history from a pending submission in the review queue", async () => {
    versions = [
      makeVersion("pending", {
        status: "submitted",
        is_submission_owner: false,
      }),
    ];
    fetchHistory.mockResolvedValueOnce({ events: [] });
    renderPage("/assistant-hub/review");
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    fireEvent.click(await screen.findByRole("button", { name: "History" }));
    expect(
      await screen.findByText("No activity recorded yet."),
    ).toBeInTheDocument();
    expect(fetchHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        pathParams: { hubAssistantId: "pending-hub" },
      }),
      expect.any(AbortSignal),
    );
  });

  it("uses independent publication permissions for reviewers in the queue and on a version", () => {
    versions = [
      makeVersion("unpublished", { can_publish: false }),
      makeVersion("published", { is_published: true, can_unpublish: true }),
    ];

    const queue = renderPage("/assistant-hub/review");
    expect(
      screen.getByRole("button", { name: "Unpublish" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^(Publish|Make current)$/ }),
    ).not.toBeInTheDocument();
    queue.unmount();

    renderPage("/assistant-hub/review/published");
    expect(
      screen.getByRole("button", { name: "Unpublish" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Make current" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the queue and its actions hidden from a user with neither role", () => {
    canReview = false;
    versions.push(makeVersion("pending", { status: "submitted" }));

    renderPage("/assistant-hub/review");

    expect(screen.queryByText("Assistant pending")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^(Publish|Accept|Decline)$/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps only the clicked row busy until the queue has refetched", async () => {
    const queryClient = new QueryClient();
    const publish = deferred();
    setPublished.mockReturnValueOnce(publish.promise);
    const refetch = deferred();
    vi.spyOn(queryClient, "invalidateQueries").mockReturnValue(refetch.promise);

    renderPage("/assistant-hub/review", queryClient);

    const [firstPublish, secondPublish] = screen.getAllByRole("button", {
      name: "Publish",
    });
    fireEvent.click(firstPublish);
    await settle();

    expect(firstPublish).toHaveAttribute("aria-busy", "true");
    expect(secondPublish).not.toHaveAttribute("aria-busy");

    await act(async () => {
      publish.resolve();
      await publish.promise;
    });
    await settle();

    expect(setPublished).toHaveBeenCalledTimes(1);
    expect(firstPublish).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      refetch.resolve();
      await refetch.promise;
    });

    expect(firstPublish).not.toHaveAttribute("aria-busy");
  });

  it("refreshes the hub views, the start screen, the frequent list and the version's assistant, not every query", async () => {
    const queryClient = new QueryClient();
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");

    renderPage("/assistant-hub/review", queryClient);

    fireEvent.click(screen.getAllByRole("button", { name: "Publish" })[0]);
    await settle();

    expect(invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: ["api", "v1beta", "me", "frequent_assistants"] },
      { queryKey: ["api", "v1beta", "assistant-hub"] },
      { queryKey: ["api", "v1beta", "me", "assistant-pins"] },
      { queryKey: ["api", "v1beta", "assistants"] },
      { queryKey: ["api", "v1beta", "me", "starting-assistant"] },
      { queryKey: ["api", "v1beta", "assistants", "first-assistant"] },
    ]);
  });

  it("sends a decision once and confirms it, even when clicked again while the queue refetches", async () => {
    versions = [makeVersion("pending", { status: "submitted" })];
    const queryClient = new QueryClient();
    const refetch = deferred();
    vi.spyOn(queryClient, "invalidateQueries").mockReturnValue(refetch.promise);

    renderPage("/assistant-hub/review/pending", queryClient);

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await settle();

    expect(reviewVersion).toHaveBeenCalledTimes(1);
    expect(reviewVersion.mock.calls[0][0].body.accepted).toBe(true);
    expect(useToastStore.getState().toasts).toEqual([]);

    await act(async () => {
      refetch.resolve();
      await refetch.promise;
    });

    expect(useToastStore.getState().toasts).toMatchObject([
      { variant: "success", title: "Version accepted." },
    ]);
  });

  it("reports a failed action in a toast that a successful retry dismisses", async () => {
    setPublished.mockRejectedValueOnce(new Error("boom"));

    renderPage("/assistant-hub/review");

    fireEvent.click(screen.getAllByRole("button", { name: "Publish" })[0]);
    await settle();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(useToastStore.getState().toasts).toMatchObject([
      {
        variant: "error",
        title: "Failed to update assistant hub review state.",
      },
    ]);

    fireEvent.click(screen.getAllByRole("button", { name: "Publish" })[0]);
    await settle();

    expect(setPublished).toHaveBeenCalledTimes(2);
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("says the queue could not be loaded when the list fails", () => {
    listError = new Error("500");

    renderPage("/assistant-hub/review");

    expect(
      screen.getByText("Could not load the submissions to review."),
    ).toBeInTheDocument();
  });
});
