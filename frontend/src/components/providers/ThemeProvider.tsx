/* eslint-disable lingui/no-unlocalized-strings */
"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";

import { env } from "@/app/env";
import { defaultTheme, darkTheme } from "@/config/theme";
import {
  defaultThemeConfig,
  getConventionAssetCandidates,
  loadResolvedThemeConfig,
  resolveDeclaredAssetPath,
  resolveIconPaths,
} from "@/config/themeConfig";
import { inHostShell } from "@/lib/hostShell";
import { systemTextScale } from "@/lib/systemTextSize";
import { debugLog } from "@/utils/debugLogger";
import {
  checkFileExists,
  mergeThemeWithOverrides,
  THEME_ASSET_KEYS,
  type CustomThemeConfig,
  type ThemeAssetKey,
} from "@/utils/themeUtils";

import type { Theme } from "@/config/theme";
import type { PropsWithChildren } from "react";

export type ThemeMode = "light" | "dark" | "system";

export const THEME_MODE_LOCAL_STORAGE_KEY = "theme-mode";

export type TextSize = "small" | "default" | "large" | "x-large";

export const TEXT_SIZE_OPTIONS: readonly TextSize[] = [
  "small",
  "default",
  "large",
  "x-large",
];

export const TEXT_SIZE_LOCAL_STORAGE_KEY = "text-size";

export interface ThemeProviderProps extends PropsWithChildren {
  enableCustomTheme?: boolean;
  initialThemeMode?: ThemeMode;
  persistThemeMode?: boolean;
  initialTextSize?: TextSize;
  persistTextSize?: boolean;
}

type ThemeContextType = {
  theme: Theme;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  textSize: TextSize;
  setTextSize: (size: TextSize) => void;
  /** Inside an app the device's own text size decides, not `textSize`. */
  followsSystemTextSize: boolean;
  isCustomTheme: boolean;
  customThemeName?: string;
  customThemeConfig?: CustomThemeConfig | null;
  effectiveTheme: "light" | "dark"; // The actual theme being applied (for UI indicators)
  // When set, "system" mode resolves to this value instead of
  // prefers-color-scheme. Used by hosts (e.g. Office add-in) where the
  // surrounding environment, not the OS, defines the "system" theme.
  setSystemThemeOverride: (theme: "light" | "dark" | null) => void;
  iconMappings?: {
    fileTypes?: Record<string, string>;
    status?: Record<string, string>;
    actions?: Record<string, string>;
    navigation?: Record<string, string>;
  };
  /**
   * Resolved locations of the optional theme assets, or null when the active
   * theme does not provide one. Already accounts for the current light/dark
   * mode, so consumers can render the value directly.
   */
  assetPaths: ThemeAssetPaths;
  logoPath: string | null;
  /**
   * The theme is applied for the start: its `theme.json` has loaded (or is
   * known to be absent), its style sheets and its text fonts have loaded,
   * failed, or taken too long. Until then the page shows no content, so a
   * customer's page never shows another look or a stand-in font first. Stays
   * true once reached.
   */
  isThemeReady: boolean;
};

/** Resolved location of each optional theme asset, or null when unavailable. */
export type ThemeAssetPaths = Record<ThemeAssetKey, string | null>;

const EMPTY_ASSET_PATHS: ThemeAssetPaths = {
  assistantAvatar: null,
  sidebarLogo: null,
};

/**
 * Existence probes for convention-located assets, keyed by URL.
 *
 * Module-level so a missing asset costs one request per page load rather than
 * one per component mount. Promises (not booleans) are cached so concurrent
 * callers share a single in-flight request.
 */
const assetProbeCache = new Map<string, Promise<boolean>>();

const probeAssetOnce = (url: string): Promise<boolean> => {
  const cached = assetProbeCache.get(url);
  if (cached) return cached;

  const probe = checkFileExists(url);
  assetProbeCache.set(url, probe);
  return probe;
};

/** Exported for tests; resets the per-page probe memoisation. */
export const __resetThemeAssetProbeCache = () => {
  assetProbeCache.clear();
};

/**
 * Environment overrides win over everything: an operator setting these is
 * asserting the file is there, so no existence check is performed.
 *
 * Each mode reads only its own variable. A light-mode override deliberately
 * does not stand in for a missing dark one, so a deployment that sets
 * `VITE_SIDEBAR_LOGO_PATH` while shipping `sidebar-logo-dark.svg` beside
 * `theme.json` keeps getting the dark file in dark mode.
 */
const getAssetEnvOverride = (
  key: ThemeAssetKey,
  isDark: boolean,
): string | null => {
  const { themeAssistantAvatarPath, sidebarLogoPath, sidebarLogoDarkPath } =
    env();

  // The assistant avatar has a single variable covering both modes.
  if (key === "assistantAvatar") return themeAssistantAvatarPath;
  return isDark ? sidebarLogoDarkPath : sidebarLogoPath;
};

