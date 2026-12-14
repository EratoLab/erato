import { getSupportedLocale } from "@erato/frontend/library";
import { i18n } from "@lingui/core";

/**
 * The languages whose catalogs translate every message the card uses. A conversation in another
 * of the pane's languages (French, Spanish, Polish, Chinese today) gets the card in the
 * interface's language rather than in a mix of its own and English. A test keeps this list and
 * the catalogs in step.
 */
export const CARD_LANGUAGES: ReadonlySet<string> = new Set(["en", "de"]);

/** How long the card waits for the conversation's catalog before it uses the interface's. */
export const CATALOG_TIMEOUT_MS = 2000;

/** `promise`, or `fallback` once `ms` have passed without it. */
export function withinTime<T>(
  promise: Promise<T>,
  fallback: T,
  ms = CATALOG_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** The interface's language, as the card falls back to it. */
export const interfaceLanguage = () => getSupportedLocale(i18n.locale) ?? "en";

/**
 * The language the card shows a change's own text in: the conversation's, as the call names it
 * with a tag, where the card has a complete catalog for it; else the interface's. A wrong but
 * valid tag is taken as given: the benchmark measures it, the pane does not guess.
 */
export function chatLanguage(tag: string | null | undefined): string {
  const chat = getSupportedLocale(tag);
  return chat && CARD_LANGUAGES.has(chat) ? chat : interfaceLanguage();
}
