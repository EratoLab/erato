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
  cardCountText,
  cardNotMadeHeading,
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
export interface ChatLanguage {
  ready: boolean;
  lang: string | undefined;
  compose: <T>(compose: () => T) => T;
}

export function useChatLanguage(
  language: string | null | undefined,
): ChatLanguage {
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
export type CardItemStatus = "made" | "not_made" | "unconfirmed";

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

/** One part of the result card under its heading: changes not made, or not confirmed. */
function OpenPart({
  heading,
  view,
  lang,
  testId,
}: {
  heading: string;
  view: CardView;
  lang?: string;
  testId: string;
}) {
  return (
    <div className="space-y-1" data-testid={testId}>
      <p className="font-medium text-theme-fg-primary">{heading}</p>
      <CardGroups view={view} lang={lang} />
    </div>
  );
}

/**
 * Every change of a PowerPoint change, by slide, from its receipt: each shape's changes under
 * what the card calls it, old → new, the warnings under their slide, then how to undo it. The
 * change's own text is in the conversation's language; buttons and headings are in the
 * interface's. The approval card numbers slides as they are while it asks, and counts the
 * changes in a line of its own, apart from the model's sentence over the card. The result card
 * (`outcome`) numbers them as the apply found them, lists as made only what the checks confirmed,
 * worded as done, and apart, worded as planned, what they found not made and what they could not
 * confirm, without an undo count where nothing is certain.
 */
export function PowerPointChangeList({
  receipt,
  flagCount = 0,
  outcome,
  language,
}: {
  receipt: CardReceipt;
  /** How many changes the user makes by hand, which the list counts and "Check this" names. */
  flagCount?: number;
  outcome?: CardOutcome;
  /** The card's language as its card already loads it, so both draw at the same moment. */
  language?: ChatLanguage;
}) {
  const own = useChatLanguage(language ? null : receipt.language);
  const chat = language ?? own;
  const [all, setAll] = useState(false);
  if (!chat.ready) return null;
  const statusOf = (index: number): CardItemStatus =>
    outcome ? outcome.status(index) : "made";
  const part = (status: CardItemStatus) =>
    receipt.items.filter((_, index) => statusOf(index) === status);
  const made = part("made");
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
  const open = (items: CardItem[]) =>
    items.length > 0
      ? chat.compose(() =>
          powerpointCardView(receipt, items, 0, {
            ...(outcome ? { renumber: outcome.renumber } : {}),
            done: false,
            undoSteps: null,
            notes: false,
            warnings: false,
          }),
        )
      : null;
  const notMade = open(part("not_made"));
  const unconfirmed = open(part("unconfirmed"));
  const count = outcome
    ? null
    : chat.compose(() => cardCountText(receipt.items));
  return (
    <div
      className="space-y-2 text-sm text-theme-fg-secondary"
      data-testid="powerpoint-change-list"
    >
      {count ? (
        <p
          dir="auto"
          lang={chat.lang}
          className="text-theme-fg-primary"
          data-testid="powerpoint-change-count"
        >
          {count}
        </p>
      ) : null}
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
      {notMade ? (
        <OpenPart
          heading={cardNotMadeHeading()}
          view={notMade}
          lang={chat.lang}
          testId="powerpoint-change-list-not-made"
        />
      ) : null}
      {unconfirmed ? (
        <OpenPart
          heading={cardUnconfirmedHeading()}
          view={unconfirmed}
          lang={chat.lang}
          testId="powerpoint-change-list-unconfirmed"
        />
      ) : null}
      {view.tail.length > 0 ? (
        <p dir="auto" lang={chat.lang} className="[overflow-wrap:anywhere]">
          {view.tail.join(" ")}
        </p>
      ) : null}
    </div>
  );
}