/**
 * Works out where an optional asset lives, in precedence order:
 *
 * 1. environment override -- trusted, never probed
 * 2. `theme.json` declares it -- trusted, never probed
 * 3. `theme.json` declares it as `null` -- deliberately absent, never requested
 * 4. neither -- fall back to the filename convention, probed once
 *
 * The gap between (3) and (4) is why this reads `key in assets` rather than
 * testing the value for truthiness: collapsing `null` into "undeclared" would
 * reintroduce the very request the declaration exists to prevent.
 */
export const resolveThemeAssetPath = async (
  key: ThemeAssetKey,
  options: {
    themeConfig: CustomThemeConfig | null;
    resolvedThemeConfigPath: string | null;
    isDark: boolean;
  },
): Promise<string | null> => {
  const { themeConfig, resolvedThemeConfigPath, isDark } = options;

  const envOverride = getAssetEnvOverride(key, isDark);
  if (envOverride) return envOverride;

  const assets = themeConfig?.assets;
  if (assets && key in assets) {
    const declaration = assets[key];
    // Explicit `null` means "this pack does not ship it" -- stop here.
    if (!declaration) return null;

    const declaredPath =
      isDark && declaration.darkPath ? declaration.darkPath : declaration.path;
    return resolveDeclaredAssetPath(declaredPath, resolvedThemeConfigPath);
  }

  const filename =
    key === "assistantAvatar"
      ? "assistant-avatar.svg"
      : `sidebar-logo${isDark ? "-dark" : ""}.svg`;
  const candidates = getConventionAssetCandidates(
    filename,
    resolvedThemeConfigPath,
  );
  for (const path of candidates) {
    if (await probeAssetOnce(path)) return path;
  }
  const conventionPath = candidates.join(", ");

  debugLog(
    "UI",
    `Optional theme asset "${key}" was not found at ${conventionPath}. ` +
      `Add "assets": { "${key}": { "path": "./..." } } to theme.json to point at it, ` +
      `or "assets": { "${key}": null } to stop looking for it.`,
  );
  return null;
};

export const resolveLogoPath = async (
  themeConfig: CustomThemeConfig | null,
  resolvedThemeConfigPath: string | null,
  isDark: boolean,
): Promise<string> => {
  const { themeLogoPath, themeLogoDarkPath, commonPublicBasePath } = env();
  const override = isDark ? themeLogoDarkPath : themeLogoPath;
  if (override) return override;
  if (themeConfig?.logo) {
    return resolveDeclaredAssetPath(
      isDark
        ? (themeConfig.logo.darkPath ?? themeConfig.logo.path)
        : themeConfig.logo.path,
      resolvedThemeConfigPath,
    );
  }
  for (const filename of isDark
    ? ["logo-dark.svg", "logo.svg"]
    : ["logo.svg"]) {
    for (const path of getConventionAssetCandidates(
      filename,
      resolvedThemeConfigPath,
    )) {
      if (await probeAssetOnce(path)) return path;
    }
  }
  return `${commonPublicBasePath}/custom-theme/logo${isDark ? "-dark" : ""}.svg`;
};

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const THEME_FONTS_MARKER = 'link[data-theme-fonts="true"]';
const THEME_STYLES_MARKER = 'link[data-theme-styles="true"]';
const THEME_VARS_MARKER = 'style[data-theme-vars="true"]';
/** Written by index.html from the colour the server put into the page. */
export const START_COLORS_STYLE_ID = "erato-start-colors";
const START_COLORS_MARKER = `style#${START_COLORS_STYLE_ID}`;

/** After this long the page shows, whatever of the theme is still loading. */
const THEME_START_WAIT_MS = 3000;

/**
 * How long the start waits for the theme's text fonts once its style sheets
 * have settled. Cached fonts arrive well within it; a large font on a slow
 * network swaps in later (`font-display: swap`), which beats a later app.
 */
const THEME_FONT_WAIT_MS = 400;

/**
 * Loads the fonts the applied theme sets for text and headings. A font loads
 * only once text uses it, and the start shows no text before the app: without
 * this the app's first frame would use the browser's stand-in font.
 */
const loadThemeFonts = async () => {
  const fonts = document.fonts as FontFaceSet | undefined;
  if (!fonts) return;
  const root = window.getComputedStyle(document.documentElement);
  const shorthands = [
    ["400", "--theme-font-body"],
    ["600", "--theme-font-heading"],
  ].flatMap(([weight, variable]) => {
    const family = root.getPropertyValue(variable).trim();
    return family ? [`${weight} 1em ${family}`] : [];
  });
  await Promise.all(
    shorthands.map((shorthand) => fonts.load(shorthand).catch(() => [])),
  );
};

