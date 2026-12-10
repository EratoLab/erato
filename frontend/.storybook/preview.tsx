import type { Preview } from "@storybook/react";
import React, { useEffect } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  availableModelsQuery,
  facetsQuery,
} from "../src/lib/generated/v1betaApi/v1betaApiComponents";
import "../src/styles/globals.css";

// Import Geist fonts
import "non.geist"; // Imports Geist Sans Variable
import "non.geist/mono"; // Imports Geist Mono Variable
import {
  ThemeProvider,
  useTheme,
} from "../src/components/providers/ThemeProvider";
import type {
  TextSize,
  ThemeMode,
} from "../src/components/providers/ThemeProvider";
import { FeatureConfigProvider } from "../src/providers/FeatureConfigProvider";
import { RootProvider } from "../src/providers/RootProvider";
import { defaultTheme, darkTheme } from "../src/config/theme";
import { themes as storybookThemes } from "storybook/theming";
import type { Decorator } from "@storybook/react";

// I18n imports
import { i18n, type Messages } from "@lingui/core";
import { I18nProvider } from "@lingui/react";

// Add type checking for themes
declare module "@storybook/react" {
  interface Parameters {
    theme?: any;
    locale?: string;
  }
}

const TOOLTIP_EN_MESSAGES: Record<string, string> = {
  "assistant.form.description.helpText": " ",
  "assistant.form.facets.enforce.helpText": " ",
  "assistant.form.facets.helpText": " ",
  "assistant.form.files.helpText": " ",
  "assistant.form.model.helpText": " ",
  "assistant.form.systemPrompt.tooltip":
    "Optional: Include constraints or special behavior for this assistant.",
  "assistant.form.defaultModel.tooltip":
    "Optional: Select a default model to use for this assistant.",
  "assistant.form.defaultFiles.tooltip":
    "Optional: These files are always available to the assistant.",
  "assistant.form.defaultTools.tooltip":
    "Optional: Configure which tools should be selected by default in chats started from this assistant",
  "assistant.form.enforceTools.tooltip":
    "When enabled, users cannot change the selected tools in chats derived from this assistant.",
  "chat.message.image_advisory":
    "Please ensure that your usage of the generated image complies with legal and company guideline regarding e.g. intellectual property usage.",
};

const normalizeLocale = (locale: string) => {
  if (locale === "en-tooltips") {
    return { baseLocale: "en", extraMessages: TOOLTIP_EN_MESSAGES };
  }

  return { baseLocale: locale, extraMessages: null };
};

// Storybook awaits loaders before rendering and before running a story's play function.
const loadLocale: NonNullable<Preview["loaders"]>[number] = async ({
  globals,
}) => {
  const { baseLocale, extraMessages } = normalizeLocale(globals.locale || "en");
  const { messages } = await import(
    `../src/locales/${baseLocale}/messages.json`
  );
  Object.defineProperties(navigator, {
    language: { value: baseLocale, configurable: true },
    languages: { value: [baseLocale, "en"], configurable: true },
  });
  i18n.loadAndActivate({
    locale: baseLocale,
    messages: { ...messages, ...extraMessages } as Messages,
  });
  return {};
};

const withI18n: Decorator = (Story) => (
  <I18nProvider i18n={i18n}>
    <Story />
  </I18nProvider>
);

// Component to sync Storybook's theme selection with ThemeProvider
const ThemeSynchronizer: React.FC<{
  children: React.ReactNode;
  storybookTheme: ThemeMode;
  storybookTextSize: TextSize;
}> = ({ children, storybookTheme, storybookTextSize }) => {
  const { setThemeMode, setTextSize } = useTheme();

  // Sync Storybook theme with ThemeProvider
  useEffect(() => {
    // Set the theme mode
    setThemeMode(storybookTheme);
  }, [storybookTheme, setThemeMode]);

  useEffect(() => {
    setTextSize(storybookTextSize);
  }, [storybookTextSize, setTextSize]);

  return <>{children}</>;
};

