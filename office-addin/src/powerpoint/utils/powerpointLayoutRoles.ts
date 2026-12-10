import type { Box, Size } from "./powerpointLayoutFrame";

/** The roles a layout plays in a deck, as the design tools pick layouts by them. */
export const LAYOUT_ROLES = [
  "title",
  "agenda",
  "section",
  "content",
  "bullets",
  "two_column",
  "picture",
  "closing",
  "blank",
] as const;
export type LayoutRole = (typeof LAYOUT_ROLES)[number];

/**
 * Weights of the structure features. These defaults let a feature that names one role outweigh a
 * body, and a body the layout type; a deployment sets its design tools' own in
 * `powerpoint_layout_roles.weights` so the pane's roles agree with theirs.
 */
export const DEFAULT_ROLE_WEIGHTS = {
  type: 1,
  body: 2,
  agenda_grid: 3,
  two_bodies: 3,
  big_title: 1,
  field_under_title: 2,
  picture: 3,
  chart_or_table: 2,
  free_area: 1,
  order: 1,
};
export type RoleWeights = typeof DEFAULT_ROLE_WEIGHTS;
const MAX_WEIGHT = 100;

/** The deployment's weights, read when a call runs; a missing or out-of-range one keeps the default. */
export function roleWeights(): RoleWeights {
  const configured =
    typeof window === "undefined"
      ? undefined
      : window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS?.powerpoint_layout_roles
          ?.weights;
  const weights = { ...DEFAULT_ROLE_WEIGHTS };
  for (const key of Object.keys(weights) as (keyof RoleWeights)[]) {
    const value = configured?.[key];
    if (
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= MAX_WEIGHT
    )
      weights[key] = value;
  }
  return weights;
}

const TYPE_ROLES: Record<string, Partial<Record<LayoutRole, number>>> = {
  title: { title: 1, closing: 0.5 },
  secHead: { section: 1 },
  obj: { bullets: 1 },
  tx: { bullets: 1 },
  titleOnly: { content: 1 },
  twoObj: { two_column: 1 },
  twoTxTwoObj: { two_column: 1 },
  twoColTx: { two_column: 1 },
  picTx: { picture: 1 },
  blank: { blank: 1 },
  chart: { content: 1 },
  tbl: { content: 1 },
};
const TEXT_ROLES: LayoutRole[] = ["agenda", "content", "bullets", "two_column"];
const TITLES = new Set(["Title", "CenterTitle", "VerticalTitle"]);
const TEXT_TYPES = new Set(["Body", "Content", "Subtitle"]);
const BODY_TYPES = new Set(["Body", "Content"]);
const FOOTER_TYPES = new Set(["Date", "Footer", "SlideNumber"]);
/** A body at least this share of the slide's height holds items. */
const LARGE_SHARE = 0.2;
/** A text placeholder lower than this share of the slide's height is a field. */
const SMALL_SHARE = 0.12;
const SAME_PT = 4;
/** Tie-breaks weigh this share of their weight. */
const TIE = 0.001;

export interface RolePlaceholder {
  /** Office.js placeholder type; null where unknown. */
  type: string | null;
  /** Points; absent where the file gives none. */
  box?: Box;
}

export interface RoleLayout {
  /** <p:sldLayout type>; null where the file was not read. */
  type: string | null;
  placeholders: readonly RolePlaceholder[];
}

type Placed = RolePlaceholder & { type: string; box: Box };

/**
 * Whether a title is the big one of a title, section or closing slide: at least a quarter of the
 * slide's height tall, or starting below its top fifth and at least 15 % of its height tall.
 */
export function isBigTitle(title: Box, slideHeight: number): boolean {
  return (
    title.height >= 0.25 * slideHeight ||
    (title.top > 0.2 * slideHeight && title.height >= 0.15 * slideHeight)
  );
}

const right = (box: Box) => box.left + box.width;
const bottom = (box: Box) => box.top + box.height;
const across = (a: Box, b: Box) =>
  Math.min(right(a), right(b)) - Math.max(a.left, b.left);
const down = (a: Box, b: Box) =>
  Math.min(bottom(a), bottom(b)) - Math.max(a.top, b.top);

/** Three or more same-size small text placeholders, none above the title. */
function agendaGrid(
  placed: readonly Placed[],
  title: Placed | undefined,
  tall: number,
): boolean {
  const groups: Placed[][] = [];
  for (const field of placed) {
    if (
      field === title ||
      !TEXT_TYPES.has(field.type) ||
      field.box.height >= SMALL_SHARE * tall
    )
      continue;
    const group = groups.find(
      ([first]) =>
        Math.abs(first.box.height - field.box.height) <= SAME_PT &&
        Math.abs(first.box.width - field.box.width) <= SAME_PT,
    );
    if (group) group.push(field);
    else groups.push([field]);
  }
  const topics = groups
    .filter((group) => group.length >= 3)
    .sort((a, b) => b[0].box.width - a[0].box.width)[0];
  return (
    !!topics &&
    !(title && topics.some((field) => field.box.top < title.box.top))
  );
}

