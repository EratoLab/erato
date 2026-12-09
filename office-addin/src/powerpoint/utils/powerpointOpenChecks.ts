import { isBigTitle, layoutRoles, roleWeights } from "./powerpointLayoutRoles";
import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";

import type { LayoutAnalysis } from "./powerpointLayouts";

/**
 * What the slides a change created or laid out anew leave for the user to check, where a clean
 * apply asks for no model round: their empty text placeholders, and new slides without the deck's
 * footer line. The pane lists it under the change, and later turns keep it in the change's
 * receipt, so its JSON stays within MAX_OPEN_CHECKS_BYTES (the server replays a kept value of up
 * to 512 bytes).
 */
export interface PowerPointOpenChecks {
  /**
   * Empty text placeholders, by slide position; an empty title or subtitle asks for a model round
   * already and is left out.
   */
  emptyPlaceholders?: Record<string, number>;
  /**
   * New slides without the deck's footer, date or slide number; title, section and closing slides
   * aside.
   */
  noFooter?: number[];
  /** Further slides with open checks, past the size cap. */
  moreSlides?: number;
}

export interface SlideOpenChecks {
  slide: number;
  /** Empty text placeholders other than a title or subtitle. */
  empty: number;
  noFooter: boolean;
}

export const MAX_OPEN_CHECKS_BYTES = 400;

const jsonBytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

function openChecksFor(
  slides: readonly SlideOpenChecks[],
  moreSlides: number,
): PowerPointOpenChecks {
  const empty = slides.filter((item) => item.empty > 0);
  const noFooter = slides.flatMap((item) =>
    item.noFooter ? [item.slide] : [],
  );
  return {
    ...(empty.length > 0
      ? {
          emptyPlaceholders: Object.fromEntries(
            empty.map((item) => [String(item.slide), item.empty]),
          ),
        }
      : {}),
    ...(noFooter.length > 0 ? { noFooter } : {}),
    ...(moreSlides > 0 ? { moreSlides } : {}),
  };
}

/**
 * The open checks of the slides in slide order; past MAX_OPEN_CHECKS_BYTES the last slides are
 * counted in moreSlides instead of listed. Undefined where no slide has one.
 */
export function openChecksOf(
  slides: readonly SlideOpenChecks[],
): PowerPointOpenChecks | undefined {
  const open = slides
    .filter((item) => item.empty > 0 || item.noFooter)
    .sort((a, b) => a.slide - b.slide);
  if (open.length === 0) return undefined;
  for (let listed = open.length; listed > 0; listed--) {
    const checks = openChecksFor(open.slice(0, listed), open.length - listed);
    if (jsonBytes(checks) <= MAX_OPEN_CHECKS_BYTES) return checks;
  }
  return { moreSlides: open.length };
}

/** Layout roles whose slides go without the deck's footer line by convention. */
const FOOTERLESS_ROLES = new Set(["title", "closing"]);
/** <p:sldLayout type> of title and section slides. */
const FOOTERLESS_TYPES = new Set(["title", "secHead"]);
/**
 * A slide with this many shapes besides its placeholders carries content of its own. Content on a
 * divider layout runs to 16 shapes and more; a closing slide's logo or contact lines to a few.
 */
const OWN_CONTENT_SHAPES = 8;

/**
 * Whether a new slide may go without the deck's footer line: a title, section or closing slide, by
 * its layout's type or role (from the layout alone, without its master's order), or one with a
 * title-slide title. The section role counts only with a big title: with a small title and a
 * subline it is a title-only content layout, with a big one a closing or divider slide on a
 * layout typed otherwise. A slide that carries a graphic of its own (OWN_CONTENT_SHAPES or more
 * shapes besides its placeholders) is a content slide on such a layout and should carry the
 * footer.
 */
export function footerlessSlide(
  analysis: LayoutAnalysis | undefined,
  slide: { placeholderTypes: readonly (string | null)[]; ownShapes: number },
): boolean {
  if (slide.ownShapes >= OWN_CONTENT_SHAPES) return false;
  const placeholders = analysis?.placeholders ?? [];
  if (
    [...slide.placeholderTypes, ...placeholders.map((item) => item.type)].some(
      (type) => type === "CenterTitle",
    )
  )
    return true;
  const type = analysis?.twin?.type ?? null;
  if (type && FOOTERLESS_TYPES.has(type)) return true;
  const slideSize = analysis?.slideSize;
  if (!slideSize || placeholders.length === 0) return false;
  const [role] = layoutRoles(
    [
      {
        type,
        placeholders: placeholders.map((item) => ({
          type: item.type,
          box: item.box,
        })),
      },
    ],
    slideSize,
    { ...roleWeights(), order: 0 },
  );
  if (!role) return false;
  if (FOOTERLESS_ROLES.has(role)) return true;
  const title = placeholders.find(
    (item) => item.type && TITLE_PLACEHOLDER_TYPES.has(item.type),
  );
  return (
    role === "section" && !!title && isBigTitle(title.box, slideSize.height)
  );
}