// This component syncs the background with the selected theme
const ThemeBackground: React.FC<{
  children: React.ReactNode;
  selectedTheme: string;
}> = ({ children, selectedTheme }) => {
  // Apply styles directly to the root element
  useEffect(() => {
    const storyRoot = document.querySelector("#storybook-root");
    if (storyRoot) {
      // Apply theme-specific background and text colors
      if (selectedTheme === "dark") {
        (storyRoot as HTMLElement).style.background =
          darkTheme.colors.background.primary;
        (storyRoot as HTMLElement).style.color =
          darkTheme.colors.foreground.primary;
      } else {
        (storyRoot as HTMLElement).style.background =
          defaultTheme.colors.background.primary;
        (storyRoot as HTMLElement).style.color =
          defaultTheme.colors.foreground.primary;
      }
    }

    // Fix scrolling in Storybook by overriding the global overflow: hidden
    document.documentElement.style.overflow = "auto";
    document.body.style.overflow = "auto";
  }, [selectedTheme]);

  return <>{children}</>;
};

// Create the decorator function using our component
const withThemeBackground: Decorator = (Story, context) => {
  // Get the current selected theme from Storybook globals
  const { globals } = context;
  const selectedTheme = globals.theme || "light";

  return (
    <ThemeBackground selectedTheme={selectedTheme}>
      <Story />
    </ThemeBackground>
  );
};

// Router decorator to provide React Router context
const withRouter: Decorator = (Story) => {
  return (
    <MemoryRouter initialEntries={["/"]}>
      <Story />
    </MemoryRouter>
  );
};

// QueryClient decorator to provide React Query context
const withQueryClient: Decorator = (Story) => {
  // Create a new QueryClient instance for each story to avoid caching issues
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false, // Disable retries in Storybook for faster feedback
        staleTime: 0, // Don't cache data in Storybook
        gcTime: 0, // Don't keep data in garbage collection
      },
    },
  });

  // Storybook has no server. A send waits for the models and the tools, so
  // they are answered as a server with none would answer, kept and never
  // asked again (the defaults above would drop them or refetch into an
  // error). A story that needs its own sets them after this.
  const modelsKey = availableModelsQuery({}).queryKey;
  const facetsKey = facetsQuery({}).queryKey;
  for (const key of [modelsKey, facetsKey]) {
    queryClient.setQueryDefaults(key, {
      staleTime: Infinity,
      gcTime: Infinity,
    });
  }
  queryClient.setQueryData(modelsKey, []);
  queryClient.setQueryData(facetsKey, {
    facets: [],
    global_facet_settings: undefined,
  });

  return (
    <QueryClientProvider client={queryClient}>
      <Story />
    </QueryClientProvider>
  );
};

// FeatureConfig decorator to provide feature flags context
const withFeatureConfig: Decorator = (Story) => {
  return (
    <FeatureConfigProvider>
      <Story />
    </FeatureConfigProvider>
  );
};

// The same provider stack the app mounts, so a story can render a real
// connected component instead of a stand-in. Story files that assemble their
// own partial stack silently lose whichever provider they omit — ChatInput
// rendered blank for exactly that reason.
const withAppProviders: Decorator = (Story) => {
  return (
    <RootProvider>
      <Story />
    </RootProvider>
  );
};

// Main theme decorator that ties everything together
// What the page looks like inside an app that offers system glass, as
// main.tsx marks it there.
function SystemGlassRoot({
  on,
  children,
}: {
  on: boolean;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const root = document.documentElement;
    if (on) {
      root.setAttribute("data-system-glass", "");
    } else {
      root.removeAttribute("data-system-glass");
    }
    return () => root.removeAttribute("data-system-glass");
  }, [on]);
  return <>{children}</>;
}

const withSystemGlass: Decorator = (Story, context) => (
  <SystemGlassRoot on={context.globals.systemGlass === "on"}>
    <Story />
  </SystemGlassRoot>
);

