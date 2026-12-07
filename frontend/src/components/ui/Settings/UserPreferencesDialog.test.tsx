import { i18n, setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ThemeProvider,
  type ThemeMode,
} from "@/components/providers/ThemeProvider";
import { BUDGET_QUERY_KEY } from "@/hooks/budget/useBudgetStatus";
import { profileQuery } from "@/lib/generated/v1betaApi/v1betaApiComponents";
import {
  clearMcpAuthorization,
  useMcpAuthorizationStore,
} from "@/lib/mcpAuthorization";
import { getMcpOauthServerId } from "@/lib/mcpOauthCallback";
import { StaticFeatureConfigProvider } from "@/providers/FeatureConfigProvider";
import { useAudioInputDeviceStore } from "@/state/audioInputDeviceStore";
import { installHostShell, removeHostShell } from "@/test/hostShellStub";

import { UserPreferencesDialog } from "./UserPreferencesDialog";
import { toast, Toaster } from "../Toast";

import type { UserProfile } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type React from "react";
import type { ReactNode } from "react";

vi.mock("@/lib/systemTextSize", () => ({
  systemTextScale: () => 1,
}));

const mockNavigate = vi.fn();
const localStorageValues = new Map<string, string>();

vi.mock("react-router-dom", async () => {
  const actual =
    await vi.importActual<typeof import("react-router-dom")>(
      "react-router-dom",
    );
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock("./VoiceOutputSetting", () => ({
  VoiceOutputSetting: () => <h2>Voice</h2>,
}));

vi.mock("../Feedback/Alert", () => ({
  Alert: ({
    children,
    action,
  }: {
    children: ReactNode;
    action?: ReactNode;
  }) => (
    <div role="alert">
      {children}
      {action}
    </div>
  ),
}));

vi.mock("../Controls/Button", () => ({
  Button: ({
    children,
    confirmAction,
    confirmTitle: _confirmTitle,
    confirmMessage: _confirmMessage,
    onClick,
    ...props
  }: React.ComponentProps<"button"> & {
    confirmAction?: boolean;
    confirmTitle?: string;
    confirmMessage?: string;
  }) => (
    <>
      <button type="button" onClick={onClick} {...props}>
        {children}
      </button>
      {confirmAction && (
        <button type="button" onClick={onClick}>
          Confirm action
        </button>
      )}
    </>
  ),
}));

const userProfile: UserProfile = {
  id: "user-1",
  groups: ["engineering"],
  organization_group_ids: ["org-group-1"],
  preferred_language: "en",
  name: "Max Mustermann",
  email: "max.mustermann@example.com",
  preference_nickname: "Max",
  preference_job_title: "Product Manager",
  preference_assistant_custom_instructions:
    "Prefer concise bullet points and highlight risks first.",
  preference_assistant_additional_information:
    "I work with enterprise customers in regulated industries.",
  preference_default_chat_provider: undefined,
};

const createJsonResponse = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function renderDialog({
  initialEntries = ["/"],
  initialTab,
  mcpServersTabEnabled = true,
  desktopSidecarTabEnabled = false,
  budgetTabEnabled = false,
  disclaimersTabEnabled = false,
  dataTabEnabled = true,
  audioTranscriptionEnabled = false,
  conversationalVoice = false,
  assistantsEnabled = false,
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  }),
  onClose = vi.fn(),
  profile = userProfile,
  themeMode = "light",
  userPreferencesEnabled = true,
  formatLocale,
}: {
  initialEntries?: string[];
  initialTab?:
    | "personalization"
    | "appearance"
    | "audio"
    | "serversTools"
    | "budget"
    | "data"
    | "disclaimers";
  mcpServersTabEnabled?: boolean;
  desktopSidecarTabEnabled?: boolean;
  budgetTabEnabled?: boolean;
  disclaimersTabEnabled?: boolean;
  dataTabEnabled?: boolean;
  audioTranscriptionEnabled?: boolean;
  /** Conversation mode with a voice, and no other audio feature. */
  conversationalVoice?: boolean;
  assistantsEnabled?: boolean;
  queryClient?: QueryClient;
  onClose?: () => void;
  /** `null` opens the dialog before the profile has loaded. */
  profile?: UserProfile | null;
  themeMode?: ThemeMode;
  userPreferencesEnabled?: boolean;
  formatLocale?: string;
} = {}) {
  const locale = formatLocale ? setupI18n({ locale: formatLocale }) : i18n;
  const tree = (shownProfile: UserProfile | null, isOpen: boolean) => (
    <MemoryRouter initialEntries={initialEntries}>
      <StaticFeatureConfigProvider
        config={{
          userPreferences: {
            enabled: userPreferencesEnabled,
            dataTabEnabled,
            mcpServersTabEnabled,
            desktopSidecarTabEnabled,
            budgetTabEnabled,
            disclaimersTabEnabled,
          },
          audioTranscription: {
            enabled: audioTranscriptionEnabled,
            maxRecordingDurationSeconds: 1200,
          },
          audioConversational: {
            enabled: conversationalVoice,
            speechEnabled: conversationalVoice,
            maxRecordingDurationSeconds: 1200,
          },
          assistants: { enabled: assistantsEnabled },
        }}
      >
        <ThemeProvider
          initialThemeMode={themeMode}
          persistThemeMode={false}
          enableCustomTheme={false}
        >
          <QueryClientProvider client={queryClient}>
            <UserPreferencesDialog
              isOpen={isOpen}
              initialTab={initialTab}
              onClose={onClose}
              userProfile={shownProfile ?? undefined}
            />
            {/* Connection outcomes are toasts, as they are in the app. */}
            <Toaster />
          </QueryClientProvider>
        </ThemeProvider>
      </StaticFeatureConfigProvider>
    </MemoryRouter>
  );
  const view = render(tree(profile, true), {
    wrapper: ({ children }) => (
      <I18nProvider i18n={locale}>{children}</I18nProvider>
    ),
  });
  return Object.assign(view, {
    update: (next: { profile?: UserProfile | null; isOpen?: boolean }) =>
      view.rerender(
        tree(
          "profile" in next ? (next.profile ?? null) : profile,
          next.isOpen ?? true,
        ),
      ),
  });
}

