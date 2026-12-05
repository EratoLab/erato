import {
  deckFooter,
  footerDecision,
  footerKey,
  notTheDecks,
  tellingFooters,
} from "./powerpointFooterRule";
import { FOOTER_KINDS } from "./powerpointLayoutFrame";
import { placeholdersOf, readShapes } from "./powerpointLayouts";
import { powerpointLimit } from "./powerpointLimits";
import { officeFileId } from "./powerpointPackage";
import { runPowerPoint } from "./powerpointRun";
import {
  failed,
  normalizePowerPointText,
  readEach,
} from "./powerpointShapeRead";
import { MAX_FOOTER_SLIDES } from "./powerpointTemplateFile";

import type {
  DeckFooter,
  FooterDecision,
  FooterSources,
  SlideFooter,
} from "./powerpointFooterRule";
import type { MasterFooter } from "./powerpointTemplateFile";

/** Placeholder types a created slide leaves off where nothing fills them. */
export const LEFT_OFF_WHEN_EMPTY = new Set([
  "Body",
  "VerticalBody",
  "Subtitle",
]);

export interface MasterFooters {
  decision: FooterDecision;
  /** The footer placeholders of its visible slides that tell the decision. */
  told: number;
  /** The deck's footer by the footer source rule; absent where the file was not read. */
  footer?: DeckFooter;
  /** Texts that are never the deck's footer; absent where the file was not read. */
  sources?: FooterSources;
  /** The footer, date and slide-number types (Office.js wording) the master's slides carry with text. */
  carried: string[];
}

export interface DeckFooters {
  /** By master id. */
  masters: Map<string, MasterFooters>;
  /**
   * By slide id, for the slides new ones follow: its master and footer, null where it carries none,
   * is hidden, or shows a sample text.
   */
  anchors: Map<string, { masterId: string; footer: string | null }>;
}

/** What only the presentation file tells: Office.js does not say which slides are hidden. */
export interface DeckFooterFacts {
  /** Hidden slides by sldId, the number before "#" in an Office.js slide id. */
  hidden: ReadonlySet<string>;
  /** By Office.js master id. */
  masters: ReadonlyMap<
    string,
    Pick<MasterFooter, "samples" | "hiddenOnly" | "title" | "contentFooter">
  >;
}

/**
 * The slides whose footers tell their master's: its first `MAX_FOOTER_SLIDES` slides in deck order,
 * hidden ones too, as the presentation file is read, less the hidden ones.
 */
export function footerEvidence<T extends { slideMaster: { id: string } }>(
  slides: readonly T[],
  masterIds: ReadonlySet<string>,
  hidden: (slide: T) => boolean,
): T[] {
  const counted = new Map<string, number>();
  return slides.filter((slide) => {
    const master = slide.slideMaster.id;
    const seen = counted.get(master) ?? 0;
    if (!masterIds.has(master) || seen >= MAX_FOOTER_SLIDES) return false;
    counted.set(master, seen + 1);
    return !hidden(slide);
  });
}

export const noDeckFooters = (): DeckFooters => ({
  masters: new Map(),
  anchors: new Map(),
});

/**
 * Each master's footer decision from the footer placeholders of its live visible slides, the footer
 * kinds they carry, and the footers of the slides new ones follow. Without `facts` no slide tells,
 * as hidden ones cannot be told apart.
 */
