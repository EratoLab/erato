import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the env module before other imports
vi.mock("@/app/env", () => ({
  env: vi.fn(),
}));

vi.mock("@/utils/debugLogger", () => ({
  debugLog: vi.fn(),
}));

import { env } from "@/app/env";
import { debugLog } from "@/utils/debugLogger";

import {
  defaultThemeConfig,
  loadThemeConfig,
  loadResolvedThemeConfig,
  resolveIconPaths,
} from "../themeConfig";
import themeLookupOrder from "./theme-lookup-order.json";

import type { Env, ThemeStartConfig } from "@/app/env";
import type { CustomThemeConfig } from "@/utils/themeUtils";

const mockEnv = env as ReturnType<typeof vi.fn>;
const mockDebugLog = debugLog as ReturnType<typeof vi.fn>;

describe("themeConfig", () => {
  // Default env mock
  const createMockEnv = (overrides: Partial<Env> = {}): Env => ({
    apiRootUrl: "http://localhost:3000",
    frontendPlatform: "common",
    frontendPublicBasePath: "/public/common",
    commonPublicBasePath: "/public/common",
    themeCustomerName: null,
    themeTranslationLocales: null,
    translationOverrideLocales: null,
    faviconPath: "/favicon.svg",
    themePath: null,
    themeConfigPath: null,
    themeLogoPath: null,
    themeLogoDarkPath: null,
    themeAssistantAvatarPath: null,
    sidebarLogoPath: null,
    sidebarLogoDarkPath: null,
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
    sidebarChatHistoryShowMetadata: true,
    msalClientId: null,
    msalAuthority: null,
    maskReasoningTraceText: false,
    desktopSidecarSettingsTabEnabled: false,
    scheduledEnabled: false,
    teamsAppName: null,
    ...overrides,
  });

  beforeEach(() => {
    mockEnv.mockReturnValue(createMockEnv());
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("getLogoPath", () => {
    it("should handle light and dark mode variants with env vars", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeLogoDarkPath: "/custom/dark-logo.svg",
          themeLogoPath: "/custom/light-logo.svg",
        }),
      );

      expect(defaultThemeConfig.getLogoPath(undefined, true)).toBe(
        "/custom/dark-logo.svg",
      );
      expect(defaultThemeConfig.getLogoPath(undefined, false)).toBe(
        "/custom/light-logo.svg",
      );
    });

    it("should handle dark mode with themePath", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themePath: "/themes/company",
        }),
      );

      expect(defaultThemeConfig.getLogoPath(undefined, true)).toBe(
        "/themes/company/logo-dark.svg",
      );
      expect(defaultThemeConfig.getLogoPath(undefined, false)).toBe(
        "/themes/company/logo.svg",
      );
    });

    it("should handle dark mode with themeCustomerName", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getLogoPath(undefined, true)).toBe(
        "/public/common/custom-theme/acme/logo-dark.svg",
      );
      expect(defaultThemeConfig.getLogoPath(undefined, false)).toBe(
        "/public/common/custom-theme/acme/logo.svg",
      );
    });

    it("should return default dark path when no overrides and dark mode requested", () => {
      expect(defaultThemeConfig.getLogoPath(undefined, true)).toBe(
        "/public/common/custom-theme/logo-dark.svg",
      );
    });

    it("should return env path when set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeLogoPath: "/custom/light-logo.svg",
        }),
      );

      expect(defaultThemeConfig.getLogoPath(undefined, false)).toBe(
        "/custom/light-logo.svg",
      );
    });

    it("should return themePath-based path when themePath is set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themePath: "/themes/company",
        }),
      );

      expect(defaultThemeConfig.getLogoPath(undefined, false)).toBe(
        "/themes/company/logo.svg",
      );
    });

    it("should return customer-specific path when themeCustomerName is set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getLogoPath(undefined, false)).toBe(
        "/public/common/custom-theme/acme/logo.svg",
      );
    });

    it("should return default path when no overrides are set", () => {
      expect(defaultThemeConfig.getLogoPath(undefined, false)).toBe(
        "/public/common/custom-theme/logo.svg",
      );
    });

    it("should fall through to themePath when only dark env var is set but light is requested", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeLogoDarkPath: "/custom/dark-logo.svg",
          themePath: "/themes/company",
        }),
      );

      // Should NOT use dark path for light mode, should fall through to themePath
      expect(defaultThemeConfig.getLogoPath(undefined, false)).toBe(
        "/themes/company/logo.svg",
      );
    });

    it("should respect full priority chain: env > themePath > themeCustomerName > default", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeLogoPath: "/env/logo.svg",
          themePath: "/themes/company",
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getLogoPath(undefined, false)).toBe(
        "/env/logo.svg",
      );
    });

    it("should prioritize themePath over themeCustomerName when env not set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themePath: "/themes/company",
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getLogoPath(undefined, false)).toBe(
        "/themes/company/logo.svg",
      );
    });
  });

  describe("getAssistantAvatarPath", () => {
    it("should return env path when set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeAssistantAvatarPath: "/custom/avatar.svg",
        }),
      );

      expect(defaultThemeConfig.getAssistantAvatarPath(undefined)).toBe(
        "/custom/avatar.svg",
      );
    });

    it("should return themePath-based path when themePath is set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themePath: "/themes/company",
        }),
      );

      expect(defaultThemeConfig.getAssistantAvatarPath(undefined)).toBe(
        "/themes/company/assistant-avatar.svg",
      );
    });

    it("should return customer-specific path when themeCustomerName is set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getAssistantAvatarPath(undefined)).toBe(
        "/public/common/custom-theme/acme/assistant-avatar.svg",
      );
    });

    it("should return null when no overrides are set", () => {
      expect(defaultThemeConfig.getAssistantAvatarPath(undefined)).toBeNull();
    });

    it("should respect full priority chain: env > themePath > themeCustomerName > null", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeAssistantAvatarPath: "/env/avatar.svg",
          themePath: "/themes/company",
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getAssistantAvatarPath(undefined)).toBe(
        "/env/avatar.svg",
      );
    });

    it("should prioritize themePath over themeCustomerName when env not set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themePath: "/themes/company",
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getAssistantAvatarPath(undefined)).toBe(
        "/themes/company/assistant-avatar.svg",
      );
    });
  });

  describe("getSidebarLogoPath", () => {
    it("should handle light and dark mode variants with env vars", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          sidebarLogoDarkPath: "/custom/sidebar-dark.svg",
          sidebarLogoPath: "/custom/sidebar-light.svg",
        }),
      );

      expect(defaultThemeConfig.getSidebarLogoPath(undefined, true)).toBe(
        "/custom/sidebar-dark.svg",
      );
      expect(defaultThemeConfig.getSidebarLogoPath(undefined, false)).toBe(
        "/custom/sidebar-light.svg",
      );
    });

    it("should handle dark mode with themePath", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themePath: "/themes/company",
        }),
      );

      expect(defaultThemeConfig.getSidebarLogoPath(undefined, true)).toBe(
        "/themes/company/sidebar-logo-dark.svg",
      );
      expect(defaultThemeConfig.getSidebarLogoPath(undefined, false)).toBe(
        "/themes/company/sidebar-logo.svg",
      );
    });

    it("should handle dark mode with themeCustomerName", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getSidebarLogoPath(undefined, true)).toBe(
        "/public/common/custom-theme/acme/sidebar-logo-dark.svg",
      );
      expect(defaultThemeConfig.getSidebarLogoPath(undefined, false)).toBe(
        "/public/common/custom-theme/acme/sidebar-logo.svg",
      );
    });

    it("should return env path when set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          sidebarLogoPath: "/custom/sidebar-light.svg",
        }),
      );

      expect(defaultThemeConfig.getSidebarLogoPath(undefined, false)).toBe(
        "/custom/sidebar-light.svg",
      );
    });

    it("should return themePath-based path when themePath is set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themePath: "/themes/company",
        }),
      );

      expect(defaultThemeConfig.getSidebarLogoPath(undefined, false)).toBe(
        "/themes/company/sidebar-logo.svg",
      );
    });

    it("should return customer-specific path when themeCustomerName is set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getSidebarLogoPath(undefined, false)).toBe(
        "/public/common/custom-theme/acme/sidebar-logo.svg",
      );
    });

    it("should return null when no overrides are set", () => {
      expect(
        defaultThemeConfig.getSidebarLogoPath(undefined, false),
      ).toBeNull();
    });

    it("should fall through to themePath when only dark env var is set but light is requested", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          sidebarLogoDarkPath: "/custom/sidebar-dark.svg",
          themePath: "/themes/company",
        }),
      );

      expect(defaultThemeConfig.getSidebarLogoPath(undefined, false)).toBe(
        "/themes/company/sidebar-logo.svg",
      );
    });

    it("should respect full priority chain: env > themePath > themeCustomerName > null", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          sidebarLogoPath: "/env/sidebar-logo.svg",
          themePath: "/themes/company",
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getSidebarLogoPath(undefined, false)).toBe(
        "/env/sidebar-logo.svg",
      );
    });

    it("should prioritize themePath over themeCustomerName when env not set", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themePath: "/themes/company",
          themeCustomerName: "acme",
        }),
      );

      expect(defaultThemeConfig.getSidebarLogoPath(undefined, false)).toBe(
        "/themes/company/sidebar-logo.svg",
      );
    });
  });

  describe("getThemePaths", () => {
    it("should return all paths in correct priority order with no env vars", () => {
      const result = defaultThemeConfig.getThemePaths();
      expect(result).toEqual([
        null, // themeConfigPath
        null, // themeCustomerName
        null, // themePath
        "/public/common/custom-theme/theme.json",
      ]);
    });

    it("should return all paths with all env vars set in correct priority order", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeConfigPath: "/custom/theme.json",
          themeCustomerName: "acme",
          themePath: "/themes/company",
        }),
      );

      const result = defaultThemeConfig.getThemePaths();
      expect(result).toEqual([
        "/custom/theme.json",
        "/public/common/custom-theme/acme/theme.json",
        "/themes/company/theme.json",
        "/public/common/custom-theme/theme.json",
      ]);
    });
  });

  describe("getThemePaths shared with the server", () => {
    // The server paints the start colour from the first of these that exists
    // (`web_theme_json_candidates` in branding.rs reads the same cases).
    it.each(themeLookupOrder)(
      "tries theme $theme and theme path $themePath in the server's order",
      ({ theme, themePath, paths }) => {
        mockEnv.mockReturnValue(
          createMockEnv({ themeCustomerName: theme, themePath }),
        );
        expect(defaultThemeConfig.getThemePaths().filter(Boolean)).toEqual(
          paths,
        );
      },
    );
  });

  describe("stylesheet path resolution", () => {
    it("should resolve fonts.css and theme.css beside themeConfigPath", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeConfigPath: "/custom/brand/theme.json",
        }),
      );

      expect(defaultThemeConfig.getFontsCssPath(undefined)).toBe(
        "/custom/brand/fonts.css",
      );
      expect(defaultThemeConfig.getThemeCssPath(undefined)).toBe(
        "/custom/brand/theme.css",
      );
    });

    it("should prefer the resolved theme path over env fallbacks for sibling stylesheets", () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeConfigPath: "/broken/theme.json",
          themePath: "/themes/company",
          themeCustomerName: "acme",
        }),
      );

      expect(
        defaultThemeConfig.getFontsCssPath(
          undefined,
          "/resolved/customer/theme.json",
        ),
      ).toBe("/resolved/customer/fonts.css");
      expect(
        defaultThemeConfig.getThemeCssPath(
          undefined,
          "/resolved/customer/theme.json",
        ),
      ).toBe("/resolved/customer/theme.css");
    });
  });

  describe("loadThemeConfig", () => {
    const mockTheme: CustomThemeConfig = {
      name: "Test Theme",
      logo: {
        path: "/custom/logo.svg",
        darkPath: "/custom/logo-dark.svg",
      },
      theme: {}, // Empty theme is valid - light and dark are optional
    };

    beforeEach(() => {
      global.fetch = vi.fn();
      mockDebugLog.mockClear();
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("should load theme from first successful path", async () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeConfigPath: "/custom/theme.json",
          themePath: "/themes/company",
        }),
      );

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        json: async () => mockTheme,
      });

      const result = await loadThemeConfig();

      expect(result).toEqual(mockTheme);
      expect(global.fetch).toHaveBeenCalledWith("/custom/theme.json");
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(console.log).toHaveBeenCalledWith(
        'Custom theme loaded: Test Theme from /custom/theme.json (requested: themeConfigPath "/custom/theme.json", themePath "/themes/company")',
      );
    });

    it("should return the resolved theme path metadata", async () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeConfigPath: "/custom/theme.json",
          themePath: "/themes/company",
        }),
      );

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        json: async () => mockTheme,
      });

      const result = await loadResolvedThemeConfig();

      expect(result).toEqual({
        themeConfig: mockTheme,
        themeConfigPath: "/custom/theme.json",
      });
    });

    it("should fallback to next path when first path returns 404", async () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeConfigPath: "/custom/theme.json",
          themePath: "/themes/company",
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

      const result = await loadThemeConfig();

      expect(result).toEqual(mockTheme);
      expect(global.fetch).toHaveBeenCalledWith("/custom/theme.json");
      expect(global.fetch).toHaveBeenCalledWith("/themes/company/theme.json");
      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(console.log).toHaveBeenCalledWith(
        'Custom theme loaded: Test Theme from /themes/company/theme.json (requested: themeConfigPath "/custom/theme.json", themePath "/themes/company")',
      );
    });

    it("should preserve the successful fallback path for downstream asset resolution", async () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeConfigPath: "/custom/theme.json",
          themePath: "/themes/company",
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

      const result = await loadResolvedThemeConfig();

      expect(result).toEqual({
        themeConfig: mockTheme,
        themeConfigPath: "/themes/company/theme.json",
      });
    });

    it("should handle fetch errors and try next path", async () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeConfigPath: "/custom/theme.json",
          themePath: "/themes/company",
        }),
      );

      (global.fetch as ReturnType<typeof vi.fn>)
        .mockRejectedValueOnce(new Error("Network error"))
        .mockResolvedValueOnce({
          ok: true,
          json: async () => mockTheme,
        });

      const result = await loadThemeConfig();

      expect(result).toEqual(mockTheme);
      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(mockDebugLog).toHaveBeenCalledWith(
        "UI",
        "Theme not found at /custom/theme.json, trying next location",
      );
    });

    it("should return null when no theme is found", async () => {
      mockEnv.mockReturnValue(createMockEnv());

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
        ok: false,
      });

      const result = await loadThemeConfig();

      expect(result).toBeNull();
      expect(mockDebugLog).toHaveBeenCalledWith(
        "UI",
        "No custom theme found, using default theme",
      );
    });

    it("should return null on JSON parsing error and continue to next path", async () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeConfigPath: "/custom/theme.json",
          themePath: "/themes/company",
        }),
      );

      (global.fetch as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => {
            throw new Error("Invalid JSON");
          },
        })
        .mockResolvedValueOnce({
          ok: false,
        });

      const result = await loadThemeConfig();

      expect(result).toBeNull();
      expect(mockDebugLog).toHaveBeenCalledWith(
        "UI",
        "Theme not found at /custom/theme.json, trying next location",
      );
      expect(mockDebugLog).toHaveBeenCalledWith(
        "UI",
        "No custom theme found, using default theme",
      );
    });

    it("should use custom config when provided", async () => {
      const customConfig = {
        getThemePaths: () => ["/custom-config/theme.json"],
        getLogoPath: () => "/logo.svg",
        getAssistantAvatarPath: () => null,
        getSidebarLogoPath: () => null,
        getFontsCssPath: () => null,
        getThemeCssPath: () => null,
      };

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        json: async () => mockTheme,
      });

      const result = await loadThemeConfig(customConfig);

      expect(result).toEqual(mockTheme);
      expect(global.fetch).toHaveBeenCalledWith("/custom-config/theme.json");
    });

    it("should warn when a requested customer theme falls through to the generic theme", async () => {
      mockEnv.mockReturnValue(
        createMockEnv({ themeCustomerName: "unknown-customer" }),
      );

      (global.fetch as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ ok: false, status: 404 })
        .mockResolvedValueOnce({ ok: true, json: async () => mockTheme });

      const result = await loadResolvedThemeConfig();

      expect(result?.themeConfigPath).toBe(
        "/public/common/custom-theme/theme.json",
      );
      expect(console.warn).toHaveBeenCalledWith(
        'Requested theme (customer name "unknown-customer") was not found. Loaded "Test Theme" from the fallback location /public/common/custom-theme/theme.json instead. Check the theme configuration and that the theme pack is deployed.',
      );
      expect(mockDebugLog).toHaveBeenCalledWith(
        "UI",
        "Theme not found at /public/common/custom-theme/unknown-customer/theme.json (HTTP 404), trying next location",
      );
    });

    it("should not warn when the requested customer theme is the one that loaded", async () => {
      mockEnv.mockReturnValue(createMockEnv({ themeCustomerName: "acme" }));

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        json: async () => mockTheme,
      });

      const result = await loadResolvedThemeConfig();

      expect(result?.themeConfigPath).toBe(
        "/public/common/custom-theme/acme/theme.json",
      );
      expect(console.warn).not.toHaveBeenCalled();
      expect(console.log).toHaveBeenCalledWith(
        'Custom theme loaded: Test Theme from /public/common/custom-theme/acme/theme.json (requested: customer name "acme")',
      );
    });

    it("should not warn when no theme was requested at all", async () => {
      mockEnv.mockReturnValue(createMockEnv());

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
        ok: true,
        json: async () => mockTheme,
      });

      const result = await loadResolvedThemeConfig();

      expect(result?.themeConfigPath).toBe(
        "/public/common/custom-theme/theme.json",
      );
      expect(console.warn).not.toHaveBeenCalled();
      expect(console.log).toHaveBeenCalledWith(
        "Custom theme loaded: Test Theme from /public/common/custom-theme/theme.json (requested: none)",
      );
    });

    it("should not warn when a lower-priority request is honoured", async () => {
      mockEnv.mockReturnValue(
        createMockEnv({
          themeConfigPath: "/missing/theme.json",
          themeCustomerName: "acme",
        }),
      );

      (global.fetch as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ ok: false, status: 404 })
        .mockResolvedValueOnce({ ok: true, json: async () => mockTheme });

      const result = await loadResolvedThemeConfig();

      expect(result?.themeConfigPath).toBe(
        "/public/common/custom-theme/acme/theme.json",
      );
      expect(console.warn).not.toHaveBeenCalled();
    });

    it("should warn when a requested theme is not found anywhere", async () => {
      mockEnv.mockReturnValue(createMockEnv({ themeCustomerName: "acme" }));

      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
        ok: false,
        status: 404,
      });

      const result = await loadResolvedThemeConfig();

      expect(result).toBeNull();
      expect(console.warn).toHaveBeenCalledWith(
        'Requested theme (customer name "acme") was not found at any location; falling back to the built-in default theme. Tried: /public/common/custom-theme/acme/theme.json, /public/common/custom-theme/theme.json',
      );
    });

    describe("with the theme the server put into the page", () => {
      const acmePath = "/public/common/custom-theme/acme/theme.json";
      const genericPath = "/public/common/custom-theme/theme.json";
      const acmeTheme: CustomThemeConfig = {
        ...mockTheme,
        icons: { status: { info: "./info.svg" } },
      };

      it("uses it without a request, and relative paths resolve beside it", async () => {
        mockEnv.mockReturnValue(
          createMockEnv({
            themeCustomerName: "acme",
            themeStartConfig: {
              absent: [],
              path: acmePath,
              json: JSON.stringify(acmeTheme),
            },
          }),
        );

        const result = await loadResolvedThemeConfig();

        expect(result).toEqual({
          themeConfig: acmeTheme,
          themeConfigPath: acmePath,
        });
        expect(global.fetch).not.toHaveBeenCalled();
        expect(
          resolveIconPaths(
            result?.themeConfig.icons,
            undefined,
            result?.themeConfigPath,
          ).status,
        ).toEqual({ info: "/public/common/custom-theme/acme/info.svg" });
        expect(
          defaultThemeConfig.getThemeCssPath(
            result?.themeConfig.name,
            result?.themeConfigPath,
          ),
        ).toBe("/public/common/custom-theme/acme/theme.css");
      });

      it("uses the generic theme when the page asked for none", async () => {
        mockEnv.mockReturnValue(
          createMockEnv({
            themeStartConfig: {
              absent: [],
              path: genericPath,
              json: JSON.stringify(mockTheme),
            },
          }),
        );

        const result = await loadResolvedThemeConfig();

        expect(result?.themeConfigPath).toBe(genericPath);
        expect(global.fetch).not.toHaveBeenCalled();
        expect(console.warn).not.toHaveBeenCalled();
      });

      it("uses the location found past those the server answers 404", async () => {
        mockEnv.mockReturnValue(
          createMockEnv({
            themeCustomerName: "acme",
            themeStartConfig: {
              absent: [acmePath],
              path: genericPath,
              json: JSON.stringify(mockTheme),
            },
          }),
        );

        const result = await loadResolvedThemeConfig();

        expect(result).toEqual({
          themeConfig: mockTheme,
          themeConfigPath: genericPath,
        });
        expect(global.fetch).not.toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledWith(
          `Requested theme (customer name "acme") was not found. Loaded "${mockTheme.name}" from the fallback location ${genericPath} instead. Check the theme configuration and that the theme pack is deployed.`,
        );
      });

      it("goes straight to the built-in theme when the server has none", async () => {
        mockEnv.mockReturnValue(
          createMockEnv({
            themeStartConfig: { absent: [genericPath], path: null },
          }),
        );

        expect(await loadResolvedThemeConfig()).toBeNull();
        expect(global.fetch).not.toHaveBeenCalled();
        expect(console.warn).not.toHaveBeenCalled();
      });

      it("still warns when a requested theme is on none of them", async () => {
        mockEnv.mockReturnValue(
          createMockEnv({
            themeCustomerName: "acme",
            themeStartConfig: { absent: [acmePath, genericPath], path: null },
          }),
        );

        expect(await loadResolvedThemeConfig()).toBeNull();
        expect(global.fetch).not.toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledWith(
          `Requested theme (customer name "acme") was not found at any location; falling back to the built-in default theme. Tried: ${acmePath}, ${genericPath}`,
        );
      });

      it.each([
        [
          "names another location than the page's first",
          {
            absent: [],
            path: genericPath,
            json: JSON.stringify(mockTheme),
          },
        ],
        [
          "walked other locations than the page tries",
          { absent: ["/elsewhere/theme.json"], path: genericPath, json: "{}" },
        ],
        ["cannot be read", { absent: [], path: acmePath, json: "{" }],
        [
          "says there is none after fewer locations than the page tries",
          { absent: [acmePath], path: null },
        ],
      ] satisfies [string, ThemeStartConfig][])(
        "fetches as before when it %s",
        async (_, themeStartConfig) => {
          mockEnv.mockReturnValue(
            createMockEnv({ themeCustomerName: "acme", themeStartConfig }),
          );
          (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
            ok: true,
            json: async () => acmeTheme,
          });

          const result = await loadResolvedThemeConfig();

          expect(result).toEqual({
            themeConfig: acmeTheme,
            themeConfigPath: acmePath,
          });
          expect(global.fetch).toHaveBeenCalledWith(acmePath);
          expect(global.fetch).toHaveBeenCalledTimes(1);
        },
      );

      it("fetches from THEME_PATH when the server's walk left it out", async () => {
        mockEnv.mockReturnValue(
          createMockEnv({
            themePath: "/brand",
            themeStartConfig: {
              absent: [],
              path: genericPath,
              json: JSON.stringify(mockTheme),
            },
          }),
        );
        (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
          ok: true,
          json: async () => acmeTheme,
        });

        const result = await loadResolvedThemeConfig();

        expect(result).toEqual({
          themeConfig: acmeTheme,
          themeConfigPath: "/brand/theme.json",
        });
        expect(global.fetch).toHaveBeenCalledWith("/brand/theme.json");
        expect(global.fetch).toHaveBeenCalledTimes(1);
      });

      it("is not used by a pane that looks in its platform folder first", async () => {
        mockEnv.mockReturnValue(
          createMockEnv({
            frontendPlatform: "platform-office-addin",
            frontendPublicBasePath: "/public/platform-office-addin",
            themeCustomerName: "acme",
            themeStartConfig: {
              absent: [],
              path: acmePath,
              json: JSON.stringify(mockTheme),
            },
          }),
        );
        (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
          ok: true,
          json: async () => acmeTheme,
        });

        const result = await loadResolvedThemeConfig();

        expect(global.fetch).toHaveBeenCalledWith(
          "/public/platform-office-addin/custom-theme/acme/theme.json",
        );
        expect(result?.themeConfig).toEqual(acmeTheme);
      });
    });
  });

  describe("resolveIconPaths", () => {
    it("should return empty object when iconMappings is undefined", () => {
      const result = resolveIconPaths(undefined, "test-customer");
      expect(result).toEqual({});
    });

    it("should resolve relative paths with customer name", () => {
      const iconMappings = {
        fileTypes: {
          pdf: "./icons/custom-pdf.svg",
          image: "MediaImage",
        },
      };

      const result = resolveIconPaths(iconMappings, "acme-test");

      expect(result.fileTypes?.pdf).toBe(
        "/public/common/custom-theme/acme-test/icons/custom-pdf.svg",
      );
      expect(result.fileTypes?.image).toBe("MediaImage");
    });

    it("should use themePath env variable when available", () => {
      mockEnv.mockReturnValue(
        createMockEnv({ themePath: "/custom/theme/path" }),
      );

      const iconMappings = {
        status: {
          error: "./icons/error.svg",
          success: "CheckCircle",
        },
      };

      const result = resolveIconPaths(iconMappings, "customer");

      expect(result.status?.error).toBe("/custom/theme/path/icons/error.svg");
      expect(result.status?.success).toBe("CheckCircle");
    });

    it("should use themeCustomerName env variable when customerName is not provided", () => {
      mockEnv.mockReturnValue(
        createMockEnv({ themeCustomerName: "env-customer" }),
      );

      const iconMappings = {
        actions: {
          copy: "./icons/copy.svg",
        },
      };

      const result = resolveIconPaths(iconMappings, undefined);

      expect(result.actions?.copy).toBe(
        "/public/common/custom-theme/env-customer/icons/copy.svg",
      );
    });

    it("should handle absolute paths unchanged", () => {
      const iconMappings = {
        fileTypes: {
          pdf: "/absolute/path/icon.svg",
        },
      };

      const result = resolveIconPaths(iconMappings, "customer");

      expect(result.fileTypes?.pdf).toBe("/absolute/path/icon.svg");
    });

    it("should handle all icon categories", () => {
      const iconMappings = {
        fileTypes: { pdf: "./pdf.svg" },
        status: { error: "./error.svg" },
        actions: { copy: "./copy.svg" },
        navigation: { assistants: "./assistants.svg" },
      };

      const result = resolveIconPaths(iconMappings, "test");

      expect(result.fileTypes?.pdf).toBe(
        "/public/common/custom-theme/test/pdf.svg",
      );
      expect(result.status?.error).toBe(
        "/public/common/custom-theme/test/error.svg",
      );
      expect(result.actions?.copy).toBe(
        "/public/common/custom-theme/test/copy.svg",
      );
      expect(result.navigation?.assistants).toBe(
        "/public/common/custom-theme/test/assistants.svg",
      );
    });

    it("should fallback to default path when no customer info", () => {
      const iconMappings = {
        fileTypes: {
          video: "./icons/video.svg",
        },
      };

      const result = resolveIconPaths(iconMappings, undefined);

      expect(result.fileTypes?.video).toBe(
        "/public/common/custom-theme/icons/video.svg",
      );
    });
  });
});
