import { i18n, type Messages } from "@lingui/core";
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
import { beforeEach, expect, it, vi } from "vitest";

import {
  expectStartReport,
  markStartOver,
  resetStartPhase,
} from "@/lib/startPhase";
import { messages } from "@/locales/en/messages.json";

import { BrowserInbox } from "./BrowserInbox";

const api = vi.hoisted(() => ({
  useProfile: vi.fn(),
  fetchGetBrowserInbox: vi.fn(),
  fetchDismissBrowserItem: vi.fn(),
}));
vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => api);
vi.mock("@/app/env", () => ({ env: () => ({ browserInboxEnabled: true }) }));

function mount() {
  const client = new QueryClient();
  const view = () => (
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <button>Composer</button>
        <BrowserInbox />
      </QueryClientProvider>
    </I18nProvider>
  );
  const result = render(view());
  return () => result.rerender(view());
}
beforeEach(() => {
  vi.resetAllMocks();
  resetStartPhase();
  api.useProfile.mockReturnValue({ data: { id: "user" } });
  i18n.load("en", messages as unknown as Messages);
  i18n.activate("en");
});

it("renders Markdown and lets the reader dismiss either kind by keyboard", async () => {
  const user = userEvent.setup();
  const note = {
    id: "1",
    kind: "release_note",
    title: "News",
    body: "## Heading\n\n- **Bold**\n- [Docs](https://example.com)\n- [Unsafe](javascript:alert)\n\n![tracker](https://example.com/pixel)",
    actions: ["dismiss"],
  };
  api.fetchGetBrowserInbox.mockResolvedValue([
    note,
    {
      ...note,
      id: "2",
      kind: "reminder",
      title: "Meeting",
      body: "agenda ".repeat(2000),
    },
  ]);
  api.fetchDismissBrowserItem
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(undefined);
  mount();
  const buttons = await screen.findAllByRole("button", { name: "Dismiss" });
  expect(screen.getByRole("heading", { name: "Heading" })).toBeInTheDocument();
  expect(screen.getByText("Bold").tagName).toBe("STRONG");
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.queryByRole("link", { name: "Unsafe" })).toBeNull();
  fireEvent.click(screen.getByRole("link", { name: "Docs" }));
  expect(api.fetchDismissBrowserItem).not.toHaveBeenCalled();
  const composer = screen.getByRole("button", { name: "Composer" });
  composer.focus();
  buttons[0].focus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(buttons[1]).toHaveFocus());
  await user.keyboard("{Enter}");
  await waitFor(() => expect(screen.queryByRole("complementary")).toBeNull());
  expect(composer).toHaveFocus();
});

it("clears the previous account and rereads on focus", async () => {
  const item = {
    id: "1",
    kind: "release_note",
    title: "First account",
    body: "",
    actions: ["dismiss"],
  };
  api.fetchGetBrowserInbox
    .mockResolvedValueOnce([item])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ ...item, title: "New announcement" }]);
  const rerender = mount();
  expect(await screen.findByText("First account")).toBeInTheDocument();
  api.useProfile.mockReturnValue({ data: { id: "second" } });
  rerender();
  expect(screen.queryByText("First account")).toBeNull();
  await waitFor(() =>
    expect(api.fetchGetBrowserInbox).toHaveBeenCalledTimes(2),
  );
  fireEvent.focus(window);
  expect(await screen.findByText("New announcement")).toBeInTheDocument();
});

// Reminders arrive like notices: asked during the start, they held a
// covering app's start screen and queued with the first screen's requests.
it("asks for reminders only once the start is over", async () => {
  expectStartReport();
  api.fetchGetBrowserInbox.mockResolvedValue([]);
  mount();
  window.dispatchEvent(new Event("focus"));
  expect(api.fetchGetBrowserInbox).not.toHaveBeenCalled();

  act(() => markStartOver());
  await waitFor(() =>
    expect(api.fetchGetBrowserInbox).toHaveBeenCalledTimes(1),
  );
});
