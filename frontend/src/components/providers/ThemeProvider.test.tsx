import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/env", () => ({
  env: vi.fn(),
}));

const mockSystemTextScale = vi.fn<() => number | null>(() => null);
vi.mock("@/lib/systemTextSize", () => ({
  systemTextScale: () => mockSystemTextScale(),
}));

import { env } from "@/app/env";
import { Logo } from "@/components/ui/Logo";
import { installHostShell, removeHostShell } from "@/test/hostShellStub";

import {
  __resetThemeAssetProbeCache,
  TEXT_SIZE_LOCAL_STORAGE_KEY,
  THEME_MODE_LOCAL_STORAGE_KEY,
  ThemeProvider,
  useTheme,
} from "./ThemeProvider";

import type { Env } from "@/app/env";
import type { CustomThemeConfig } from "@/utils/themeUtils";

const mockEnv = env as ReturnType<typeof vi.fn>;

const createMockEnv = (overrides: Partial<Env> = {}): Env => ({
  apiRootUrl: "http://localhost:3000",
  frontendPlatform: "common",
  frontendPublicBasePath: "/public/common",
  commonPublicBasePath: "/public/common",
  themeCustomerName: null,
  themeTranslationLocales: null,
  translationOverrideLocales: null,
  themeStartConfig: null,
  faviconPath: "/favicon.svg",
  themePath: null,
  themeConfigPath: null,
  themeLogoPath: null,
  themeLogoDarkPath: null,
  themeAssistantAvatarPath: null,
  msalClientId: null,
  msalAuthority: null,
  disableUpload: false,
  disableChatInputAutofocus: false,
  chatInputEmptyStateLayout: "bottom",
  disableLogout: false,
  assistantsEnabled: false,
  assistantsDelegationEnabled: false,
  assistantsDelegationAllowBackground: false,
  assistantsDelegationDedicatedPicker: false,
  delegationTasksEnabled: false,
  delegationTasksAllowAsync: false,
  assistantsShowRecentItems: false,
  assistantsShowRecentItemsCollapsible: false,
  assistantContextWarningThreshold: 0.5,
  assistantContextFileContributorThreshold: 0.05,
  assistantsMaxSystemPromptLength: null,
  starterPromptsEnabled: false,
  promptOptimizerEnabled: false,
  sharepointEnabled: false,
  sharepointShowDisclaimer: false,
  chatSharingEnabled: false,
  messageEditingEnabled: true,
  messageRegenerationEnabled: true,
  chatHistoryFiltersEnabled: true,
  messageFeedbackEnabled: false,
  messageFeedbackCommentsEnabled: false,
  showVerboseAssistantErrors: false,
  showCopyErrorReport: true,
  errorReportTemplate: "{{error}}",
  errorReportEnvironment: "test",
  userPreferencesEnabled: true,
  userPreferencesDataTabEnabled: true,
  mcpServersTabEnabled: false,
  messageFeedbackEditTimeLimitSeconds: null,
  maxUploadSizeBytes: 52428800,
  audioTranscriptionEnabled: false,
  audioTranscriptionMaxRecordingDurationSeconds: 1200,
  audioDictationEnabled: false,
  audioDictationMaxRecordingDurationSeconds: 1200,
  audioConversationalEnabled: false,
  audioConversationalMaxRecordingDurationSeconds: 1200,
  sidebarCollapsedMode: "hidden",
  sidebarLogoPath: null,
  sidebarLogoDarkPath: null,
  sidebarChatHistoryShowMetadata: true,
  maskReasoningTraceText: false,
  desktopSidecarSettingsTabEnabled: false,
  scheduledEnabled: false,
  teamsAppName: null,
  ...overrides,
});

const mockTheme: CustomThemeConfig = {
  name: "Test Theme",
  theme: {},
};

const createMatchMedia = (matches: boolean): typeof window.matchMedia =>
  vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));