export async function readDeckFooters(
  masterIds: ReadonlySet<string>,
  anchorIds: ReadonlySet<string>,
  facts: DeckFooterFacts | null,
  timeoutMs?: number,
): Promise<DeckFooters> {
  if (masterIds.size === 0) return noDeckFooters();
  return runPowerPoint(async (context) => {
    const slides = context.presentation.slides.load(
      "items/id,items/slideMaster/id",
    );
    await context.sync();
    const hidden = (slide: PowerPoint.Slide) =>
      !facts || facts.hidden.has(officeFileId(slide.id) ?? "");
    const evidence = footerEvidence(slides.items, masterIds, hidden);
    const read = [
      ...new Set([
        ...evidence,
        ...slides.items.filter((slide) => anchorIds.has(slide.id)),
      ]),
    ];
    const lists = await readShapes(
      context,
      read.map((slide) => slide.shapes),
      true,
      false,
    );
    const shapes = read.flatMap((slide, i) => {
      const list = lists[i];
      return list
        ? placeholdersOf(list)
            .filter((shape) => shape.type && FOOTER_KINDS[shape.type])
            .map((shape) => ({ slide, shape }))
        : [];
    });
    const texts = await readEach(context, shapes, ({ shape }) => {
      const range = shape.proxy
        .getTextFrameOrNullObject()
        .textRange.load("text");
      return () => range.text;
    });
    /** By slide id and type; null where PowerPoint refused a text. */
    const kinds = new Map<string, Map<string, string | null>>();
    /** By slide id: the text of each footer placeholder PowerPoint handed over. */
    const slideFooters = new Map<string, SlideFooter[]>();
    shapes.forEach(({ slide, shape }, i) => {
      const own = kinds.get(slide.id) ?? new Map<string, string | null>();
      const text = texts[i];
      const got = failed(text) ? null : normalizePowerPointText(text).trim();
      if (!own.has(shape.type!)) own.set(shape.type!, got);
      kinds.set(slide.id, own);
      if (shape.type === "Footer" && got !== null)
        slideFooters.set(slide.id, [
          ...(slideFooters.get(slide.id) ?? []),
          { text: got },
        ]);
    });

    const footers = noDeckFooters();
    for (const id of masterIds) {
      const own = evidence.filter((slide) => slide.slideMaster.id === id);
      const told = own.flatMap((slide) => slideFooters.get(slide.id) ?? []);
      const carried = Object.keys(FOOTER_KINDS).filter((type) =>
        own.some((slide) => !!kinds.get(slide.id)?.get(type)),
      );
      const file = facts?.masters.get(id);
      const decision = footerDecision(told, file?.samples);
      footers.masters.set(id, {
        decision,
        told: tellingFooters(told, file?.samples).length,
        ...(file
          ? {
              footer: deckFooter(decision, file.title, file.contentFooter),
              sources: { samples: file.samples, hiddenOnly: file.hiddenOnly },
            }
          : {}),
        carried,
      });
    }
    for (const slide of read) {
      if (!anchorIds.has(slide.id)) continue;
      const footer = kinds.get(slide.id)?.get("Footer");
      const sample = facts?.masters
        .get(slide.slideMaster.id)
        ?.samples.some(
          (text) => footer && footerKey(text) === footerKey(footer),
        );
      footers.anchors.set(slide.id, {
        masterId: slide.slideMaster.id,
        footer: !hidden(slide) && !sample ? footer || null : null,
      });
    }
    return footers;
  }, timeoutMs);
}

export type FooterPlan =
  | { write: string; titleSlide?: true }
  | { leaveOff: true }
  | null;

/**
 * A created slide's footer by the footer source rule: the text the master's visible slides carry.
 * An inserted slide (`carried` its own footer text) keeps a footer it carries and otherwise stays
 * as it is. An added slide, and an inserted one whose footer is not the deck's (`notTheDecks`), is
 * left off where most visible slides carry an empty footer; where they do not tell, it takes the
 * footer of the slide it follows, else the title slide's line, else is left off. Where fewer than
 * `footer_evidence_slides` footers tell, the slide it follows comes first. A footer with a field,
 * or a deck whose file was not read, keeps PowerPoint's (null).
 */
export function footerPlan(
  footers: DeckFooters,
  masterId: string,
  anchorSlideId: string | null,
  carried?: string | null,
): FooterPlan {
  const master = footers.masters.get(masterId);
  if (!master?.footer || master.footer.field) return null;
  const replaced = !!carried && !!notTheDecks(carried, master.sources);
  if (carried?.trim() && !replaced) return null;
  const added = carried === undefined || replaced;
  const { decision, footer } = master;
  const anchor = anchorSlideId ? footers.anchors.get(anchorSlideId) : undefined;
  const follows = added && anchor?.masterId === masterId ? anchor.footer : null;
  if (follows && master.told < powerpointLimit("footer_evidence_slides"))
    return { write: follows };
  if (footer.source === "slides" && footer.text) return { write: footer.text };
  if (!added) return null;
  if (decision.kind === "none") return { leaveOff: true };
  if (follows) return { write: follows };
  return footer.text
    ? { write: footer.text, titleSlide: true }
    : { leaveOff: true };
}
