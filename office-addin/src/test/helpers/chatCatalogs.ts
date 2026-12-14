import { i18n } from "@lingui/core";

import { messages as deMessages } from "../../locales/de/messages.json";
import { messages as enMessages } from "../../locales/en/messages.json";
import { messages as frMessages } from "../../locales/fr/messages.json";

import type { Messages } from "@lingui/core";

const CATALOGS: Record<string, Messages> = {
  de: deMessages as unknown as Messages,
  en: enMessages as unknown as Messages,
  // Partly translated, as the pane ships it: what it leaves out comes out in English.
  fr: frMessages as unknown as Messages,
};

type SwappableI18n = { _locale: string; _locales: unknown };

/**
 * Set `hang` to have every catalog load wait forever, as a lost request does; `loaded` holds the
 * catalogs loaded so far, which a test can clear to start as a fresh pane.
 */
export const catalogControl = { hang: false, loaded: new Set<string>() };

/**
 * The library's catalog helpers as the pane uses them, on the add-in's compiled catalogs: the
 * interface stays in English, and text for the conversation's language is composed in its
 * catalog by swapping the active locale for the call, as `inLocale` does. Spread over the library
 * mock's stubs; `activateEnglish` sets the interface's language.
 */
export function chatCatalogStubs() {
  const loaded = catalogControl.loaded;
  // The pane's languages, as the library's getSupportedLocale knows them.
  const supported = (locale: string | null | undefined) => {
    const [language] = (locale ?? "").toLowerCase().split(/[-_]/);
    return ["en", "de", "fr", "pl", "es", "zh"].includes(language)
      ? language
      : null;
  };
  return {
    getSupportedLocale: supported,
    catalogLoaded: (locale: string) =>
      supported(locale) === i18n.locale || loaded.has(supported(locale) ?? ""),
    loadCatalog: async (locale: string) => {
      if (catalogControl.hang) return new Promise<boolean>(() => {});
      const language = supported(locale);
      if (!language || !CATALOGS[language]) return false;
      i18n.load(language, CATALOGS[language]);
      loaded.add(language);
      return true;
    },
    inLocale: <T>(locale: string, compose: () => T): T => {
      const language = supported(locale);
      const target = i18n as unknown as SwappableI18n;
      if (!language || (language !== i18n.locale && !loaded.has(language)))
        return compose();
      const previous = { locale: target._locale, locales: target._locales };
      target._locale = language;
      target._locales = undefined;
      try {
        return compose();
      } finally {
        target._locale = previous.locale;
        target._locales = previous.locales;
      }
    },
  };
}

/** The interface in English, with its compiled catalog. */
export function activateEnglish() {
  i18n.load("en", CATALOGS.en);
  i18n.activate("en");
}