const removeThemeStylesheets = () => {
  document.querySelector(THEME_FONTS_MARKER)?.remove();
  document.querySelector(THEME_STYLES_MARKER)?.remove();
};

const removeThemeVariablesStyle = () => {
  document.querySelector(THEME_VARS_MARKER)?.remove();
};

const appendThemeStylesheet = (
  href: string | null,
  marker: "data-theme-fonts" | "data-theme-styles",
): HTMLLinkElement | null => {
  if (!href) return null;

  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.setAttribute(marker, "true");
  document.head.appendChild(link);
  return link;
};

const getThemeVariableEntries = (theme: Theme): Array<[string, string]> => {
  const typography = theme.typography ?? defaultTheme.typography;
  if (!typography) {
    throw new Error("Default theme typography is not configured");
  }

  return [
    ["--theme-bg-primary", theme.colors.background.primary],
    ["--theme-bg-secondary", theme.colors.background.secondary],
    ["--theme-bg-tertiary", theme.colors.background.tertiary],
    ["--theme-bg-sidebar", theme.colors.background.sidebar],
    ["--theme-bg-accent", theme.colors.background.accent],
    ["--theme-bg-hover", theme.colors.background.hover],
    ["--theme-bg-selected", theme.colors.background.selected],
    ["--theme-fg-primary", theme.colors.foreground.primary],
    ["--theme-fg-secondary", theme.colors.foreground.secondary],
    ["--theme-fg-muted", theme.colors.foreground.muted],
    ["--theme-fg-accent", theme.colors.foreground.accent],
    ["--theme-action-primary-bg", theme.colors.action.primary.background],
    ["--theme-action-primary-fg", theme.colors.action.primary.foreground],
    ["--theme-action-primary-hover", theme.colors.action.primary.hover],
    ["--theme-border", theme.colors.border.default],
    ["--theme-border-primary", theme.colors.border.primary],
    ["--theme-border-subtle", theme.colors.border.subtle],
    ["--theme-border-strong", theme.colors.border.strong],
    ["--theme-border-divider", theme.colors.border.divider],
    ["--theme-border-focus", theme.colors.border.focus],
    ["--theme-border-field", theme.colors.border.field],
    ["--theme-border-field-focus", theme.colors.border.fieldFocus],
    ["--theme-border-chat-input", theme.colors.border.chatInput],
    ["--theme-border-chat-input-focus", theme.colors.border.chatInputFocus],
    ["--theme-border-dropdown", theme.colors.border.dropdown],
    ["--theme-border-media", theme.colors.border.media],
    ["--theme-border-attachment", theme.colors.border.attachment],
    ["--theme-shell-app", theme.colors.shell.app],
    ["--theme-shell-page", theme.colors.shell.page],
    ["--theme-shell-sidebar", theme.colors.shell.sidebar],
    ["--theme-shell-sidebar-hover", theme.colors.shell.sidebarHover],
    ["--theme-shell-sidebar-selected", theme.colors.shell.sidebarSelected],
    ["--theme-shell-chat-header", theme.colors.shell.chatHeader],
    ["--theme-shell-chat-body", theme.colors.shell.chatBody],
    ["--theme-shell-chat-input", theme.colors.shell.chatInput],
    ["--theme-shell-modal", theme.colors.shell.modal],
    ["--theme-shell-dropdown", theme.colors.shell.dropdown],
    ["--theme-overlay-modal", theme.colors.overlay.modal],
    ["--theme-message-user", theme.colors.message.user],
    ["--theme-message-assistant", theme.colors.message.assistant],
    ["--theme-message-hover", theme.colors.message.hover],
    ["--theme-message-controls", theme.colors.message.controls],
    ["--theme-highlight-mark", theme.colors.message.highlight],
    ["--theme-messageItem-hover", theme.colors.message.hover],
    ["--theme-code-inline-bg", theme.colors.code.inline.background],
    ["--theme-code-inline-fg", theme.colors.code.inline.foreground],
    ["--theme-code-inline-border", theme.colors.code.inline.border],
    ["--theme-code-block-bg", theme.colors.code.block.background],
    ["--theme-code-block-fg", theme.colors.code.block.foreground],
    ["--theme-code-block-border", theme.colors.code.block.border],
    ["--theme-code-syntax-comment", theme.colors.code.syntax.comment],
    ["--theme-code-syntax-keyword", theme.colors.code.syntax.keyword],
    ["--theme-code-syntax-string", theme.colors.code.syntax.string],
    ["--theme-code-syntax-function", theme.colors.code.syntax.function],
    ["--theme-code-syntax-number", theme.colors.code.syntax.number],
    ["--theme-radius-base", theme.radius.base],
    ["--theme-radius-shell", theme.radius.shell],
    ["--theme-radius-input", theme.radius.input],
    ["--theme-radius-control", theme.radius.control],
    ["--theme-radius-message", theme.radius.message],
    ["--theme-radius-modal", theme.radius.modal],
    ["--theme-radius-dropdown", theme.radius.dropdown],
    ["--theme-radius-card", theme.radius.card],
    ["--theme-radius-pill", theme.radius.pill],
    ["--theme-spacing-shell-padding-x", theme.spacing.shell.paddingX],
    ["--theme-spacing-shell-padding-y", theme.spacing.shell.paddingY],
    ["--theme-spacing-shell-gap", theme.spacing.shell.gap],
    [
      "--theme-spacing-shell-compact-padding-x",
      theme.spacing.shell.compactPaddingX,
    ],
    [
      "--theme-spacing-shell-compact-padding-y",
      theme.spacing.shell.compactPaddingY,
    ],
    ["--theme-spacing-message-padding-x", theme.spacing.message.paddingX],
    ["--theme-spacing-message-padding-y", theme.spacing.message.paddingY],
    ["--theme-spacing-message-gap", theme.spacing.message.gap],
    ["--theme-spacing-control-gap", theme.spacing.control.gap],
    ["--theme-spacing-control-padding-x", theme.spacing.control.paddingX],
    ["--theme-spacing-control-padding-y", theme.spacing.control.paddingY],
    ["--theme-spacing-control-min-height", theme.spacing.control.minHeight],
    ["--theme-spacing-sidebar-row-height", theme.spacing.sidebar.rowHeight],
    [
      "--theme-spacing-input-compact-padding-x",
      theme.spacing.input.compactPaddingX,
    ],
    [
      "--theme-spacing-input-compact-padding-y",
      theme.spacing.input.compactPaddingY,
    ],
    ["--theme-spacing-input-padding-x", theme.spacing.input.paddingX],
    ["--theme-spacing-input-padding-y", theme.spacing.input.paddingY],
    ["--theme-spacing-input-gap", theme.spacing.input.gap],
    ["--theme-spacing-input-min-height", theme.spacing.input.minHeight],
    ["--theme-spacing-dropdown-padding-x", theme.spacing.dropdown.paddingX],
    ["--theme-spacing-dropdown-padding-y", theme.spacing.dropdown.paddingY],
    [
      "--theme-spacing-dropdown-chrome-padding",
      theme.spacing.dropdown.chromePadding,
    ],
    ["--theme-spacing-modal-padding", theme.spacing.modal.padding],
    [
      "--theme-spacing-modal-close-button-padding",
      theme.spacing.modal.closeButtonPadding,
    ],
    ["--theme-elevation-shell", theme.elevation.shell],
    ["--theme-elevation-input", theme.elevation.input],
    ["--theme-elevation-modal", theme.elevation.modal],
    ["--theme-elevation-dropdown", theme.elevation.dropdown],
    [
      "--theme-layout-chat-content-max-width",
      theme.layout.chat.contentMaxWidth,
    ],
    ["--theme-layout-chat-input-max-width", theme.layout.chat.inputMaxWidth],
    [
      "--theme-layout-chat-image-preview-max-width",
      theme.layout.chat.imagePreviewMaxWidth,
    ],
    [
      "--theme-layout-chat-image-preview-max-height",
      theme.layout.chat.imagePreviewMaxHeight,
    ],
    [
      "--theme-layout-code-block-collapsed-max-height",
      theme.layout.codeBlock.collapsedMaxHeight,
    ],
    [
      "--theme-layout-attachment-tile-compact-media-size",
      theme.layout.attachmentTile.compactMediaSize,
    ],
    [
      "--theme-layout-attachment-tile-compact-doc-max-width",
      theme.layout.attachmentTile.compactDocMaxWidth,
    ],
    [
      "--theme-layout-attachment-tile-medium-media-size",
      theme.layout.attachmentTile.mediumMediaSize,
    ],
    [
      "--theme-layout-attachment-tile-medium-doc-max-width",
      theme.layout.attachmentTile.mediumDocMaxWidth,
    ],
    [
      "--theme-layout-attachment-tile-staged-max-height",
      theme.layout.attachmentTile.stagedMaxHeight,
    ],
    [
      "--theme-layout-attachment-tile-staged-row-size",
      theme.layout.attachmentTile.stagedRowSize,
    ],
    [
      "--theme-layout-attachment-tile-staged-row-gap",
      theme.layout.attachmentTile.stagedRowGap,
    ],
    [
      "--theme-layout-composer-context-chip-height",
      theme.layout.composerContext.chipHeight,
    ],
    [
      "--theme-layout-composer-context-area-max-height",
      theme.layout.composerContext.areaMaxHeight,
    ],
    [
      "--theme-layout-composer-context-detail-width",
      theme.layout.composerContext.detailWidth,
    ],
    ["--theme-layout-sidebar-width", theme.layout.sidebar.width],
    ["--theme-layout-sidebar-slim-width", theme.layout.sidebar.slimWidth],
    ["--theme-layout-dropdown-min-width", theme.layout.dropdown.minWidth],
    ["--theme-layout-dropdown-wide-width", theme.layout.dropdown.wideWidth],
    [
      "--theme-layout-dropdown-viewport-margin",
      theme.layout.dropdown.viewportMargin,
    ],
    ["--theme-layout-modal-backdrop-blur", theme.layout.modal.backdropBlur],
    ["--theme-layout-modal-max-height", theme.layout.modal.maxHeight],
    ["--theme-layout-modal-max-width", theme.layout.modal.maxWidth],
    ["--theme-layout-modal-viewport-margin", theme.layout.modal.viewportMargin],
    ["--theme-avatar-user-bg", theme.colors.avatar.user.background],
    ["--theme-avatar-user-fg", theme.colors.avatar.user.foreground],
    ["--theme-avatar-assistant-bg", theme.colors.avatar.assistant.background],
    ["--theme-avatar-assistant-fg", theme.colors.avatar.assistant.foreground],
    ["--theme-diff-added-fg", theme.colors.diff.added.foreground],
    ["--theme-diff-added-bg", theme.colors.diff.added.background],
    ["--theme-diff-removed-fg", theme.colors.diff.removed.foreground],
    ["--theme-diff-removed-bg", theme.colors.diff.removed.background],
    ["--theme-info-fg", theme.colors.status.info.foreground],
    ["--theme-info-bg", theme.colors.status.info.background],
    ["--theme-info-border", theme.colors.status.info.border],
    ["--theme-success-fg", theme.colors.status.success.foreground],
    ["--theme-success-bg", theme.colors.status.success.background],
    ["--theme-success-border", theme.colors.status.success.border],
    ["--theme-warning-fg", theme.colors.status.warning.foreground],
    ["--theme-warning-bg", theme.colors.status.warning.background],
    ["--theme-warning-border", theme.colors.status.warning.border],
    ["--theme-error-fg", theme.colors.status.error.foreground],
    ["--theme-error-bg", theme.colors.status.error.background],
    ["--theme-error-border", theme.colors.status.error.border],
    ["--theme-focus-ring", theme.colors.focus.ring],
    ["--theme-focus-ring-error", theme.colors.focus.errorRing],
    ["--theme-font-body", typography.fontFamily.body],
    ["--theme-font-heading", typography.fontFamily.heading],
    ["--theme-font-semibold", typography.fontFamily.semibold],
    ["--theme-font-heading-bold", typography.fontFamily.headingBold],
    ["--theme-font-mono", typography.fontFamily.mono],
    ["--theme-font-size-xs", typography.fontSize.xs],
    ["--theme-font-size-sm", typography.fontSize.sm],
    ["--theme-font-size-base", typography.fontSize.base],
    ["--theme-font-size-lg", typography.fontSize.lg],
    ["--theme-font-size-xl", typography.fontSize.xl],
    ["--theme-font-size-2xl", typography.fontSize["2xl"]],
    ["--theme-line-height-xs", typography.lineHeight.xs],
    ["--theme-line-height-sm", typography.lineHeight.sm],
    ["--theme-line-height-base", typography.lineHeight.base],
    ["--theme-line-height-lg", typography.lineHeight.lg],
    ["--theme-line-height-xl", typography.lineHeight.xl],
    ["--theme-line-height-2xl", typography.lineHeight["2xl"]],
    ["--theme-letter-spacing-xs", typography.letterSpacing.xs],
    ["--theme-letter-spacing-sm", typography.letterSpacing.sm],
    ["--theme-letter-spacing-base", typography.letterSpacing.base],
    ["--theme-letter-spacing-lg", typography.letterSpacing.lg],
    ["--theme-letter-spacing-xl", typography.letterSpacing.xl],
    ["--theme-letter-spacing-2xl", typography.letterSpacing["2xl"]],
    ["--theme-font-weight-normal", typography.fontWeight.normal],
    ["--theme-font-weight-medium", typography.fontWeight.medium],
    ["--theme-font-weight-semibold", typography.fontWeight.semibold],
    ["--theme-font-weight-bold", typography.fontWeight.bold],
  ];
};

