import {
  catalogLoaded,
  getSupportedLocale,
  inLocale,
  loadCatalog,
} from "@erato/frontend/library";
import { useEffect, useState } from "react";

import { cardChangeCount } from "../utils/powerpointCardItems";
import { CARD_LANGUAGES, withinTime } from "../utils/powerpointCardLanguage";
import {
  cardShowAllText,
  cardShowFewerText,
  cardUnconfirmedHeading,
} from "../utils/powerpointCardText";
import { powerpointCardView, shownItems } from "../utils/powerpointCardView";

import type { CardItem } from "../utils/powerpointCardItems";
import type { CardReceipt } from "../utils/powerpointCardReceipt";
import type { CardView } from "../utils/powerpointCardView";

/**
 * The conversation's language for text about a change, with its catalog loaded beside the
 * interface's. Until the catalog is there (at most CATALOG_TIMEOUT_MS) nothing is drawn; where
 * the card has no complete catalog for it, or it does not come, the text is in the interface's
 * language and `lang` says so.
 */
export function useChatLanguage(language: string | null | undefined): {
  ready: boolean;
  lang: string | undefined;
  compose: <T>(compose: () => T) => T;
} {
  const chat = getSupportedLocale(language);
  const supported = chat && CARD_LANGUAGES.has(chat) ? chat : null;
  const [settled, setSettled] = useState<string | null>(null);
  const ready = !supported || settled === supported || catalogLoaded(supported);
  useEffect(() => {
    if (!supported || ready) return;
    let live = true;
    void withinTime(
      loadCatalog(supported).catch(() => false),
      false,
    ).then(() => {
      if (live) setSettled(supported);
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

/** Whether the checks after the write confirmed an item's change. */
export type CardItemStatus = "made" | "unconfirmed";

/** What the result card knows beyond the receipt: what was confirmed, where slides are now. */
export interface CardOutcome {
  /** By the item's index in the receipt. */
  status: (index: number) => CardItemStatus;
  /** Slides as they are after the change; null for one that went. */
  renumber: (slide: number) => number | null;
  /** The undo steps the apply made; null where it is not certain what was written. */
  undoSteps: number | null;
}

function CardGroups({ view, lang }: { view: CardView; lang?: string }) {
  return (
    <div className="space-y-2" lang={lang}>
      {view.groups.map((group) => (
        <div key={group.slide ?? "deck"} className="space-y-0.5">
          {group.heading ? (
            <p className="font-medium text-theme-fg-primary">{group.heading}</p>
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
  );
}

/**
 * Every change of a PowerPoint change, by slide, from its receipt: each shape's changes under
 * what the card calls it, old → new, the warnings under their slide, then how to undo it. The
 * change's own text is in the conversation's language; buttons and headings are in the
 * interface's. The approval card numbers slides as they are while it asks; the result card
 * (`outcome`) numbers them as they are after the change, lists as made only what the checks
 * confirmed, and the rest apart, without an undo count where nothing is certain.
 */
export function PowerPointChangeList({
  receipt,
  flagCount = 0,
  outcome,
}: {
  receipt: CardReceipt;
  /** How many changes the user makes by hand, which the list counts and "Check this" names. */
  flagCount?: number;
  outcome?: CardOutcome;
}) {
  const chat = useChatLanguage(receipt.language);
  const [all, setAll] = useState(false);
  if (!chat.ready) return null;
  const indexed = receipt.items.map((item, index) => ({ item, index }));
  const confirmed = (index: number) =>
    !outcome || outcome.status(index) === "made";
  const made: CardItem[] = indexed.flatMap(({ item, index }) =>
    confirmed(index) ? [item] : [],
  );
  const open: CardItem[] = indexed.flatMap(({ item, index }) =>
    confirmed(index) ? [] : [item],
  );
  const shown = shownItems(made, all);
  const shortens = shownItems(made, false).length < made.length;
  const view = chat.compose(() =>
    powerpointCardView(receipt, shown, flagCount, {
      ...(outcome
        ? { renumber: outcome.renumber, undoSteps: outcome.undoSteps }
        : {}),
      notes: made.length > 0,
    }),
  );
  const unconfirmed =
    open.length > 0
      ? chat.compose(() =>
          powerpointCardView(receipt, open, 0, {
            ...(outcome ? { renumber: outcome.renumber } : {}),
            undoSteps: null,
            notes: false,
            warnings: false,
          }),
        )
      : null;
  return (
    <div
      className="space-y-2 text-sm text-theme-fg-secondary"
      data-testid="powerpoint-change-list"
    >
      <CardGroups view={view} lang={chat.lang} />
      {shortens || all ? (
        <button
          type="button"
          className="text-sm font-medium text-theme-fg-primary underline"
          aria-expanded={all}
          onClick={() => setAll((on) => !on)}
        >
          {all ? cardShowFewerText() : cardShowAllText(cardChangeCount(made))}
        </button>
      ) : null}
      {unconfirmed ? (
        <div
          className="space-y-1"
          data-testid="powerpoint-change-list-unconfirmed"
        >
          <p className="font-medium text-theme-fg-primary">
            {cardUnconfirmedHeading()}
          </p>
          <CardGroups view={unconfirmed} lang={chat.lang} />
        </div>
      ) : null}
      {view.tail.length > 0 ? (
        <p dir="auto" lang={chat.lang} className="[overflow-wrap:anywhere]">
          {view.tail.join(" ")}
        </p>
      ) : null}
    </div>
  );
}
