import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  fixtureDiscovery,
  NORMAL_MODE,
  STRICT_MODE,
} from "@/lib/desktopSidecar/__tests__/sidecarJobTestUtils";
import {
  fetchProfile,
  fetchUpdateProfilePreferences,
  useProfile,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";

import { SidecarToolDecisions } from "./SidecarToolDecisions";

import type { UserProfile } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type {
  DesktopSidecarClient,
  SidecarSnapshot,
} from "@erato/desktop-sidecar-protocol";

vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  fetchProfile: vi.fn(),
  fetchUpdateProfilePreferences: vi.fn(),
  useProfile: vi.fn(),
  profileQuery: () => ({ queryKey: ["profile"] }),
}));

const stored = {
  "desktop/search_sidecar_index": "never_allow",
  "desktop/list_sidecar_mailboxes": "ask",
} as const;

beforeEach(() => {
  vi.mocked(fetchUpdateProfilePreferences).mockReset();
  vi.mocked(fetchProfile).mockResolvedValue({
    client_tool_decisions: stored,
  } as unknown as UserProfile);
  vi.mocked(useProfile).mockReturnValue({
    data: { client_tool_decisions: stored },
  } as ReturnType<typeof useProfile>);
});

function setup(supported: string[], discovery: Partial<SidecarSnapshot> = {}) {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const client = {
    supports: (method: string) => supported.includes(method),
    getSnapshot: () => ({ state: "ready", ...discovery }),
  } as unknown as DesktopSidecarClient;
  render(
    <QueryClientProvider client={queryClient}>
      <SidecarToolDecisions client={client} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Available tools/ }));
  return { invalidate };
}

it("lists only the tools this sidecar supports, with their stored decision", () => {
  setup(["search.query.v1", "outlook.get_conversation.v1"]);
  expect(screen.getAllByRole("radiogroup")).toHaveLength(3);
  const [search, conversation, uploads] = screen.getAllByRole("radiogroup");
  expect(search).toHaveAccessibleName("Search local emails and files");
  expect(
    within(search).getByRole("radio", { name: "Never allow" }),
  ).toHaveAttribute("aria-checked", "true");
  expect(conversation).toHaveAccessibleName("Read an email conversation");
  expect(
    within(conversation).getByRole("radio", {
      name: "Always allow (policy default)",
    }),
  ).toHaveAttribute("aria-checked", "true");
  expect(uploads).toHaveAccessibleName("Upload files from this device");
  expect(
    screen.queryByRole("radiogroup", { name: "List mailboxes on this device" }),
  ).not.toBeInTheDocument();
});

it("adds the upload row only when a listed tool retrieves files, and counts it", () => {
  setup(["search.query.v1", "sources.get_document.v1"]);
  expect(
    screen.getByRole("button", { name: /^Available tools/ }),
  ).toHaveTextContent("3");
  const rows = screen.getAllByRole("radiogroup");
  expect(rows.at(-1)).toHaveAccessibleName("Upload files from this device");
  expect(
    within(rows.at(-1)!).getByRole("radio", {
      name: "Ask each time (policy default)",
    }),
  ).toHaveAttribute("aria-checked", "true");
});

it("saves the upload decision to its own setting", async () => {
  const { invalidate } = setup(["sources.get_document.v1"]);
  fireEvent.click(
    within(
      screen.getByRole("radiogroup", { name: "Upload files from this device" }),
    ).getByRole("radio", { name: "Always allow" }),
  );
  await waitFor(() =>
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["profile"] }),
  );
  expect(fetchUpdateProfilePreferences).toHaveBeenCalledExactlyOnceWith({
    body: { client_tool_file_approval: "always_allow" },
  });
});

it.each([NORMAL_MODE, STRICT_MODE])(
  "lists the tools a %s runs as jobs, as the chat offers them",
  (mode) => {
    setup(
      ["jobs.start.v1", "jobs.status.v1", "jobs.review.v1"],
      fixtureDiscovery(mode),
    );
    expect(screen.getAllByRole("radiogroup")).toHaveLength(7);
  },
);

it("lists only the account-level tools for a strict sidecar without jobs.review.v1", () => {
  // Without the review opener, a reviewed tool's job could never be decided.
  setup(["jobs.start.v1", "jobs.status.v1"], fixtureDiscovery(STRICT_MODE));
  expect(screen.getAllByRole("radiogroup")).toHaveLength(2);
  expect(
    screen.getByRole("radiogroup", { name: "List mailboxes on this device" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("radiogroup", { name: "Search local emails and files" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("radiogroup", { name: "Upload files from this device" }),
  ).not.toBeInTheDocument();
});

it("lists no tool for a strict sidecar that runs no jobs", () => {
  const queryClient = new QueryClient();
  const client = {
    supports: () => true,
    getSnapshot: () => ({ state: "ready", strict: true }),
  } as unknown as DesktopSidecarClient;
  const { container } = render(
    <QueryClientProvider client={queryClient}>
      <SidecarToolDecisions client={client} />
    </QueryClientProvider>,
  );
  expect(container).toBeEmptyDOMElement();
});

it("merges the new decision into the stored ones and refreshes the profile", async () => {
  const { invalidate } = setup(["outlook.get_conversation.v1"]);
  fireEvent.click(screen.getByRole("radio", { name: "Ask each time" }));
  await waitFor(() =>
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["profile"] }),
  );
  expect(fetchUpdateProfilePreferences).toHaveBeenCalledWith({
    body: {
      client_tool_decisions: {
        ...stored,
        "desktop/read_sidecar_conversation": "ask",
      },
    },
  });
});

it("reports a failed save", async () => {
  vi.mocked(fetchUpdateProfilePreferences).mockRejectedValue(
    new Error("offline"),
  );
  setup(["outlook.get_conversation.v1"]);
  fireEvent.click(
    within(
      screen.getByRole("radiogroup", { name: "Read an email conversation" }),
    ).getByRole("radio", { name: "Never allow" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not save this choice",
  );
});

it("shows the choice being saved at once, busy, and falls back when the save fails", async () => {
  let reject!: (error: Error) => void;
  vi.mocked(fetchUpdateProfilePreferences).mockReturnValue(
    new Promise((_, rej) => {
      reject = rej;
    }),
  );
  setup(["outlook.get_conversation.v1"]);
  const control = screen.getByRole("radiogroup", {
    name: "Read an email conversation",
  });

  fireEvent.click(screen.getByRole("radio", { name: "Ask each time" }));

  expect(
    within(control).getByRole("radio", { name: "Ask each time" }),
  ).toHaveAttribute("aria-checked", "true");
  expect(control).toHaveAttribute("aria-busy", "true");

  reject(new Error("offline"));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not save this choice",
  );
  expect(
    within(control).getByRole("radio", {
      name: "Always allow (policy default)",
    }),
  ).toHaveAttribute("aria-checked", "true");
  expect(control).not.toHaveAttribute("aria-busy");
});