const buildThemeVariablesCss = (theme: Theme): string =>
  `:root {\n${getThemeVariableEntries(theme)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join("\n")}\n}`;

const syncThemeVariablesStyle = (theme: Theme) => {
  const root = document.documentElement;
  const inlineStyle = root.style;

  for (const [name] of getThemeVariableEntries(theme)) {
    inlineStyle.removeProperty(name);
  }

  let style = document.querySelector<HTMLStyleElement>(THEME_VARS_MARKER);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("data-theme-vars", "true");
  }

  style.textContent = buildThemeVariablesCss(theme);

  const themeStylesheet = document.querySelector(THEME_STYLES_MARKER);
  if (themeStylesheet) {
    document.head.insertBefore(style, themeStylesheet);
    return;
  }

  if (!style.parentNode) {
    document.head.appendChild(style);
  }
};

// Try to get the saved theme from localStorage
const getSavedTheme = (): ThemeMode => {
  if (typeof window === "undefined") return "light";

  const savedTheme = localStorage.getItem(THEME_MODE_LOCAL_STORAGE_KEY);
  if (
    savedTheme === "dark" ||
    savedTheme === "light" ||
    savedTheme === "system"
  ) {
    return savedTheme;
  }

  return "system"; // Default to system if nothing saved
};

const isTextSize = (value: unknown): value is TextSize =>
  TEXT_SIZE_OPTIONS.includes(value as TextSize);