function scoresOf(
  layout: RoleLayout,
  slide: Size,
  w: RoleWeights,
): Record<LayoutRole, number> {
  const tall = slide.height;
  const placed = layout.placeholders.filter(
    (p): p is Placed => !!p.type && !!p.box,
  );
  const hasTitle = layout.placeholders.some(
    (p) => p.type && TITLES.has(p.type),
  );
  const title = placed.find((p) => TITLES.has(p.type));
  const bodies = placed.filter(
    (p) =>
      p !== title &&
      BODY_TYPES.has(p.type) &&
      p.box.height >= LARGE_SHARE * tall,
  );
  const bigTitle = !!title && isBigTitle(title.box, tall);
  // A body under a big title that is no larger than the title is its subline, not a body for items.
  const realBodies = bodies.filter(
    (body) => !(bigTitle && title && body.box.height <= title.box.height),
  );
  const twoBodies =
    realBodies.length >= 2 &&
    realBodies.some((a) =>
      realBodies.some(
        (b) =>
          a !== b &&
          down(a.box, b.box) > 0.5 * Math.min(a.box.height, b.box.height) &&
          across(a.box, b.box) <= 0,
      ),
    );
  const fields = placed.filter(
    (p) => p !== title && TEXT_TYPES.has(p.type) && !realBodies.includes(p),
  );
  const centreTitle = layout.placeholders.some((p) => p.type === "CenterTitle");
  const fieldUnderTitle =
    !!title &&
    !centreTitle &&
    realBodies.length === 0 &&
    fields.some(
      (field) =>
        field.box.top >= title.box.top + title.box.height * 0.5 &&
        across(field.box, title.box) >
          0.5 * Math.min(field.box.width, title.box.width),
    );

  const scores = Object.fromEntries(
    LAYOUT_ROLES.map((role) => [role, 0]),
  ) as Record<LayoutRole, number>;
  const typeRoles = centreTitle
    ? TYPE_ROLES.title
    : (TYPE_ROLES[layout.type ?? ""] ?? {});
  for (const [role, share] of Object.entries(typeRoles))
    scores[role as LayoutRole] += w.type * share;
  if (realBodies.length > 0) {
    scores.bullets += w.body;
    scores.agenda += w.body / 2;
  }
  if (agendaGrid(placed, title, tall)) scores.agenda += w.agenda_grid;
  if (twoBodies) scores.two_column += w.two_bodies;
  if (bigTitle && realBodies.length === 0)
    for (const role of ["title", "section", "closing"] as const)
      scores[role] += w.big_title;
  if (fieldUnderTitle) scores.section += w.field_under_title;
  if (layout.placeholders.some((p) => p.type === "Picture")) {
    scores.picture += w.picture;
    for (const role of TEXT_ROLES) scores[role] -= w.picture;
  }
  if (layout.placeholders.some((p) => p.type === "Chart" || p.type === "Table"))
    scores.content += w.chart_or_table;
  if (hasTitle && realBodies.length === 0 && !bigTitle && fields.length === 0)
    scores.content += w.free_area;
  if (
    !hasTitle &&
    layout.placeholders.every((p) => !!p.type && FOOTER_TYPES.has(p.type))
  )
    scores.blank += w.type;
  return scores;
}

const isTitleTyped = (layout: RoleLayout) =>
  layout.type === "title" ||
  layout.placeholders.some((p) => p.type === "CenterTitle");

/**
 * Each layout's role from its type and placeholder structure, in the master's order: the first
 * layout leans to title and the last title-typed one to closing, as tie-breaks only. Null where no
 * role scores above zero, or without the slide size.
 */
export function layoutRoles(
  layouts: readonly RoleLayout[],
  slide: Size | null,
  weights: RoleWeights = roleWeights(),
): (LayoutRole | null)[] {
  if (!slide) return layouts.map(() => null);
  const lastTitleTyped = layouts.reduce(
    (last, layout, i) => (isTitleTyped(layout) ? i : last),
    -1,
  );
  return layouts.map((layout, index) => {
    const scores = scoresOf(layout, slide, weights);
    if (index === 0) scores.title += TIE * weights.order;
    if (index === lastTitleTyped) scores.closing += TIE * weights.order;
    const best = LAYOUT_ROLES.reduce((top, role) =>
      scores[role] > scores[top] ? role : top,
    );
    return scores[best] > 0 ? best : null;
  });
}