beforeEach(() => {
  sessionStorage.clear();
  useAudioInputDeviceStore.setState({
    selectedDeviceId: "",
    selectedDeviceLabel: "",
  });
  localStorageValues.clear();
  vi.stubGlobal("localStorage", {
    getItem: vi.fn((key: string) => localStorageValues.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      localStorageValues.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      localStorageValues.delete(key);
    }),
    clear: vi.fn(() => {
      localStorageValues.clear();
    }),
  });
});

afterEach(() => {
  for (const serverId of Object.keys(
    useMcpAuthorizationStore.getState().phases,
  ))
    clearMcpAuthorization(serverId);
  cleanup();
  toast.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
  if (typeof localStorage.clear === "function") {
    localStorage.clear();
  }
});

describe("UserPreferencesDialog", () => {
  it("opens the default tab when a link requests unavailable disclaimers", () => {
    renderDialog({ initialTab: "disclaimers", disclaimersTabEnabled: false });

    expect(screen.queryByRole("tab", { name: "Disclaimers" })).toBeNull();
    expect(
      screen.getByRole("tab", { name: "Personalization" }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("hides the Budget tab by default", () => {
    renderDialog({ initialTab: "budget" });
    expect(screen.queryByRole("tab", { name: "Budget" })).toBeNull();
  });

  it("loads the Budget tab on demand, retries, and keeps stale figures after a failed refresh", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retryDelay: 0 } },
    });
    const report = {
      enabled: true,
      budget_period_days: 7,
      current_spending: 1234.56,
      budget_limit: 1000,
      budget_currency: "EUR",
      user_settings: {
        as_of: "2026-10-25T12:00:00Z",
        window_start: "2026-10-18T12:00:00Z",
        models: [
          {
            identifier: "chat",
            label: "Chat Model",
            spending: 1234.56,
            pricing_complete: true,
          },
        ],
        pricing_complete: true,
        allowance_freed_next_24h: 0,
      },
    };
    const budgetFetch = vi
      .fn<() => Promise<Response>>()
      .mockImplementation(async () => createJsonResponse({}, 500));
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).endsWith("/me/budget")
        ? budgetFetch()
        : createJsonResponse([]),
    );

    renderDialog({
      budgetTabEnabled: true,
      formatLocale: "de-DE",
      queryClient,
    });
    expect(budgetFetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Budget" }));
    const panel = within(screen.getByRole("tabpanel", { name: "Budget" }));
    expect(panel.getByRole("status")).toHaveTextContent("Loading budget");
    const retry = await panel.findByRole("button", { name: "Retry" });
    budgetFetch.mockResolvedValueOnce(createJsonResponse(report));
    fireEvent.click(retry);

    expect(
      await panel.findByText("Spending over the last 7 days"),
    ).toBeVisible();
    expect(panel.getByText("Chat Model").closest("tr")).toHaveTextContent(
      "1.234,56 €",
    );
    expect(
      panel.getByText("Remaining allowance").parentElement,
    ).toHaveTextContent("0,00 €");
    expect(
      panel.getByText("Budget freeing up in the next 24 hours").parentElement,
    ).toHaveTextContent("0,00 €");

    await act(() =>
      queryClient.invalidateQueries({ queryKey: BUDGET_QUERY_KEY }),
    );
    expect(await panel.findByText(/figures may be out of date/)).toBeVisible();
    expect(panel.getByText("Chat Model")).toBeVisible();

    budgetFetch.mockResolvedValueOnce(
      createJsonResponse({
        ...report,
        user_settings: {
          ...report.user_settings,
          pricing_complete: false,
          allowance_freed_next_24h: null,
          models: [
            ...report.user_settings.models,
            {
              identifier: "image",
              label: "Image Tool",
              spending: null,
              pricing_complete: false,
            },
          ],
        },
      }),
    );
    fireEvent.click(panel.getByRole("button", { name: "Retry" }));
    expect(await panel.findByText("Image Tool")).toBeVisible();
    expect(panel.getByText("Image Tool").closest("tr")).toHaveTextContent(
      "Unavailable",
    );
    expect(panel.getByText("Partial")).toBeVisible();
    expect(panel.getAllByText("Unavailable")).toHaveLength(4);
  });

  it("loads Markdown on the final tab and retries a failed request", async () => {
    const fetchDisclaimers = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(createJsonResponse({}, 500))
      .mockResolvedValueOnce(
        createJsonResponse({
          disclaimers: [
            {
              id: "ai_policy",
              title: "Organization AI policy",
              content:
                "Verify **answers**.\n\n- Read the [policy](https://example.com/policy).",
            },
            {
              id: "privacy",
              title: "Privacy",
              content: "Read the privacy notice.",
            },
          ],
        }),
      );
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).endsWith("/me/disclaimers")
        ? fetchDisclaimers()
        : createJsonResponse([]),
    );

    renderDialog({ disclaimersTabEnabled: true });
    const tablist = screen.getByRole("tablist", { name: "Preferences" });
    const disclaimersTab = within(tablist).getByRole("tab", {
      name: "Disclaimers",
    });
    expect(within(tablist).getAllByRole("tab").at(-1)).toBe(disclaimersTab);
    expect(fetchDisclaimers).not.toHaveBeenCalled();

    const firstTab = within(tablist).getByRole("tab", {
      name: "Personalization",
    });
    firstTab.focus();
    fireEvent.keyDown(firstTab, { key: "End" });
    expect(disclaimersTab).toHaveFocus();
    expect(disclaimersTab).toHaveAttribute("aria-selected", "true");
    const panel = within(screen.getByRole("tabpanel", { name: "Disclaimers" }));
    fireEvent.click(await panel.findByRole("button", { name: "Retry" }));

    expect(
      await panel.findByRole("heading", { name: "Organization AI policy" }),
    ).toBeVisible();
    expect(
      panel.getAllByRole("heading").map((heading) => heading.textContent),
    ).toEqual(["Organization AI policy", "Privacy"]);
    expect(panel.getByText("answers").tagName).toBe("STRONG");
    expect(panel.getByRole("link", { name: "policy" })).toHaveAttribute(
      "href",
      "https://example.com/policy",
    );
    expect(fetchDisclaimers).toHaveBeenCalledTimes(2);
  });

  it("shows the servers & tools tab when either capability is enabled", () => {
    // Sidecar alone is enough for the merged tab.
    renderDialog({
      desktopSidecarTabEnabled: true,
      mcpServersTabEnabled: false,
    });

    expect(screen.getByRole("tab", { name: "MCP & Apps" })).toBeInTheDocument();

    cleanup();
    renderDialog({
      desktopSidecarTabEnabled: false,
      mcpServersTabEnabled: false,
    });

    expect(
      screen.queryByRole("tab", { name: "MCP & Apps" }),
    ).not.toBeInTheDocument();
  });

  it("shows the text size control on the appearance tab", () => {
    renderDialog();

    fireEvent.click(screen.getByRole("tab", { name: "Appearance" }));

    const control = screen.getByRole("tablist", { name: "Text size" });
    expect(
      within(control)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Small", "Default", "Large", "Extra large"]);
    expect(
      within(control).getByRole("tab", { name: "Default" }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it.each([null, '"unknown"', "invalid JSON"])(
    "persists activity display with stored value %s",
    (stored) => {
      if (stored !== null)
        localStorage.setItem("activity-while-responding", stored);
      renderDialog({ initialTab: "appearance" });
      expect(screen.getByRole("tab", { name: "Compact" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      fireEvent.click(screen.getByRole("tab", { name: "Detailed" }));
      expect(localStorage.getItem("activity-while-responding")).toBe(
        '"detailed"',
      );

      cleanup();
      renderDialog({ initialTab: "appearance" });
      expect(screen.getByRole("tab", { name: "Detailed" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    },
  );

  it("leaves the text size to the device inside an app", () => {
    installHostShell({});
    try {
      renderDialog();
      fireEvent.click(screen.getByRole("tab", { name: "Appearance" }));

      expect(
        screen.queryByRole("tablist", { name: "Text size" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("tablist", { name: "Activity while responding" }),
      ).toBeVisible();
    } finally {
      removeHostShell();
    }
  });

  it("renders accessible vertical tabs and linked tabpanels", () => {
    renderDialog();

    const tablist = screen.getByRole("tablist", { name: "Preferences" });
    const personalizationTab = screen.getByRole("tab", {
      name: "Personalization",
    });
    const appearanceTab = screen.getByRole("tab", { name: "Appearance" });
    const mcpServersTab = screen.getByRole("tab", {
      name: "MCP & Apps",
    });
    const dataTab = screen.getByRole("tab", { name: "Data" });
    const personalizationPanel = screen.getByRole("tabpanel", {
      name: "Personalization",
    });
    const appearancePanelId = appearanceTab.getAttribute("aria-controls");
    const appearancePanel =
      appearancePanelId !== null
        ? document.getElementById(appearancePanelId)
        : null;
    const dataPanelId = dataTab.getAttribute("aria-controls");
    const dataPanel =
      dataPanelId !== null ? document.getElementById(dataPanelId) : null;
    const mcpServersPanelId = mcpServersTab.getAttribute("aria-controls");
    const mcpServersPanel =
      mcpServersPanelId !== null
        ? document.getElementById(mcpServersPanelId)
        : null;

    expect(tablist).toHaveAttribute("aria-orientation", "vertical");
    expect(personalizationTab).toHaveAttribute("aria-selected", "true");
    expect(appearanceTab).toHaveAttribute("aria-selected", "false");
    expect(mcpServersTab).toHaveAttribute("aria-selected", "false");
    expect(dataTab).toHaveAttribute("aria-selected", "false");
    expect(personalizationTab).toHaveAttribute(
      "aria-controls",
      personalizationPanel.id,
    );
    expect(appearancePanel).not.toBeNull();
    expect(appearanceTab).toHaveAttribute("aria-controls", appearancePanel?.id);
    expect(mcpServersPanel).not.toBeNull();
    expect(mcpServersTab).toHaveAttribute("aria-controls", mcpServersPanel?.id);
    expect(dataPanel).not.toBeNull();
    expect(dataTab).toHaveAttribute("aria-controls", dataPanel?.id);
    expect(personalizationPanel).not.toHaveAttribute("hidden");
    expect(appearancePanel).toHaveAttribute("hidden");
    expect(mcpServersPanel).toHaveAttribute("hidden");
    expect(dataPanel).toHaveAttribute("hidden");
  });

  it("switches panels and only shows footer actions on the personalization tab", () => {
    renderDialog();

    fireEvent.click(screen.getByRole("tab", { name: "Appearance" }));

    expect(
      screen.getByRole("tabpanel", { name: "Appearance" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Color mode")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Cancel" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Personalization" }));

    expect(
      screen.getByRole("tabpanel", { name: "Personalization" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("supports keyboard navigation between visible tabs", () => {
    renderDialog();

    const personalizationTab = screen.getByRole("tab", {
      name: "Personalization",
    });
    const appearanceTab = screen.getByRole("tab", { name: "Appearance" });

    personalizationTab.focus();
    fireEvent.keyDown(personalizationTab, { key: "ArrowDown" });

    expect(appearanceTab).toHaveFocus();
    expect(appearanceTab).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("tabpanel", { name: "Appearance" }),
    ).toBeInTheDocument();
  });

  it("shows appearance and data tabs when personalization is disabled", () => {
    renderDialog({ userPreferencesEnabled: false, themeMode: "system" });

    expect(
      screen.queryByRole("tab", { name: "Personalization" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Appearance" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("tabpanel", { name: "Appearance" }),
    ).toHaveTextContent("Currently light");
  });

  it("hides the MCP servers tab when the feature flag is disabled", () => {
    renderDialog({
      mcpServersTabEnabled: false,
    });

    expect(
      screen.queryByRole("tab", { name: "MCP & Apps" }),
    ).not.toBeInTheDocument();
  });

  it("hides the Data tab when the feature flag is disabled", () => {
    renderDialog({
      dataTabEnabled: false,
    });

    expect(screen.queryByRole("tab", { name: "Data" })).not.toBeInTheDocument();
  });

  it("shows a stored microphone that is not listed as not connected and keeps it", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn(async () => [
          {
            deviceId: "mic-built-in",
            groupId: "group-1",
            kind: "audioinput",
            label: "Built-in Microphone",
            toJSON: () => ({}),
          },
        ]),
      },
    });
    useAudioInputDeviceStore.setState({
      selectedDeviceId: "mic-airpods",
      selectedDeviceLabel: "AirPods (Bluetooth)",
    });

    renderDialog({ audioTranscriptionEnabled: true });
    fireEvent.click(screen.getByRole("tab", { name: "Audio" }));

    const audioPanel = await screen.findByRole("tabpanel", { name: "Audio" });
    const trigger = await within(audioPanel).findByTestId(
      "audio-input-dropdown-trigger",
    );
    await waitFor(() =>
      expect(trigger).toHaveTextContent("AirPods (Bluetooth) (not connected)"),
    );
    expect(
      within(audioPanel).getByTestId("audio-input-not-connected"),
    ).toBeInTheDocument();
    expect(useAudioInputDeviceStore.getState().selectedDeviceId).toBe(
      "mic-airpods",
    );

    fireEvent.click(trigger);
    expect(
      await screen.findByRole("menuitem", {
        name: "AirPods (Bluetooth) (not connected)",
      }),
    ).toBeDisabled();
    expect(
      screen.getByRole("menuitem", { name: "Built-in Microphone" }),
    ).toBeInTheDocument();
  });

  it("does not call a stored microphone missing while device ids are still placeholders", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn(async () => [
          {
            deviceId: "",
            groupId: "",
            kind: "audioinput",
            label: "",
            toJSON: () => ({}),
          },
        ]),
      },
    });
    useAudioInputDeviceStore.setState({
      selectedDeviceId: "mic-airpods",
      selectedDeviceLabel: "AirPods (Bluetooth)",
    });

    renderDialog({ audioTranscriptionEnabled: true });
    fireEvent.click(screen.getByRole("tab", { name: "Audio" }));

    const audioPanel = await screen.findByRole("tabpanel", { name: "Audio" });
    await waitFor(() =>
      expect(
        within(audioPanel).getByTestId("audio-input-diagnostics"),
      ).toHaveTextContent("1"),
    );
    const trigger = within(audioPanel).getByTestId(
      "audio-input-dropdown-trigger",
    );
    expect(trigger).toHaveTextContent("AirPods (Bluetooth)");
    expect(trigger).not.toHaveTextContent("not connected");
    expect(
      within(audioPanel).queryByTestId("audio-input-not-connected"),
    ).toBeNull();
  });

  it("shows the Audio tab for conversation mode alone, the voice before the microphone", async () => {
    renderDialog({ conversationalVoice: true, initialTab: "audio" });
    const audioPanel = await screen.findByRole("tabpanel", { name: "Audio" });
    expect(
      within(audioPanel)
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(["Voice", "Microphone"]);
  });

  it("shows an Audio tab when audio transcription is enabled and persists the selected microphone", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn(async () => [
          {
            deviceId: "mic-built-in",
            groupId: "group-1",
            kind: "audioinput",
            label: "Built-in Microphone",
            toJSON: () => ({}),
          },
          {
            deviceId: "camera-1",
            groupId: "group-2",
            kind: "videoinput",
            label: "Camera",
            toJSON: () => ({}),
          },
        ]),
      },
    });

    renderDialog({ audioTranscriptionEnabled: true });

    fireEvent.click(screen.getByRole("tab", { name: "Audio" }));

    const audioPanel = await screen.findByRole("tabpanel", { name: "Audio" });
    const trigger = await within(audioPanel).findByTestId(
      "audio-input-dropdown-trigger",
    );
    expect(trigger).toHaveTextContent("System default microphone");

    fireEvent.click(trigger);

    const builtInItem = await screen.findByRole("menuitem", {
      name: "Built-in Microphone",
    });
    fireEvent.click(builtInItem);

    await waitFor(() => {
      expect(useAudioInputDeviceStore.getState().selectedDeviceId).toBe(
        "mic-built-in",
      );
    });
  });

  it("updates the selected theme mode from the appearance pane", () => {
    renderDialog({ themeMode: "light" });

    fireEvent.click(screen.getByRole("tab", { name: "Appearance" }));
    fireEvent.click(screen.getByRole("radio", { name: /Dark mode/i }));

    expect(screen.getByRole("radio", { name: /Dark mode/i })).toBeChecked();
  });

  it("loads MCP server statuses in the MCP servers tab", async () => {
    // Fresh response per call: the tab issues independent requests for the
    // server list and the persisted tool approvals, and a Response body can
    // only be consumed once.
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).includes("/me/models")) {
        return createJsonResponse([]);
      }
      if (String(input).includes("/me/mcp-tool-approval-settings")) {
        return createJsonResponse({ settings: [] });
      }
      return createJsonResponse({
        servers: [
          {
            id: "notion",
            display_name: "notion",
            authentication_mode: "oauth2",
            connection_status: "NEEDS_AUTHENTICATION",
          },
          {
            id: "slack",
            display_name: "slack",
            authentication_mode: "forwarded",
            connection_status: "SUCCESS",
          },
          {
            id: "legacy",
            display_name: "legacy",
            authentication_mode: "fixed",
            connection_status: "FAILURE",
          },
        ],
      });
    });

    renderDialog();

    fireEvent.click(screen.getByRole("tab", { name: "MCP & Apps" }));

    // A closed row holds no details at all, so the description is reached
    // through the disclosure.
    fireEvent.click(await screen.findByRole("button", { name: /notion/ }));

    expect(
      await screen.findByText(
        "Authorization is required before this server can be used.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("notion")).toBeInTheDocument();
    expect(screen.getByText("slack")).toBeInTheDocument();
    expect(screen.getByText("legacy")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Authorize" }),
    ).toBeInTheDocument();
    expect(
      (await screen.findAllByTitle("Model Context Protocol")).length,
    ).toBeGreaterThan(0);
    // The status word is visible text on the row's caption line.
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("Connection failed")).toBeInTheDocument();
  });

  it("starts OAuth in the current tab", async () => {
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, href: "http://localhost/" },
    });

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";

        if (
          url === "/api/v1beta/me/mcp_servers" &&
          method === "GET" &&
          fetchMock.mock.calls.filter(
            ([calledUrl, calledInit]) =>
              String(calledUrl) === "/api/v1beta/me/mcp_servers" &&
              (calledInit?.method ?? "GET") === "GET",
          ).length === 1
        ) {
          return createJsonResponse({
            servers: [
              {
                id: "notion",
                display_name: "notion",
                authentication_mode: "oauth2",
                connection_status: "NEEDS_AUTHENTICATION",
              },
            ],
          });
        }

        if (url === "/api/v1beta/me/mcp_servers/notion/oauth/start") {
          return createJsonResponse({
            authorization_url:
              "https://auth.example.com/oauth/authorize?state=notion-flow",
          });
        }

        if (url === "/api/v1beta/me/mcp_servers" && method === "GET") {
          return createJsonResponse({
            servers: [
              {
                id: "notion",
                display_name: "notion",
                authentication_mode: "oauth2",
                connection_status: "SUCCESS",
              },
            ],
          });
        }

        throw new Error(`Unexpected request: ${method} ${url}`);
      });

    renderDialog();

    fireEvent.click(screen.getByRole("tab", { name: "MCP & Apps" }));
    await screen.findByRole("button", { name: "Authorize" });

    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1beta/me/mcp_servers/notion/oauth/start",
        expect.objectContaining({
          method: "POST",
        }),
      );
      expect(window.location.href).toBe(
        "https://auth.example.com/oauth/authorize?state=notion-flow",
      );
      expect(getMcpOauthServerId("notion-flow")).toBe("notion");
    });

    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("disconnects an OAuth-backed MCP server", async () => {
    let connected = true;
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";

        if (url === "/api/v1beta/me/mcp_servers" && method === "GET") {
          return createJsonResponse({
            servers: [
              {
                id: "notion",
                display_name: "notion",
                authentication_mode: "oauth2",
                connection_status: connected
                  ? "SUCCESS"
                  : "NEEDS_AUTHENTICATION",
              },
            ],
          });
        }

        if (
          url === "/api/v1beta/me/mcp_servers/notion/tools" &&
          method === "GET"
        ) {
          return createJsonResponse(
            connected
              ? {
                  server_id: "notion",
                  status: "SUCCESS",
                  tools: [
                    {
                      name: "search_pages",
                      title: "Search pages",
                      description: null,
                      annotations: {
                        read_only_hint: true,
                        destructive_hint: false,
                        idempotent_hint: true,
                        open_world_hint: false,
                        annotated: true,
                      },
                      policy: "auto",
                      effective: "allow",
                      user_decision: "none",
                      is_wait_tool: false,
                      description_truncated: false,
                    },
                  ],
                }
              : {
                  server_id: "notion",
                  status: "NEEDS_AUTHENTICATION",
                  tools: [],
                },
          );
        }

        if (
          url === "/api/v1beta/me/mcp_servers/notion/oauth" &&
          method === "DELETE"
        ) {
          connected = false;
          return createJsonResponse({
            connection_status: "NEEDS_AUTHENTICATION",
          });
        }

        throw new Error(`Unexpected request: ${method} ${url}`);
      });

    renderDialog();

    fireEvent.click(screen.getByRole("tab", { name: "MCP & Apps" }));
    // Disconnect lives in the row's details, which a closed row does not hold.
    fireEvent.click(await screen.findByRole("button", { name: /notion/ }));
    await screen.findByRole("button", { name: "Disconnect" });
    // The expanded row lists the roster the session served before disconnect.
    expect(await screen.findByText("Search pages")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1beta/me/mcp_servers/notion/oauth",
        expect.objectContaining({
          method: "DELETE",
        }),
      );
    });

    expect(
      await screen.findByText("Disconnected successfully."),
    ).toBeInTheDocument();
    // The stale roster must not outlive the session it was listed through.
    expect(
      await screen.findByText("Connect to see tools."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Search pages")).not.toBeInTheDocument();
  });

  it("archives chats, refreshes recent chats, and redirects to a new chat", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, refetchOnWindowFocus: false },
      },
    });
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
    const refetchQueries = vi.spyOn(queryClient, "refetchQueries");
    const onClose = vi.fn();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        if (String(input).includes("/me/models")) {
          return createJsonResponse([]);
        }
        return new Response(JSON.stringify({ archived_chat_count: 2 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

    renderDialog({ queryClient, onClose });

    fireEvent.click(screen.getByRole("tab", { name: "Data" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive all chats" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm action" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1beta/me/chats/archive_all",
        expect.objectContaining({
          method: "POST",
        }),
      );
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["api", "v1beta", "me", "recent_chats"],
      });
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["api", "v1beta", "me", "chats"],
      });
      expect(refetchQueries).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith("/chat/new", { replace: true });
    });
  });

  it("saves preferences via the generated API helper and refreshes the profile query", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, refetchOnWindowFocus: false },
      },
    });
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
    const onClose = vi.fn();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) =>
        String(input).includes("/me/models")
          ? createJsonResponse([])
          : createJsonResponse(userProfile),
      );

    renderDialog({ queryClient, onClose });

    fireEvent.change(screen.getByLabelText("Nickname"), {
      target: { value: "Maximilian" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const requestCall = fetchMock.mock.calls.find(
        ([url]) => url === "/api/v1beta/me/profile/preferences",
      );

      expect(requestCall).toBeDefined();
      expect(requestCall?.[1]).toEqual(
        expect.objectContaining({
          method: "PUT",
          headers: expect.objectContaining({
            "Content-Type": "application/json",
          }),
        }),
      );
      expect(JSON.parse(String(requestCall?.[1]?.body))).toEqual({
        preference_nickname: "Maximilian",
        preference_job_title: "Product Manager",
        preference_assistant_custom_instructions:
          "Prefer concise bullet points and highlight risks first.",
        preference_assistant_additional_information:
          "I work with enterprise customers in regulated industries.",
        // An unchanged model is omitted so a resolved archived ID is not rewritten.
        // Always sent explicitly, even while the start-screen section is
        // hidden: omitting any of them would let a save wipe the stored state.
        preference_starting_hub_assistant_id: null,
        preference_starting_assistant_id: null,
        preference_starting_assistant_cleared: false,
      });
      expect(invalidateQueries).toHaveBeenCalledWith({
        queryKey: profileQuery({}).queryKey,
      });
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("saves the selected model as the user's default", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        if (String(input).includes("/me/models")) {
          return createJsonResponse([
            {
              chat_provider_id: "model-one",
              model_display_name: "Model One",
            },
            {
              chat_provider_id: "model-two",
              model_display_name: "Model Two",
            },
          ]);
        }
        return createJsonResponse(userProfile);
      });

    renderDialog();

    fireEvent.click(await screen.findByTitle("No default model"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Model Two" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      const requestCall = fetchMock.mock.calls.find(
        ([url]) => url === "/api/v1beta/me/profile/preferences",
      );
      expect(JSON.parse(String(requestCall?.[1]?.body))).toEqual(
        expect.objectContaining({
          preference_default_chat_provider: "model-two",
        }),
      );
    });
  });

  describe("start screen preference", () => {
    // Only the fields the setting actually reads; the response is raw JSON
    // as far as the component is concerned.
    const hubAssistantVersions = [
      {
        hub_assistant_id: "hub-1",
        // The published clone, which also reaches the caller through
        // `GET /assistants` and must not be offered twice.
        assistant_id: "assistant-clone-1",
        assistant: {
          name: "Docs Helper",
          description: "Answers documentation questions",
        },
      },
      {
        hub_assistant_id: "hub-2",
        assistant_id: "assistant-clone-2",
        assistant: { name: "Sales Coach" },
      },
    ];

    const assistants = [
      { id: "assistant-1", name: "My Tuned Assistant", description: "Private" },
      { id: "assistant-clone-1", name: "Docs Helper", description: null },
    ];

    const mockFetchWithHub = () =>
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/me/models")) {
          return createJsonResponse([]);
        }
        if (url.includes("/assistant-hub/config")) {
          return createJsonResponse({
            enabled: true,
            can_review: false,
            categories: [],
            default_share_with_whole_organization: false,
            rating_mode: "stars",
          });
        }
        if (url.includes("/assistant-hub/assistants")) {
          return createJsonResponse({ versions: hubAssistantVersions });
        }
        if (url.includes("/api/v1beta/assistants")) {
          return createJsonResponse(assistants);
        }
        return createJsonResponse(userProfile);
      });

    const findPreferencesPut = (
      fetchMock: ReturnType<typeof mockFetchWithHub>,
    ) =>
      fetchMock.mock.calls.find(
        ([url]) => url === "/api/v1beta/me/profile/preferences",
      );

    it("saves an explicitly picked starting assistant by its hub id", async () => {
      const fetchMock = mockFetchWithHub();

      renderDialog();

      fireEvent.click(
        await screen.findByRole("radio", { name: /A specific assistant/ }),
      );
      fireEvent.click(await screen.findByTitle("Choose an assistant"));
      fireEvent.click(
        await screen.findByRole("menuitem", { name: /Docs Helper/ }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        const requestCall = findPreferencesPut(fetchMock);
        expect(requestCall).toBeDefined();
        expect(JSON.parse(String(requestCall?.[1]?.body))).toEqual(
          expect.objectContaining({
            preference_starting_hub_assistant_id: "hub-1",
            preference_starting_assistant_id: null,
            preference_starting_assistant_cleared: false,
          }),
        );
      });
    });

    it("saves a pick of an assistant that was never published to the hub", async () => {
      const fetchMock = mockFetchWithHub();

      renderDialog({ assistantsEnabled: true });

      fireEvent.click(
        await screen.findByRole("radio", { name: /A specific assistant/ }),
      );
      fireEvent.click(await screen.findByTitle("Choose an assistant"));
      fireEvent.click(
        await screen.findByRole("menuitem", { name: /My Tuned Assistant/ }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        const requestCall = findPreferencesPut(fetchMock);
        expect(requestCall).toBeDefined();
        expect(JSON.parse(String(requestCall?.[1]?.body))).toEqual(
          expect.objectContaining({
            preference_starting_hub_assistant_id: null,
            preference_starting_assistant_id: "assistant-1",
            preference_starting_assistant_cleared: false,
          }),
        );
      });
    });

    it("offers a published hub assistant once, under its hub id", async () => {
      mockFetchWithHub();

      renderDialog({ assistantsEnabled: true });

      fireEvent.click(
        await screen.findByRole("radio", { name: /A specific assistant/ }),
      );
      fireEvent.click(await screen.findByTitle("Choose an assistant"));

      // "Docs Helper" is both a hub entry and the clone in `GET /assistants`.
      expect(
        await screen.findAllByRole("menuitem", { name: /Docs Helper/ }),
      ).toHaveLength(1);
      expect(
        screen.getByRole("menuitem", { name: /My Tuned Assistant/ }),
      ).toBeInTheDocument();
    });

    it("keeps Save disabled until an assistant is actually chosen", async () => {
      mockFetchWithHub();

      renderDialog({
        assistantsEnabled: true,
        profile: {
          ...userProfile,
          preference_starting_assistant_cleared: true,
        },
      });

      fireEvent.click(
        await screen.findByRole("radio", { name: /A specific assistant/ }),
      );

      // Without this, saving would send the same wire values as "Automatic"
      // and silently undo the stored clear.
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

      fireEvent.click(await screen.findByTitle("Choose an assistant"));
      fireEvent.click(
        await screen.findByRole("menuitem", { name: /My Tuned Assistant/ }),
      );

      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });

    it("saves an explicit clear (welcome screen) instead of just a null pick", async () => {
      const fetchMock = mockFetchWithHub();

      renderDialog({
        profile: {
          ...userProfile,
          preference_starting_hub_assistant_id: "hub-1",
        },
      });

      fireEvent.click(
        await screen.findByRole("radio", {
          name: /Always start on the welcome screen/,
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        const requestCall = findPreferencesPut(fetchMock);
        expect(requestCall).toBeDefined();
        expect(JSON.parse(String(requestCall?.[1]?.body))).toEqual(
          expect.objectContaining({
            preference_starting_hub_assistant_id: null,
            preference_starting_assistant_cleared: true,
          }),
        );
      });
    });

    it("returns from cleared to inherit with an explicit cleared=false", async () => {
      const fetchMock = mockFetchWithHub();

      renderDialog({
        profile: {
          ...userProfile,
          preference_starting_assistant_cleared: true,
        },
      });

      fireEvent.click(await screen.findByRole("radio", { name: /Automatic/ }));
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        const requestCall = findPreferencesPut(fetchMock);
        expect(requestCall).toBeDefined();
        expect(JSON.parse(String(requestCall?.[1]?.body))).toEqual(
          expect.objectContaining({
            preference_starting_hub_assistant_id: null,
            preference_starting_assistant_cleared: false,
          }),
        );
      });
    });

    it("preserves a stored pick when an unrelated preference is saved", async () => {
      const fetchMock = mockFetchWithHub();

      renderDialog({
        profile: {
          ...userProfile,
          preference_starting_hub_assistant_id: "hub-1",
        },
      });

      fireEvent.change(screen.getByLabelText("Nickname"), {
        target: { value: "Maximilian" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => {
        const requestCall = findPreferencesPut(fetchMock);
        expect(requestCall).toBeDefined();
        expect(JSON.parse(String(requestCall?.[1]?.body))).toEqual(
          expect.objectContaining({
            preference_nickname: "Maximilian",
            preference_starting_hub_assistant_id: "hub-1",
            preference_starting_assistant_cleared: false,
          }),
        );
      });
    });
  });

  it("can be closed while saving, and a save that fails afterwards still reports in a toast", async () => {
    let respond!: (response: Response) => void;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
      String(input) === "/api/v1beta/me/profile/preferences"
        ? new Promise<Response>((resolve) => {
            respond = resolve;
          })
        : Promise.resolve(createJsonResponse([])),
    );
    const onClose = vi.fn();
    renderDialog({ onClose });

    fireEvent.change(screen.getByLabelText("Nickname"), {
      target: { value: "Maximilian" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Saving..." });

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    respond(createJsonResponse({ message: "boom" }, 500));

    expect(
      await within(screen.getByLabelText("Notifications")).findByText(
        "Could not save preferences. Please try again.",
      ),
    ).toBeInTheDocument();
  });

  it("stays on the open tab and keeps unsaved edits when the profile refreshes", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(createJsonResponse([]));
    const dialog = renderDialog();

    fireEvent.change(screen.getByLabelText("Nickname"), {
      target: { value: "Unsaved edit" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "MCP & Apps" }));
    dialog.update({
      profile: { ...userProfile, client_tool_file_approval: "always_allow" },
    });

    expect(screen.getByRole("tab", { name: "MCP & Apps" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.click(screen.getByRole("tab", { name: "Personalization" }));
    expect(screen.getByLabelText("Nickname")).toHaveValue("Unsaved edit");
  });

  it("fills the fields from a profile that arrives after the dialog opened", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(createJsonResponse([]));
    const dialog = renderDialog({ profile: null });
    expect(screen.getByLabelText("Nickname")).toHaveValue("");

    dialog.update({ profile: userProfile });

    expect(screen.getByLabelText("Nickname")).toHaveValue("Max");
  });

  it("reads the profile again, on the default tab, when reopened", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(createJsonResponse([]));
    const dialog = renderDialog();
    fireEvent.change(screen.getByLabelText("Nickname"), {
      target: { value: "Unsaved edit" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "MCP & Apps" }));

    dialog.update({ isOpen: false });
    dialog.update({
      isOpen: true,
      profile: { ...userProfile, preference_nickname: "Maximilian" },
    });

    expect(
      screen.getByRole("tab", { name: "Personalization" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Nickname")).toHaveValue("Maximilian");
  });

  it("shows a save error when updating preferences fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      createJsonResponse({ message: "boom" }, 500),
    );

    renderDialog();

    fireEvent.change(screen.getByLabelText("Nickname"), {
      target: { value: "Maximilian" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        screen.getByText("Could not save preferences. Please try again."),
      ).toBeInTheDocument();
    });
  });
});

describe("UserPreferencesDialog on a narrow screen", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 639.98px)",
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    }));
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      createJsonResponse([]),
    );
  });

  it("lists the tabs as pages, opens one and goes back to the list", () => {
    renderDialog();

    const dialog = screen.getByRole("dialog", { name: "Preferences" });
    expect(dialog).toHaveAttribute("data-placement", "fullscreen");
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Back to Preferences" }),
    ).toBeNull();
    const list = screen.getByRole("list", { name: "Preferences" });
    expect(
      within(list)
        .getAllByRole("button")
        .map((row) => row.textContent),
    ).toEqual(["Personalization", "Appearance", "MCP & Apps", "Data"]);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    fireEvent.click(within(list).getByRole("button", { name: "Appearance" }));

    expect(screen.getByRole("dialog", { name: "Appearance" })).toBeVisible();
    const back = screen.getByRole("button", { name: "Back to Preferences" });
    expect(back).toHaveFocus();
    expect(screen.queryByRole("list", { name: "Preferences" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Color mode" })).toBeVisible();
    expect(screen.getByLabelText("Nickname")).not.toBeVisible();
    // The hook the in-app grouped look paints; no tab panel without tabs.
    const page = screen
      .getByRole("heading", { name: "Color mode" })
      .closest("section[id]");
    expect(page).toHaveAttribute("data-ui", "settings-page");
    expect(page).not.toHaveAttribute("role");

    fireEvent.click(back);

    expect(screen.getByRole("dialog", { name: "Preferences" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Appearance" })).toHaveFocus();
    expect(screen.queryByRole("heading", { name: "Color mode" })).toBeNull();
  });

  it("keeps focus in the dialog after a tap, on the dialog rather than a button", () => {
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: "Appearance" }), {
      detail: 1,
    });

    const page = screen.getByRole("dialog", { name: "Appearance" });
    expect(page).toHaveFocus();

    fireEvent.click(
      screen.getByRole("button", { name: "Back to Preferences" }),
      { detail: 1 },
    );

    expect(screen.getByRole("dialog", { name: "Preferences" })).toHaveFocus();
  });

  it("keeps unsaved edits across the list and shows Save on their page only", () => {
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: "Personalization" }));
    fireEvent.change(screen.getByLabelText("Nickname"), {
      target: { value: "Max" },
    });
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    fireEvent.click(
      screen.getByRole("button", { name: "Back to Preferences" }),
    );
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Personalization" }));
    expect(screen.getByLabelText("Nickname")).toHaveValue("Max");
  });

  it("names a page once, in the title", () => {
    renderDialog();

    fireEvent.click(screen.getByRole("button", { name: "MCP & Apps" }));

    expect(screen.getAllByRole("heading", { name: "MCP & Apps" })).toHaveLength(
      1,
    );
  });

  it("opens on the page a link asks for, with the list one step back", () => {
    renderDialog({ initialTab: "data" });

    expect(screen.getByRole("dialog", { name: "Data" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Archive all chats" }),
    ).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: "Back to Preferences" }),
    );
    expect(screen.getByRole("list", { name: "Preferences" })).toBeVisible();
  });

  it("starts on the list again each time it opens", () => {
    const view = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Appearance" }));

    view.update({ isOpen: false });
    view.update({ isOpen: true });

    expect(screen.getByRole("dialog", { name: "Preferences" })).toBeVisible();
    expect(screen.getByRole("list", { name: "Preferences" })).toBeVisible();
  });
});