const getSavedTextSize = (): TextSize => {
  if (typeof window === "undefined") return "default";

  const saved = localStorage.getItem(TEXT_SIZE_LOCAL_STORAGE_KEY);
  return isTextSize(saved) ? saved : "default";
};

// Get the effective theme based on the selected mode and system preference
const getEffectiveTheme = (mode: ThemeMode): "light" | "dark" => {
  if (mode === "light") return "light";
  if (mode === "dark") return "dark";

  // For system mode, check the system preference
  if (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
};

export function ThemeProvider({
  children,
  enableCustomTheme = true,
  initialThemeMode,
  persistThemeMode = true,
  initialTextSize,
  persistTextSize = true,
}: ThemeProviderProps) {
  const savedOrDefaultThemeMode = initialThemeMode ?? getSavedTheme();
  const [themeMode, setThemeMode] = useState<ThemeMode>(
    savedOrDefaultThemeMode,
  );
  const [effectiveTheme, setEffectiveTheme] = useState<"light" | "dark">(
    getEffectiveTheme(savedOrDefaultThemeMode),
  );
  const [textSize, setTextSizeState] = useState<TextSize>(
    () => initialTextSize ?? getSavedTextSize(),
  );
  const [theme, setTheme] = useState<Theme>(defaultTheme);
  const [customThemeConfig, setCustomThemeConfig] =
    useState<CustomThemeConfig | null>(null);
  const [resolvedThemeConfigPath, setResolvedThemeConfigPath] = useState<
    string | null
  >(null);
  const [isCustomTheme, setIsCustomTheme] = useState(false);
  const [iconMappings, setIconMappings] = useState<{
    fileTypes?: Record<string, string>;
    status?: Record<string, string>;
    actions?: Record<string, string>;
    navigation?: Record<string, string>;
  }>();
  const [assetPaths, setAssetPaths] =
    useState<ThemeAssetPaths>(EMPTY_ASSET_PATHS);
  const [logoPath, setLogoPath] = useState<string | null>(null);
  // Optional assets must not be resolved until the theme load has settled:
  // before then `customThemeConfig` is still null, so a pack that declares an
  // asset as absent would be indistinguishable from one that declares nothing
  // and we would fire the very request the declaration exists to prevent.
  const [isThemeLoadSettled, setIsThemeLoadSettled] = useState(false);
  // The theme whose style sheets have settled; compared by identity so a
  // newly loaded theme waits for its own.
  const [stylesheetsSettledFor, setStylesheetsSettledFor] =
    useState<CustomThemeConfig | null>(null);
  const [systemThemeOverride, setSystemThemeOverride] = useState<
    "light" | "dark" | null
  >(null);

  // Initialize theme from saved settings and try to load custom theme
  useEffect(() => {
    let isMounted = true;

    // Load theme using the configuration module
    if (!enableCustomTheme) {
      setCustomThemeConfig(null);
      setResolvedThemeConfigPath(null);
      setIsCustomTheme(false);
      setIconMappings(undefined);
      setIsThemeLoadSettled(true);
      return;
    }

    setIsThemeLoadSettled(false);

    const loadTheme = async () => {
      const loadedTheme = await loadResolvedThemeConfig(defaultThemeConfig);

      if (!isMounted) return;

      if (loadedTheme) {
        const { themeConfig, themeConfigPath } = loadedTheme;

        setCustomThemeConfig(themeConfig);
        setResolvedThemeConfigPath(themeConfigPath);
        setIsCustomTheme(true);
        // Resolve icon paths from theme config
        // Use undefined to let it fall back to env().themeCustomerName (e.g., "acme-test")
        // instead of themeConfig.name (e.g., "ACME Theme") which is the display name
        const resolvedIcons = resolveIconPaths(
          themeConfig.icons,
          undefined,
          themeConfigPath,
        );
        setIconMappings(resolvedIcons);
        setIsThemeLoadSettled(true);
        return;
      }

      setCustomThemeConfig(null);
      setResolvedThemeConfigPath(null);
      setIsCustomTheme(false);
      setIconMappings(undefined);
      setIsThemeLoadSettled(true);
    };

    void loadTheme();

    return () => {
      isMounted = false;
    };
  }, [enableCustomTheme]);

  // Load custom theme stylesheets when a custom theme is active
  useEffect(() => {
    removeThemeStylesheets();

    if (!enableCustomTheme || !customThemeConfig) return;
    if (!resolvedThemeConfigPath) return;

    const fontsCssPath = defaultThemeConfig.getFontsCssPath(
      customThemeConfig.name,
      resolvedThemeConfigPath,
    );
    const themeCssPath = defaultThemeConfig.getThemeCssPath(
      customThemeConfig.name,
      resolvedThemeConfigPath,
    );

    const links = [
      appendThemeStylesheet(fontsCssPath, "data-theme-fonts"),
      appendThemeStylesheet(themeCssPath, "data-theme-styles"),
    ].filter((link): link is HTMLLinkElement => link !== null);

    const themeVariablesStyle = document.querySelector(THEME_VARS_MARKER);
    const themeStylesheet = document.querySelector(THEME_STYLES_MARKER);
    if (themeVariablesStyle && themeStylesheet) {
      document.head.insertBefore(themeVariablesStyle, themeStylesheet);
    }

    const settle = () => setStylesheetsSettledFor(customThemeConfig);
    let pending = links.length;
    const settleOne = () => {
      pending -= 1;
      if (pending === 0) settle();
    };
    for (const link of links) {
      link.addEventListener("load", settleOne, { once: true });
      link.addEventListener("error", settleOne, { once: true });
    }
    if (pending === 0) settle();

    return () => {
      removeThemeStylesheets();
    };
  }, [customThemeConfig, enableCustomTheme, resolvedThemeConfigPath]);

  // Resolve the optional theme assets once per theme/mode, so consumers can
  // render a path without each one probing for the file itself.
  useEffect(() => {
    if (!isThemeLoadSettled) return;

    let isMounted = true;
    const isDark = effectiveTheme === "dark";

    const resolveAll = async () => {
      const entries = await Promise.all(
        THEME_ASSET_KEYS.map(
          async (key) =>
            [
              key,
              await resolveThemeAssetPath(key, {
                themeConfig: enableCustomTheme ? customThemeConfig : null,
                resolvedThemeConfigPath,
                isDark,
              }),
            ] as const,
        ),
      );

      const resolvedLogo = await resolveLogoPath(
        enableCustomTheme ? customThemeConfig : null,
        resolvedThemeConfigPath,
        isDark,
      );
      if (!isMounted) return;
      setAssetPaths(Object.fromEntries(entries) as unknown as ThemeAssetPaths);
      setLogoPath(resolvedLogo);
    };

    void resolveAll();

    return () => {
      isMounted = false;
    };
  }, [
    customThemeConfig,
    effectiveTheme,
    enableCustomTheme,
    isThemeLoadSettled,
    resolvedThemeConfigPath,
  ]);

  // Listen for system preference changes when in system mode
  useEffect(() => {
    if (themeMode !== "system") return;

    // If a host (e.g. Office add-in) has supplied an override, that defines
    // the "system" theme — skip the prefers-color-scheme listener entirely.
    if (systemThemeOverride !== null) {
      setEffectiveTheme(systemThemeOverride);
      return;
    }

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

    // Update theme when system preference changes
    const handleChange = (e: MediaQueryListEvent) => {
      setEffectiveTheme(e.matches ? "dark" : "light");
    };

    // Add event listener
    mediaQuery.addEventListener("change", handleChange);

    // Initial check
    setEffectiveTheme(mediaQuery.matches ? "dark" : "light");

    // Cleanup
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [themeMode, systemThemeOverride]);

  // Update effective theme when theme mode changes
  useEffect(() => {
    if (themeMode !== "system") {
      setEffectiveTheme(themeMode);
    }
  }, [themeMode]);

  // Update theme when effectiveTheme or customThemeConfig changes
  useEffect(() => {
    // Start with the appropriate base theme
    let baseTheme = effectiveTheme === "dark" ? darkTheme : defaultTheme;

    // Apply custom theme overrides if available
    if (customThemeConfig?.theme) {
      // Select the appropriate theme mode
      const customTheme =
        effectiveTheme === "dark"
          ? customThemeConfig.theme.dark
          : customThemeConfig.theme.light;

      if (customTheme) {
        baseTheme = mergeThemeWithOverrides(baseTheme, customTheme);
      }
    }

    setTheme(baseTheme);

    if (isThemeLoadSettled) {
      // The page's start colour stays until the loaded theme replaces it, in
      // this same frame, so the default look never shows in between.
      syncThemeVariablesStyle(baseTheme);
      document.querySelector(START_COLORS_MARKER)?.remove();
    }

    // Save to localStorage
    if (typeof window !== "undefined") {
      // Update data-theme attributes on document for potential CSS selectors
      document.documentElement.setAttribute("data-theme", effectiveTheme);

      if (customThemeConfig?.name) {
        document.documentElement.setAttribute(
          "data-theme-name",
          customThemeConfig.name,
        );
      } else {
        document.documentElement.removeAttribute("data-theme-name");
      }
    }
  }, [effectiveTheme, customThemeConfig, isThemeLoadSettled]);

  useEffect(() => {
    syncThemeVariablesStyle(theme);
  }, [theme]);
  // Replaced in place on a change, never removed then: the children's effects
  // run in between, and would read the stylesheet's defaults, which follow the
  // device's appearance, not the page's.
  useEffect(() => removeThemeVariablesStyle, []);

  // Read by the system-glass shape rules in globals.css; a layout effect for
  // the same reason as the text size below.
  const shapes = customThemeConfig?.shapes;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (shapes === "theme") {
      root.setAttribute("data-theme-shapes", "theme");
    } else {
      root.removeAttribute("data-theme-shapes");
    }

    return () => {
      root.removeAttribute("data-theme-shapes");
    };
  }, [shapes]);

  const expectsStylesheets =
    enableCustomTheme &&
    customThemeConfig !== null &&
    !!resolvedThemeConfigPath;
  const stylesheetsSettled =
    !expectsStylesheets || stylesheetsSettledFor === customThemeConfig;
  const [isThemeReady, setIsThemeReady] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setIsThemeReady(true), THEME_START_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  // After the theme's variables are applied (the merge effect above), so the
  // fonts read here are the loaded theme's.
  useEffect(() => {
    if (isThemeReady || !isThemeLoadSettled || !stylesheetsSettled) return;
    let cancelled = false;
    const ready = () => {
      if (!cancelled) setIsThemeReady(true);
    };
    const timer = setTimeout(ready, THEME_FONT_WAIT_MS);
    void loadThemeFonts().then(ready);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isThemeReady, isThemeLoadSettled, stylesheetsSettled]);

  // Shown before its theme arrived (the ceiling above), the app must not keep
  // every surface in the page colour the start style forces.
  useEffect(() => {
    if (isThemeReady) document.querySelector(START_COLORS_MARKER)?.remove();
  }, [isThemeReady]);

  // Where the engine cannot report the device's size, Erato's own setting
  // stays the way to change it.
  const [followsSystemTextSize] = useState(
    () => inHostShell() && systemTextScale() !== null,
  );

  // Layout effect: the attribute changes the root font-size, and a passive
  // effect would paint one frame at the old scale first.
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (followsSystemTextSize) {
      // People change the size in the device's settings and come back to the
      // app, so it is read again whenever the page shows.
      const apply = () => {
        root.style.setProperty(
          "--system-text-scale",
          String(systemTextScale() ?? 1),
        );
      };
      apply();
      root.setAttribute("data-text-size", "system");
      const onVisible = () => {
        if (document.visibilityState === "visible") apply();
      };
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("focus", apply);
      return () => {
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("focus", apply);
        root.removeAttribute("data-text-size");
        root.style.removeProperty("--system-text-scale");
      };
    }

    if (textSize === "default") {
      document.documentElement.removeAttribute("data-text-size");
    } else {
      document.documentElement.setAttribute("data-text-size", textSize);
    }

    return () => {
      document.documentElement.removeAttribute("data-text-size");
    };
  }, [followsSystemTextSize, textSize]);

  const toggleTheme = (mode: ThemeMode) => {
    if (persistThemeMode) {
      localStorage.setItem(THEME_MODE_LOCAL_STORAGE_KEY, mode);
    }
    setThemeMode(mode);
  };

  const setTextSize = (size: TextSize) => {
    if (persistTextSize) {
      localStorage.setItem(TEXT_SIZE_LOCAL_STORAGE_KEY, size);
    }
    setTextSizeState(size);
  };

  const contextValue: ThemeContextType = {
    theme,
    themeMode,
    setThemeMode: toggleTheme,
    textSize,
    setTextSize,
    followsSystemTextSize,
    isCustomTheme,
    customThemeName: customThemeConfig?.name,
    customThemeConfig,
    effectiveTheme,
    setSystemThemeOverride,
    iconMappings,
    assetPaths,
    logoPath,
    isThemeReady,
  };

  return (
    <ThemeContext.Provider value={contextValue}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}

/**
 * Theme context when a provider is present, `undefined` otherwise.
 *
 * Ubiquitous leaf components (avatars, for instance) get rendered in tests and
 * stories without a provider, and throwing there would be the wrong trade: a
 * component that merely wants to *style* itself should not hard-require the
 * provider.
 */
export function useOptionalTheme() {
  return useContext(ThemeContext);
}
