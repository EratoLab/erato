import {
  catalogLoaded,
  getSupportedLocale,
  inLocale,
  loadCatalog,
} from "@erato/frontend/library";
import { useEffect, useState } from "react";

import { cardChangeCount } from "../utils/powerpointCardItems";
import {
  cardShowAllText,
  cardShowFewerText,
} from "../utils/powerpointCardText";
import {
  COLLAPSE_OVER,
  powerpointCardView,
  shownItems,
} from "../utils/powerpointCardView";

import type { CardReceipt } from "../utils/powerpointCardReceipt";

/**
 * The conversation's language for text about a change, with its catalog loaded beside the
 * interface's. Until the catalog is there nothing is drawn; where there is none, the text falls
 * back to the interface's language and `lang` says so.
 */
export function useChatLanguage(language: string | null | undefined): {
  ready: boolean;
  lang: string | undefined;
  compose: <T>(compose: () => T) => T;
} {
  const supported = getSupportedLocale(language);
  const [loaded, setLoaded] = useState<string | null>(null);
  const ready = !supported || loaded === supported || catalogLoaded(supported);
  useEffect(() => {
    if (!supported || ready) return;
    let live = true;
    void loadCatalog(supported)
      .catch(() => false)
      .then(() => {
        if (live) setLoaded(supported);
      });
    return () => {
      live = false;
    };
  }, [supported, ready]);
  const inChat = !!supported && catalogLoaded(supported);
  return {
    ready,
    lang: inChat ? supported : undefined,
    compose: (compose) =>
      inChat && supported ? inLocale(supported, compose) : compose(),
  };
}

/**
 * Every change of a PowerPoint change, by slide, from its receipt: each shape's changes under
 * what the card calls it, old → new, the warnings under their slide, then how to undo it. The
 * change's own text is in the conversation's language; the button that opens a long list is in
 * the interface's.
 */
export function PowerPointChangeList({
  receipt,
  flagCount = 0,
  showTail = true,
}: {
  receipt: CardReceipt;
  /** How many changes the user makes by hand, which the list counts and "Check this" names. */
  flagCount?: number;
  showTail?: boolean;
}) {
  const chat = useChatLanguage(receipt.language);
  const [all, setAll] = useState(false);
  if (!chat.ready) return null;
  const { items } = receipt;
  const shown = shownItems(items, all);
  const view = chat.compose(() =>
    powerpointCardView(receipt, shown, flagCount),
  );
  const shortens = items.length > COLLAPSE_OVER;
  const total = cardChangeCount(items);
  return (
    <div
      className="space-y-2 text-sm text-theme-fg-secondary"
      data-testid="powerpoint-change-list"
    >
      <div className="space-y-2" lang={chat.lang}>
        {view.groups.map((group) => (
          <div key={group.slide ?? "deck"} className="space-y-0.5">
            {group.heading ? (
              <p className="font-medium text-theme-fg-primary">
                {group.heading}
              </p>
            ) : null}
            <ul className="space-y-0.5">
              {group.entries.map((entry, i) =>
                entry.label ? (
                  <li key={i} dir="auto" className="[overflow-wrap:anywhere]">
                    <span className="text-theme-fg-primary">{entry.label}</span>
                    <ul className="list-disc ps-5">
                      {entry.lines.map((line, k) => (
                        <li key={k} className="whitespace-pre-wrap">
                          {line}
                        </li>
                      ))}
                    </ul>
                  </li>
                ) : (
                  entry.lines.map((line, k) => (
                    <li
                      key={`${i}-${k}`}
                      dir="auto"
                      className="[overflow-wrap:anywhere] whitespace-pre-wrap"
                    >
                      {line}
                    </li>
                  ))
                ),
              )}
              {group.warnings.map((text, i) => (
                <li
                  key={`warning-${i}`}
                  dir="auto"
                  className="[overflow-wrap:anywhere] italic"
                  data-testid="powerpoint-change-warning"
                >
                  {text}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {shortens ? (
        <button
          type="button"
          className="text-sm font-medium text-theme-fg-primary underline"
          aria-expanded={all}
          onClick={() => setAll((open) => !open)}
        >
          {all ? cardShowFewerText() : cardShowAllText(total)}
        </button>
      ) : null}
      {showTail && view.tail.length > 0 ? (
        <p dir="auto" lang={chat.lang} className="[overflow-wrap:anywhere]">
          {view.tail.join(" ")}
        </p>
      ) : null}
    </div>
  );
}