describe("ThemeProvider", () => {
  beforeEach(() => {
    mockEnv.mockReturnValue(createMockEnv());
    global.fetch = vi.fn();
    window.matchMedia = createMatchMedia(false);
    localStorage.clear();
    __resetThemeAssetProbeCache();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    document
      .querySelectorAll(
        'link[data-theme-fonts="true"], link[data-theme-styles="true"], style[data-theme-vars="true"]',
      )
      .forEach((node) => node.remove());
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-theme-name");
    document.documentElement.removeAttribute("data-text-size");
    document.documentElement.removeAttribute("style");
  });

  it.each([false, true])(
    "resolves shared Office branding beside the loaded theme (declared: %s)",
    async (declared) => {
      const base = "/public/common/custom-theme/acme";
      mockEnv.mockReturnValue(
        createMockEnv({
          frontendPlatform: "platform-office-addin",
          frontendPublicBasePath: "/public/platform-office-addin",
          themeCustomerName: "acme",
        }),
      );
      const theme: CustomThemeConfig = {
        ...mockTheme,
        ...(declared
          ? {
              logo: { path: "./brand.svg", darkPath: "./brand-dark.svg" },
              assets: {
                assistantAvatar: {
                  path: "avatar.svg",
                  darkPath: "avatar-dark.svg",
                },
                sidebarLogo: {
                  path: "sidebar.svg",
                  darkPath: "sidebar-dark.svg",
                },
              },
            }
          : {}),
        icons: { navigation: { chat: "./chat.svg" } },
      };
      const files = new Set(
        [
          "logo.svg",
          "logo-dark.svg",
          "assistant-avatar.svg",
          "sidebar-logo.svg",
          "sidebar-logo-dark.svg",
        ].map((name) => `${base}/${name}`),
      );
      global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "HEAD")
          return {
            ok: files.has(url),
            headers: new Headers({ "content-type": "image/svg+xml" }),
          };
        return { ok: url === `${base}/theme.json`, json: async () => theme };
      }) as unknown as typeof fetch;
      const Probe = () => {
        const { assetPaths, iconMappings, setThemeMode } = useTheme();
        return (
          <>
            <Logo alt="brand" />
            <span data-testid="sidebar">{assetPaths.sidebarLogo}</span>
            <span data-testid="avatar">{assetPaths.assistantAvatar}</span>
            <span data-testid="chat-icon">
              {iconMappings?.navigation?.chat}
            </span>
            <button onClick={() => setThemeMode("dark")}>dark</button>
          </>
        );
      };
      render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
      await waitFor(() => {
        expect(screen.getByAltText("brand")).toHaveAttribute(
          "src",
          `${base}/${declared ? "brand" : "logo"}.svg`,
        );
        expect(screen.getByTestId("sidebar")).toHaveTextContent(
          `${base}/${declared ? "sidebar" : "sidebar-logo"}.svg`,
        );
        expect(screen.getByTestId("avatar")).toHaveTextContent(
          `${base}/${declared ? "avatar" : "assistant-avatar"}.svg`,
        );
        expect(screen.getByTestId("chat-icon")).toHaveTextContent(
          `${base}/chat.svg`,
        );
      });
      fireEvent.click(screen.getByText("dark"));
      await waitFor(() => {
        expect(screen.getByAltText("brand")).toHaveAttribute(
          "src",
          `${base}/${declared ? "brand" : "logo"}-dark.svg`,
        );
        expect(screen.getByTestId("sidebar")).toHaveTextContent(
          `${base}/${declared ? "sidebar" : "sidebar-logo"}-dark.svg`,
        );
        expect(screen.getByTestId("avatar")).toHaveTextContent(
          `${base}/${declared ? "avatar-dark" : "assistant-avatar"}.svg`,
        );
      });
    },
  );

  it("uses explicit logo overrides ahead of theme declarations in each mode", async () => {
    mockEnv.mockReturnValue(
      createMockEnv({
        themeConfigPath: "/brand/theme.json",
        themeLogoPath: "/override.svg",
        themeLogoDarkPath: "/override-dark.svg",
      }),
    );
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ...mockTheme,
        logo: { path: "./declared.svg" },
        assets: { assistantAvatar: null, sidebarLogo: null },
      }),
    })) as unknown as typeof fetch;
    const Probe = () => {
      const { setThemeMode } = useTheme();
      return (
        <>
          <Logo alt="brand" />
          <button onClick={() => setThemeMode("dark")}>dark</button>
        </>
      );
    };
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByAltText("brand")).toHaveAttribute(
        "src",
        "/override.svg",
      ),
    );
    fireEvent.click(screen.getByText("dark"));
    await waitFor(() =>
      expect(screen.getByAltText("brand")).toHaveAttribute(
        "src",
        "/override-dark.svg",
      ),
    );
  });

  it("falls back from a missing platform convention file to the shared theme", async () => {
    const platform = "/public/platform-office-addin/custom-theme/acme";
    const common = "/public/common/custom-theme/acme";
    mockEnv.mockReturnValue(
      createMockEnv({
        frontendPlatform: "platform-office-addin",
        frontendPublicBasePath: "/public/platform-office-addin",
        themeCustomerName: "acme",
      }),
    );
    global.fetch = vi.fn(async (url: string, init?: RequestInit) =>
      init?.method === "HEAD"
        ? {
            ok: url === `${common}/logo.svg`,
            headers: new Headers({ "content-type": "image/svg+xml" }),
          }
        : { ok: url === `${platform}/theme.json`, json: async () => mockTheme },
    ) as unknown as typeof fetch;
    render(
      <ThemeProvider>
        <Logo alt="brand" />
      </ThemeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByAltText("brand")).toHaveAttribute(
        "src",
        `${common}/logo.svg`,
      ),
    );
  });

  it("loads sibling fonts.css and theme.css beside the resolved theme.json path", async () => {
    mockEnv.mockReturnValue(
      createMockEnv({
        themeConfigPath: "/custom/brand/theme.json",
      }),
    );

    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => mockTheme,
    });

    const { unmount } = render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(
        document.querySelector('link[data-theme-fonts="true"]'),
      ).toHaveAttribute("href", "/custom/brand/fonts.css");
    });

    await waitFor(() => {
      expect(
        document.querySelector('style[data-theme-vars="true"]'),
      ).not.toBeNull();
    });

    expect(
      document.querySelector('link[data-theme-styles="true"]'),
    ).toHaveAttribute("href", "/custom/brand/theme.css");

    const stylesheetMarkers = Array.from(
      document.head.querySelectorAll(
        'link[data-theme-fonts="true"], style[data-theme-vars="true"], link[data-theme-styles="true"]',
      ),
    ).map((node) =>
      node instanceof HTMLLinkElement
        ? node.hasAttribute("data-theme-fonts")
          ? "fonts"
          : "theme"
        : "vars",
    );

    expect(stylesheetMarkers).toEqual(["fonts", "vars", "theme"]);

    unmount();

    expect(document.querySelector('link[data-theme-fonts="true"]')).toBeNull();
    expect(document.querySelector('link[data-theme-styles="true"]')).toBeNull();
    expect(document.querySelector('style[data-theme-vars="true"]')).toBeNull();
  });

  it("is ready only once the theme's style sheets have loaded", async () => {
    mockEnv.mockReturnValue(
      createMockEnv({ themeConfigPath: "/custom/brand/theme.json" }),
    );
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () => mockTheme,
    });
    const Ready = () => (
      <div>{useTheme().isThemeReady ? "ready" : "waiting"}</div>
    );

    render(
      <ThemeProvider>
        <Ready />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(
        document.querySelector('link[data-theme-styles="true"]'),
      ).not.toBeNull();
    });
    expect(screen.getByText("waiting")).toBeInTheDocument();

    fireEvent.load(document.querySelector('link[data-theme-fonts="true"]')!);
    expect(screen.getByText("waiting")).toBeInTheDocument();
    fireEvent.error(document.querySelector('link[data-theme-styles="true"]')!);
    expect(await screen.findByText("ready")).toBeInTheDocument();
  });

  it("is ready only once the theme's text fonts have loaded", async () => {
    const pending: Array<(value: FontFace[]) => void> = [];
    const load = vi.fn(
      (_font: string) =>
        new Promise<FontFace[]>((resolve) => pending.push(resolve)),
    );
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load },
    });
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 404,
    });
    const Ready = () => (
      <div>{useTheme().isThemeReady ? "ready" : "waiting"}</div>
    );

    try {
      render(
        <ThemeProvider>
          <Ready />
        </ThemeProvider>,
      );

      await waitFor(() => expect(load).toHaveBeenCalled());
      expect(load.mock.calls.map(([font]) => font)).toEqual([
        "400 1em Geist Variable",
        "600 1em Geist Variable",
      ]);
      expect(screen.getByText("waiting")).toBeInTheDocument();
      pending.forEach((resolve) => resolve([]));
      expect(await screen.findByText("ready")).toBeInTheDocument();
    } finally {
      delete (document as { fonts?: unknown }).fonts;
    }
  });

  it("shows the page after three seconds when the theme never answers, without the start colour", () => {
    vi.useFakeTimers();
    const start = document.createElement("style");
    start.id = "erato-start-colors";
    document.head.appendChild(start);
    try {
      (global.fetch as ReturnType<typeof vi.fn>).mockReturnValue(
        new Promise(() => {}),
      );
      const Ready = () => (
        <div>{useTheme().isThemeReady ? "ready" : "waiting"}</div>
      );
      render(
        <ThemeProvider>
          <Ready />
        </ThemeProvider>,
      );

      act(() => vi.advanceTimersByTime(2900));
      expect(screen.getByText("waiting")).toBeInTheDocument();
      expect(start.isConnected).toBe(true);
      act(() => vi.advanceTimersByTime(100));
      expect(screen.getByText("ready")).toBeInTheDocument();
      expect(start.isConnected).toBe(false);
    } finally {
      start.remove();
      vi.useRealTimers();
    }
  });

  it("waits for slow theme fonts no longer than its font budget", async () => {
    const load = vi.fn(() => new Promise<FontFace[]>(() => {}));
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load },
    });
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 404,
    });
    const Ready = () => (
      <div>{useTheme().isThemeReady ? "ready" : "waiting"}</div>
    );

    try {
      render(
        <ThemeProvider>
          <Ready />
        </ThemeProvider>,
      );
      await waitFor(() => expect(load).toHaveBeenCalled());
      const fontsAskedAt = Date.now();
      expect(screen.getByText("waiting")).toBeInTheDocument();

      expect(
        await screen.findByText("ready", undefined, { timeout: 1500 }),
      ).toBeInTheDocument();
      expect(Date.now() - fontsAskedAt).toBeLessThan(1000);
    } finally {
      delete (document as { fonts?: unknown }).fonts;
    }
  });

  it("keeps the page's start colour until the loaded theme replaces it", async () => {
    const start = document.createElement("style");
    start.id = "erato-start-colors";
    document.head.appendChild(start);
    let answer: (value: unknown) => void = () => {};
    (global.fetch as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );

    render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );
    await waitFor(() => {
      expect(
        document.querySelector('style[data-theme-vars="true"]'),
      ).not.toBeNull();
    });
    expect(start.isConnected).toBe(true);

    answer({
      ok: true,
      json: async () => ({
        name: "Brand",
        theme: { light: { colors: { shell: { page: "#123456" } } } },
      }),
    });

    await waitFor(() => expect(start.isConnected).toBe(false));
    expect(
      document.querySelector('style[data-theme-vars="true"]')?.textContent,
    ).toContain("--theme-shell-page: #123456;");
  });

  it("derives stylesheet paths from the theme.json path that actually loaded after fallback", async () => {
    mockEnv.mockReturnValue(
      createMockEnv({
        themeConfigPath: "/broken/theme.json",
        themePath: "/themes/customer",
      }),
    );

    (global.fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: false,
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => mockTheme,
      });

    render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(
        document.querySelector('link[data-theme-fonts="true"]'),
      ).toHaveAttribute("href", "/themes/customer/fonts.css");
    });

    expect(
      document.querySelector('link[data-theme-styles="true"]'),
    ).toHaveAttribute("href", "/themes/customer/theme.css");
    expect(global.fetch).toHaveBeenNthCalledWith(1, "/broken/theme.json");
    expect(global.fetch).toHaveBeenNthCalledWith(
      2,
      "/themes/customer/theme.json",
    );
  });

  it("keeps its variables while the theme changes, for what reads them then", async () => {
    const present: boolean[] = [];
    function Reader() {
      const { theme, setThemeMode } = useTheme();
      useEffect(() => {
        present.push(
          document.querySelector('style[data-theme-vars="true"]') !== null,
        );
      }, [theme]);
      return <button onClick={() => setThemeMode("dark")}>dark</button>;
    }
    render(
      <ThemeProvider>
        <Reader />
      </ThemeProvider>,
    );
    await waitFor(() =>
      expect(
        document.querySelector('style[data-theme-vars="true"]'),
      ).not.toBeNull(),
    );
    const before = present.length;

    fireEvent.click(screen.getByRole("button", { name: "dark" }));

    await waitFor(() =>
      expect(document.documentElement).toHaveAttribute("data-theme", "dark"),
    );
    await waitFor(() => expect(present.length).toBeGreaterThan(before));
    expect(present.slice(before)).not.toContain(false);
  });

  it("writes the explicit dark mode to documentElement data-theme", async () => {
    localStorage.setItem(THEME_MODE_LOCAL_STORAGE_KEY, "dark");

    render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    });
  });

  it("writes the system dark mode to documentElement data-theme", async () => {
    const matchMedia = createMatchMedia(true);
    window.matchMedia = matchMedia;
    localStorage.setItem(THEME_MODE_LOCAL_STORAGE_KEY, "system");

    render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    });

    expect(matchMedia).toHaveBeenCalledWith("(prefers-color-scheme: dark)");
  });

  it("writes the expanded token surface to CSS variables", async () => {
    mockEnv.mockReturnValue(
      createMockEnv({
        themeConfigPath: "/custom/brand/theme.json",
      }),
    );

    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () =>
        ({
          ...mockTheme,
          theme: {
            light: {
              colors: {
                action: {
                  primary: {
                    background: "#312e81",
                    foreground: "#eef2ff",
                    hover: "#4338ca",
                  },
                },
                border: {
                  primary: "#c4b5fd",
                },
                shell: {
                  page: "#f5f3ff",
                  modal: "#ffffff",
                },
                focus: {
                  errorRing: "rgba(127, 29, 29, 0.24)",
                },
                message: {
                  assistant: "#ede9fe",
                },
                diff: {
                  added: { foreground: "#115533", background: "#e0ffee" },
                },
                code: {
                  inline: {
                    background: "#eef2ff",
                    foreground: "#312e81",
                    border: "#c7d2fe",
                  },
                  block: {
                    background: "#ffffff",
                    foreground: "#1e1b4b",
                    border: "#c7d2fe",
                  },
                  syntax: {
                    keyword: "#4338ca",
                    string: "#047857",
                  },
                },
                overlay: {
                  modal: "rgba(76, 29, 149, 0.32)",
                },
              },
              radius: {
                shell: "1.25rem",
                dropdown: "0.75rem",
                card: "1.5rem",
              },
              elevation: {
                dropdown: "0 16px 32px rgba(15, 23, 42, 0.18)",
              },
              spacing: {
                dropdown: {
                  chromePadding: "0.375rem",
                },
                modal: {
                  closeButtonPadding: "0.375rem",
                },
              },
              layout: {
                chat: {
                  inputMaxWidth: "60rem",
                },
                dropdown: {
                  minWidth: "14rem",
                  wideWidth: "22rem",
                  viewportMargin: "12px",
                },
                modal: {
                  backdropBlur: "6px",
                  maxHeight: "85vh",
                  maxWidth: "44rem",
                  viewportMargin: "1.5rem",
                },
                sidebar: {
                  width: "20rem",
                },
              },
              typography: {
                fontFamily: {
                  heading: "IBM Plex Sans",
                  mono: "IBM Plex Mono",
                },
                fontSize: {
                  base: "1.0625rem",
                },
                lineHeight: {
                  base: "1.625rem",
                },
                letterSpacing: {
                  xl: "-0.02em",
                },
                fontWeight: {
                  semibold: "650",
                },
              },
            },
          },
        }) satisfies CustomThemeConfig,
    });

    render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );

    const getThemeVarsStyle = () =>
      document.querySelector<HTMLStyleElement>('style[data-theme-vars="true"]');

    await waitFor(() => {
      expect(getThemeVarsStyle()?.textContent).toContain(
        "--theme-shell-page: #f5f3ff;",
      );
    });

    const varsCss = getThemeVarsStyle()?.textContent ?? "";

    expect(varsCss).toContain("--theme-action-primary-bg: #312e81;");
    expect(varsCss).toContain("--theme-action-primary-fg: #eef2ff;");
    expect(varsCss).toContain("--theme-action-primary-hover: #4338ca;");
    expect(varsCss).toContain("--theme-border-primary: #c4b5fd;");
    expect(varsCss).toContain("--theme-border-field: #d1d5db;");
    expect(varsCss).toContain("--theme-border-field-focus: #6b7280;");
    expect(varsCss).toContain("--theme-border-chat-input: #d1d5db;");
    expect(varsCss).toContain("--theme-border-chat-input-focus: #6b7280;");
    expect(varsCss).toContain("--theme-border-dropdown: #d1d5db;");
    expect(varsCss).toContain("--theme-border-media: #d1d5db;");
    expect(varsCss).toContain("--theme-border-attachment: #d1d5db;");
    expect(varsCss).toContain("--theme-shell-modal: #ffffff;");
    expect(varsCss).toContain(
      "--theme-focus-ring-error: rgba(127, 29, 29, 0.24);",
    );
    expect(varsCss).toContain("--theme-message-assistant: #ede9fe;");
    expect(varsCss).toContain("--theme-diff-added-fg: #115533;");
    expect(varsCss).toContain("--theme-diff-added-bg: #e0ffee;");
    expect(varsCss).toContain("--theme-diff-removed-fg: #91354b;");
    expect(varsCss).toContain("--theme-diff-removed-bg: #fbe9ed;");
    expect(varsCss).toContain("--theme-code-inline-bg: #eef2ff;");
    expect(varsCss).toContain("--theme-code-inline-fg: #312e81;");
    expect(varsCss).toContain("--theme-code-inline-border: #c7d2fe;");
    expect(varsCss).toContain("--theme-code-block-bg: #ffffff;");
    expect(varsCss).toContain("--theme-code-block-fg: #1e1b4b;");
    expect(varsCss).toContain("--theme-code-block-border: #c7d2fe;");
    expect(varsCss).toContain("--theme-code-syntax-keyword: #4338ca;");
    expect(varsCss).toContain("--theme-code-syntax-string: #047857;");
    expect(varsCss).toContain(
      "--theme-overlay-modal: rgba(76, 29, 149, 0.32);",
    );
    expect(varsCss).toContain("--theme-radius-shell: 1.25rem;");
    expect(varsCss).toContain("--theme-radius-dropdown: 0.75rem;");
    expect(varsCss).toContain("--theme-radius-card: 1.5rem;");
    expect(varsCss).toContain(
      "--theme-elevation-dropdown: 0 16px 32px rgba(15, 23, 42, 0.18);",
    );
    expect(varsCss).toContain(
      "--theme-spacing-dropdown-chrome-padding: 0.375rem;",
    );
    expect(varsCss).toContain(
      "--theme-spacing-modal-close-button-padding: 0.375rem;",
    );
    expect(varsCss).toContain("--theme-layout-chat-input-max-width: 60rem;");
    expect(varsCss).toContain("--theme-layout-dropdown-min-width: 14rem;");
    expect(varsCss).toContain("--theme-layout-dropdown-wide-width: 22rem;");
    expect(varsCss).toContain("--theme-layout-dropdown-viewport-margin: 12px;");
    expect(varsCss).toContain("--theme-layout-modal-backdrop-blur: 6px;");
    expect(varsCss).toContain("--theme-layout-modal-max-height: 85vh;");
    expect(varsCss).toContain("--theme-layout-modal-max-width: 44rem;");
    expect(varsCss).toContain("--theme-layout-modal-viewport-margin: 1.5rem;");
    expect(varsCss).toContain("--theme-layout-sidebar-width: 20rem;");
    expect(varsCss).toContain("--theme-font-heading: IBM Plex Sans;");
    expect(varsCss).toContain("--theme-font-mono: IBM Plex Mono;");
    expect(varsCss).toContain("--theme-font-size-base: 1.0625rem;");
    expect(varsCss).toContain("--theme-line-height-base: 1.625rem;");
    expect(varsCss).toContain("--theme-letter-spacing-xl: -0.02em;");
    expect(varsCss).toContain("--theme-font-weight-semibold: 650;");
  });

  it("maps legacy theme fields into the expanded token surface", async () => {
    mockEnv.mockReturnValue(
      createMockEnv({
        themeConfigPath: "/custom/brand/theme.json",
      }),
    );

    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () =>
        ({
          ...mockTheme,
          theme: {
            light: {
              borderRadius: "1rem",
              colors: {
                background: {
                  primary: "#f5f7f4",
                  secondary: "#edf2ee",
                  tertiary: "#e4ebe5",
                  sidebar: "#eff4ef",
                  hover: "#dde7df",
                  selected: "#d4e3d7",
                },
                border: {
                  default: "#cfddd1",
                },
                messageItem: {
                  hover: "#c8d9cc",
                },
              },
            },
          },
        }) satisfies CustomThemeConfig,
    });

    render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );

    const getThemeVarsStyle = () =>
      document.querySelector<HTMLStyleElement>('style[data-theme-vars="true"]');

    await waitFor(() => {
      expect(getThemeVarsStyle()?.textContent).toContain(
        "--theme-shell-page: #edf2ee;",
      );
    });

    const varsCss = getThemeVarsStyle()?.textContent ?? "";

    expect(varsCss).toContain("--theme-shell-chat-input: #e4ebe5;");
    expect(varsCss).toContain("--theme-shell-sidebar-selected: #d4e3d7;");
    expect(varsCss).toContain("--theme-message-hover: #c8d9cc;");
    expect(varsCss).toContain("--theme-border-primary: #cfddd1;");
    expect(varsCss).toContain("--theme-border-subtle: #cfddd1;");
    expect(varsCss).toContain("--theme-border-field: #cfddd1;");
    expect(varsCss).toContain("--theme-border-chat-input: #cfddd1;");
    expect(varsCss).toContain("--theme-border-dropdown: #cfddd1;");
    expect(varsCss).toContain("--theme-border-media: #cfddd1;");
    expect(varsCss).toContain("--theme-border-attachment: #cfddd1;");
    expect(varsCss).toContain("--theme-border-field-focus: #6b7280;");
    expect(varsCss).toContain("--theme-border-chat-input-focus: #6b7280;");
    expect(varsCss).toContain("--theme-radius-shell: 1rem;");
  });
  it("marks a theme that keeps its own shapes in the app", async () => {
    mockEnv.mockReturnValue(
      createMockEnv({ themeConfigPath: "/custom/brand/theme.json" }),
    );
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      json: async () =>
        ({
          ...mockTheme,
          shapes: "theme",
        }) satisfies CustomThemeConfig,
    });

    const { unmount } = render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );
    expect(document.documentElement).not.toHaveAttribute("data-theme-shapes");

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute(
        "data-theme-shapes",
        "theme",
      );
    });
    unmount();
    expect(document.documentElement).not.toHaveAttribute("data-theme-shapes");
  });

  it("applies a persisted text size to documentElement", () => {
    localStorage.setItem(TEXT_SIZE_LOCAL_STORAGE_KEY, "large");

    render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );

    expect(document.documentElement).toHaveAttribute("data-text-size", "large");
  });

  it("follows the device's text size inside an app, whatever size was chosen", () => {
    localStorage.setItem(TEXT_SIZE_LOCAL_STORAGE_KEY, "large");
    installHostShell({});
    mockSystemTextScale.mockReturnValue(21 / 17);
    const Probe = () => {
      const { followsSystemTextSize } = useTheme();
      return <span>{followsSystemTextSize ? "follows" : "own"}</span>;
    };

    try {
      const { unmount } = render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
      const root = document.documentElement;
      expect(screen.getByText("follows")).toBeInTheDocument();
      expect(root).toHaveAttribute("data-text-size", "system");
      expect(root.style.getPropertyValue("--system-text-scale")).toBe(
        String(21 / 17),
      );

      // Changed in the device's settings while the app was in the background.
      mockSystemTextScale.mockReturnValue(19 / 17);
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(root.style.getPropertyValue("--system-text-scale")).toBe(
        String(19 / 17),
      );

      unmount();
      expect(root).not.toHaveAttribute("data-text-size");
      expect(root.style.getPropertyValue("--system-text-scale")).toBe("");
    } finally {
      removeHostShell();
      mockSystemTextScale.mockReturnValue(null);
    }
  });

  it("keeps Erato's own text size in an app whose engine cannot report the device's", () => {
    localStorage.setItem(TEXT_SIZE_LOCAL_STORAGE_KEY, "large");
    installHostShell({});
    try {
      render(
        <ThemeProvider>
          <div>content</div>
        </ThemeProvider>,
      );
      expect(document.documentElement).toHaveAttribute(
        "data-text-size",
        "large",
      );
    } finally {
      removeHostShell();
    }
  });

  it("sets no text-size attribute for the default or an unknown stored size", () => {
    const { unmount } = render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );
    expect(document.documentElement).not.toHaveAttribute("data-text-size");
    unmount();

    localStorage.setItem(TEXT_SIZE_LOCAL_STORAGE_KEY, "huge");
    render(
      <ThemeProvider>
        <div>content</div>
      </ThemeProvider>,
    );
    expect(document.documentElement).not.toHaveAttribute("data-text-size");
  });

  it("persists a chosen text size unless persistence is disabled", () => {
    const Chooser = () => {
      const { setTextSize } = useTheme();
      return (
        <button type="button" onClick={() => setTextSize("x-large")}>
          choose
        </button>
      );
    };

    const { unmount } = render(
      <ThemeProvider>
        <Chooser />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "choose" }));
    expect(document.documentElement).toHaveAttribute(
      "data-text-size",
      "x-large",
    );
    expect(localStorage.getItem(TEXT_SIZE_LOCAL_STORAGE_KEY)).toBe("x-large");
    unmount();
    expect(document.documentElement).not.toHaveAttribute("data-text-size");

    localStorage.clear();
    render(
      <ThemeProvider persistTextSize={false}>
        <Chooser />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "choose" }));
    expect(document.documentElement).toHaveAttribute(
      "data-text-size",
      "x-large",
    );
    expect(localStorage.getItem(TEXT_SIZE_LOCAL_STORAGE_KEY)).toBeNull();
  });
  describe("optional theme assets", () => {
    const THEME_URL = "/public/common/custom-theme/acme/theme.json";
    const AVATAR_URL = "/public/common/custom-theme/acme/assistant-avatar.svg";

    /**
     * Routes by URL rather than call order, so an added or removed request
     * cannot silently shift which response a call receives.
     */
    const mockFetchRoutes = (options: {
      theme: CustomThemeConfig;
      existingFiles?: string[];
    }) => {
      const existing = new Set(options.existingFiles ?? []);
      global.fetch = vi.fn((url: string, init?: { method?: string }) => {
        if (init?.method === "HEAD") {
          return Promise.resolve({
            ok: existing.has(url),
            headers: new Headers({ "content-type": "image/svg+xml" }),
          });
        }
        if (url === THEME_URL) {
          return Promise.resolve({ ok: true, json: () => options.theme });
        }
        return Promise.resolve({ ok: false });
      }) as unknown as typeof fetch;
    };

    const AssetProbe = () => {
      const { assetPaths } = useTheme();
      return (
        <div data-testid="avatar-path">
          {assetPaths.assistantAvatar ?? "none"}
        </div>
      );
    };

    const renderWithTheme = () =>
      render(
        <ThemeProvider>
          <AssetProbe />
        </ThemeProvider>,
      );

    const requestedUrls = () =>
      (global.fetch as ReturnType<typeof vi.fn>).mock.calls.map(([url]) =>
        String(url),
      );

    beforeEach(() => {
      mockEnv.mockReturnValue(createMockEnv({ themeCustomerName: "acme" }));
    });

    it("never requests an asset the theme declares as absent", async () => {
      mockFetchRoutes({
        theme: { ...mockTheme, assets: { assistantAvatar: null } },
      });

      renderWithTheme();

      await waitFor(() => {
        expect(screen.getByTestId("avatar-path")).toHaveTextContent("none");
      });

      // The whole point of the declaration: no probe, no <img>, no 404.
      expect(
        requestedUrls().some((url) => url.includes("assistant-avatar")),
      ).toBe(false);
    });

    it("trusts a declared path without probing for it", async () => {
      mockFetchRoutes({
        theme: {
          ...mockTheme,
          assets: { assistantAvatar: { path: "./brand/avatar.svg" } },
        },
      });

      renderWithTheme();

      await waitFor(() => {
        expect(screen.getByTestId("avatar-path")).toHaveTextContent(
          "/public/common/custom-theme/acme/brand/avatar.svg",
        );
      });

      expect(requestedUrls().some((url) => url.includes("avatar.svg"))).toBe(
        false,
      );
    });

    it("uses the dark variant of a declared asset in dark mode", async () => {
      localStorage.setItem(THEME_MODE_LOCAL_STORAGE_KEY, "dark");
      mockFetchRoutes({
        theme: {
          ...mockTheme,
          assets: {
            assistantAvatar: {
              path: "./avatar.svg",
              darkPath: "./avatar-dark.svg",
            },
          },
        },
      });

      renderWithTheme();

      await waitFor(() => {
        expect(screen.getByTestId("avatar-path")).toHaveTextContent(
          "/public/common/custom-theme/acme/avatar-dark.svg",
        );
      });
    });

    it("falls back to the filename convention when nothing is declared", async () => {
      mockFetchRoutes({ theme: mockTheme, existingFiles: [AVATAR_URL] });

      renderWithTheme();

      await waitFor(() => {
        expect(screen.getByTestId("avatar-path")).toHaveTextContent(AVATAR_URL);
      });
    });

    it("probes a convention asset once per page, not once per mount", async () => {
      mockFetchRoutes({ theme: mockTheme });

      const first = renderWithTheme();
      await waitFor(() => {
        expect(screen.getByTestId("avatar-path")).toHaveTextContent("none");
      });
      first.unmount();

      renderWithTheme();
      await waitFor(() => {
        expect(screen.getByTestId("avatar-path")).toHaveTextContent("none");
      });

      expect(requestedUrls().filter((url) => url === AVATAR_URL)).toHaveLength(
        1,
      );
    });

    it("does not let a light sidebar logo override stand in for the dark one", async () => {
      // A deployment may set only the light variable while shipping the dark
      // file beside theme.json; dark mode must still find that file.
      const DARK_LOGO_URL =
        "/public/common/custom-theme/acme/sidebar-logo-dark.svg";
      localStorage.setItem(THEME_MODE_LOCAL_STORAGE_KEY, "dark");
      mockEnv.mockReturnValue(
        createMockEnv({
          themeCustomerName: "acme",
          sidebarLogoPath: "/branding/sidebar-light.svg",
        }),
      );

      const SidebarLogoProbe = () => {
        const { assetPaths } = useTheme();
        return (
          <div data-testid="sidebar-logo-path">
            {assetPaths.sidebarLogo ?? "none"}
          </div>
        );
      };

      mockFetchRoutes({ theme: mockTheme, existingFiles: [DARK_LOGO_URL] });

      render(
        <ThemeProvider>
          <SidebarLogoProbe />
        </ThemeProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("sidebar-logo-path")).toHaveTextContent(
          DARK_LOGO_URL,
        );
      });
    });

    it("trusts an environment override without probing", async () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeCustomerName: "acme",
          themeAssistantAvatarPath: "/branding/avatar.svg",
        }),
      );
      mockFetchRoutes({ theme: mockTheme });

      renderWithTheme();

      await waitFor(() => {
        expect(screen.getByTestId("avatar-path")).toHaveTextContent(
          "/branding/avatar.svg",
        );
      });

      expect(requestedUrls().some((url) => url.includes("avatar.svg"))).toBe(
        false,
      );
    });
  });
});