const withThemeDecorator: Decorator = (Story, context) => {
  const { globals } = context;
  const selectedTheme = (globals.theme || "light") as ThemeMode;
  const selectedTextSize = (globals.textSize || "default") as TextSize;

  return (
    <ThemeProvider
      initialThemeMode={selectedTheme}
      initialTextSize={selectedTextSize}
      persistThemeMode={false}
      persistTextSize={false}
    >
      <ThemeSynchronizer
        storybookTheme={selectedTheme}
        storybookTextSize={selectedTextSize}
      >
        <Story />
      </ThemeSynchronizer>
    </ThemeProvider>
  );
};

const VIEWPORTS = {
  mobile: {
    name: "Mobile",
    styles: {
      width: "320px",
      height: "568px",
    },
  },
  tablet: {
    name: "Tablet",
    styles: {
      width: "768px",
      height: "1024px",
    },
  },
  desktop: {
    name: "Desktop",
    styles: {
      width: "1024px",
      height: "768px",
    },
  },
};

const preview: Preview = {
  loaders: [loadLocale],
  initialGlobals: {
    theme: "light",
    textSize: "default",
    systemGlass: "off",
    locale: "en",
  },
  globalTypes: {
    theme: {
      name: "Theme",
      description: "Global theme for components",
      toolbar: {
        // The icon for the toolbar item
        icon: "circlehollow",
        // Array of options
        items: [
          { value: "light", icon: "circlehollow", title: "Light Theme" },
          { value: "dark", icon: "circle", title: "Dark Theme" },
        ],
        // Property that specifies if the name of the item will be displayed
        showName: true,
      },
    },
    textSize: {
      name: "Text size",
      description: "User text-size preference (root font-size scale)",
      toolbar: {
        icon: "zoom",
        items: [
          { value: "small", title: "Small" },
          { value: "default", title: "Default" },
          { value: "large", title: "Large" },
          { value: "x-large", title: "Extra large" },
        ],
        showName: true,
      },
    },
    systemGlass: {
      name: "System glass",
      description: "Inside an app with system glass (html[data-system-glass])",
      toolbar: {
        icon: "mobile",
        items: [
          { value: "off", title: "Browser" },
          { value: "on", title: "App with system glass" },
        ],
        showName: true,
      },
    },
    locale: {
      name: "Locale",
      description: "Global locale for internationalization",
      toolbar: {
        icon: "globe",
        items: [
          { value: "en", title: "🇺🇸 English" },
          { value: "en-tooltips", title: "🇺🇸 English (tooltips)" },
          { value: "de", title: "🇩🇪 Deutsch" },
          { value: "fr", title: "🇫🇷 Français" },
          { value: "pl", title: "🇵🇱 Polski" },
          { value: "es", title: "🇪🇸 Español" },
        ],
        showName: true,
        dynamicTitle: true,
      },
    },
  },
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    // Keep the themes parameter to enable native Storybook theme controls
    themes: {
      default: "light",
      list: [
        {
          name: "light",
          color: defaultTheme.colors.foreground.primary,
          background: { default: defaultTheme.colors.background.primary },
        },
        {
          name: "dark",
          color: darkTheme.colors.foreground.primary,
          background: { default: darkTheme.colors.background.primary },
        },
      ],
    },
    docs: {
      theme: storybookThemes.light,
    },
    viewport: {
      options: VIEWPORTS,
    },
    backgrounds: {
      disable: true, // Disable the backgrounds addon as we'll handle it with themes
    },
  },
  decorators: [
    // Later entries wrap earlier ones, so this list runs innermost-first. The
    // app's own providers sit closest to the story, inside the infrastructure
    // ones (router, query client, feature config) that they depend on.
    withAppProviders,

    // Apply Router context first (needed for components using useNavigate)
    withRouter,

    // Apply QueryClient context second (needed for React Query hooks)
    withQueryClient,

    // Apply FeatureConfig context third (needed for feature flags)
    withFeatureConfig,

    // Apply i18n context fourth (before theme)
    withI18n,

    // Apply theme background based on selected theme
    withThemeBackground,

    // Main theme decorator that properly integrates with your ThemeProvider
    withThemeDecorator,

    withSystemGlass,
  ],
};

export default preview;
