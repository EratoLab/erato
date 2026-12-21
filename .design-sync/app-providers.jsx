// design-sync: entry wrapper for the Design System bundle (bundled by slim-entry.mjs).
// Re-exports the published library unchanged, plus:
//  - MemoryRouter / QueryClient / QueryClientProvider: the SAME copies the library's
//    components use (connected components need router + react-query context), and
//  - AppProviders: one wrapper that mirrors frontend/.storybook/preview.tsx's
//    decorator chain (theme + i18n + feature config + react-query + router + the
//    app's profile / file-capability / chat providers), so a design renders the
//    connected components the way Storybook does.
// Must stay the FIRST import: sets window.API_ROOT_URL before library modules evaluate.
import "./api-root-default.js";
import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ChatProvider,
  dynamicActivate,
  EratoUiProvider,
  FileCapabilitiesProvider,
  getValidLocale,
  i18n,
  ProfileProvider,
} from "../frontend/dist-library/library.mjs";

export * from "../frontend/dist-library/library.mjs";
export { MemoryRouter, QueryClient, QueryClientProvider };
// Internal (not in index.d.ts): the bundle's ONLY copies of react-query, react-router and lingui,
// so story previews that import them share contexts with the components
// (.design-sync/overrides/story-imports.mjs redirects those imports here).
export * as __dsReactQuery from "@tanstack/react-query";
export * as __dsReactRouter from "react-router-dom";
export * as __dsLinguiCore from "@lingui/core";
export * as __dsLinguiReact from "@lingui/react";

/**
 * App-level providers for rendering Erato components outside the app: theme,
 * i18n, feature config, react-query, router, profile, file capabilities and chat.
 * Wrap a whole design in it once. Children render once the locale's message
 * catalog is active: labels translated with Lingui's non-reactive `t` macro
 * would otherwise keep showing raw message IDs (the app and Storybook both
 * activate the catalog before their first render too).
 */
export function AppProviders({
  children,
  themeMode = "light",
  textSize = "default",
  locale = "en",
  featureConfig,
  initialEntries = ["/"],
}) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0 } },
      }),
  );
  const validLocale = getValidLocale(locale);
  const [readyLocale, setReadyLocale] = useState(null);
  useEffect(() => {
    let live = true;
    Promise.resolve(dynamicActivate(validLocale))
      .catch(() => {})
      .then(() => {
        if (live) setReadyLocale(i18n.locale);
      });
    return () => {
      live = false;
    };
  }, [validLocale]);
  return (
    <EratoUiProvider
      themeMode={themeMode}
      textSize={textSize}
      locale={locale}
      featureConfig={featureConfig}
    >
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={initialEntries}>
          <ProfileProvider>
            <FileCapabilitiesProvider>
              <ChatProvider>
                {readyLocale === validLocale ? children : null}
              </ChatProvider>
            </FileCapabilitiesProvider>
          </ProfileProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </EratoUiProvider>
  );
}
