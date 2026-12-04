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
 * The design interpreter's default weights (roles.json) without the name feature: the pane has no
 * language tables, so structure and type decide. `default` only breaks a tie among no features.
 */
const WEIGHTS = {
  type: 4,
  body: 5,
  agendaGrid: 7,
  twoBodies: 6,
  bigTitle: 3,
  fieldUnderTitle: 2,
  picture: 6,
  chartOrTable: 2,
  order: 1,
  default: 1,
};

const BY_TYPE: Record<string, LayoutRole[]> = {
  title: ["title", "closing"],
  secHead: ["section"],
  obj: ["bullets"],
  tx: ["bullets"],
  titleOnly: ["content"],
  twoObj: ["two_column"],
  twoTxTwoObj: ["two_column"],
  twoColTx: ["two_column"],
  picTx: ["picture"],
  blank: ["blank"],
};

const TITLES = new Set(["Title", "CenterTitle", "VerticalTitle"]);
const BODIES = new Set(["Body", "Content", "VerticalBody", "VerticalContent"]);
const FIELDS = new Set([...BODIES, "Subtitle"]);
/** A text placeholder lower than this share of the slide is a field, not a body. */
const SMALL_FIELD_SHARE = 0.12;
/** A title whose middle lies in this band of the slide's height sits centred. */
const CENTRED_BAND: [number, number] = [0.25, 0.75];
const FIELD_GAP_SHARE = 0.15;
const SAME_SIZE_PT = 1;
const MIN_GRID_FIELDS = 3;

export interface RolePlaceholder {
  /** Office.js placeholder type; null where unknown. */
  type: string | null;
  /** Points; absent where the host gave none. */
  box?: Box;
}

export interface RoleLayout {
  /** <p:sldLayout type>; null where the file was not read. */
  type: string | null;
  placeholders: readonly RolePlaceholder[];
}

const bottom = (box: Box) => box.top + box.height;
const sideBySide = (a: Box, b: Box) =>
  Math.min(bottom(a), bottom(b)) > Math.max(a.top, b.top) &&
  (a.left + a.width <= b.left || b.left + b.width <= a.left);

function features(
  layout: RoleLayout,
  slide: Size | null,
): Map<LayoutRole, number> {
  const scores = new Map<LayoutRole, number>();
  const add = (roles: readonly LayoutRole[], weight: number) => {
    for (const role of roles)
      scores.set(role, (scores.get(role) ?? 0) + weight);
  };
  add(BY_TYPE[layout.type ?? ""] ?? [], WEIGHTS.type);
  const of = (types: Set<string>) =>
    layout.placeholders.filter((p) => p.type && types.has(p.type));
  const title = of(TITLES)[0];
  const isField = (p: RolePlaceholder) =>
    !!slide && !!p.box && p.box.height < SMALL_FIELD_SHARE * slide.height;
  const bodies = of(BODIES).filter((p) => !isField(p));
  const fields = of(FIELDS).filter(isField);
  if (bodies.length > 0) add(["bullets"], WEIGHTS.body);
  const boxed = bodies.flatMap((p) => (p.box ? [p.box] : []));
  if (boxed.some((a, i) => boxed.slice(i + 1).some((b) => sideBySide(a, b))))
    add(["two_column"], WEIGHTS.twoBodies);
  const sizes = new Map<string, number>();
  for (const { box } of fields)
    if (box) {
      const key = `${Math.round(box.width / SAME_SIZE_PT)}x${Math.round(box.height / SAME_SIZE_PT)}`;
      sizes.set(key, (sizes.get(key) ?? 0) + 1);
    }
  if ([...sizes.values()].some((count) => count >= MIN_GRID_FIELDS))
    add(["agenda"], WEIGHTS.agendaGrid);
  if (of(new Set(["Picture"])).length > 0) add(["picture"], WEIGHTS.picture);
  if (of(new Set(["Chart", "Table"])).length > 0)
    add(["content"], WEIGHTS.chartOrTable);
  if (title && bodies.length === 0 && slide && title.box) {
    const middle = (title.box.top + title.box.height / 2) / slide.height;
    if (middle >= CENTRED_BAND[0] && middle <= CENTRED_BAND[1])
      add(["title", "section", "closing"], WEIGHTS.bigTitle);
    const under = fields.find(
      (field) =>
        field.box &&
        field.box.top >= bottom(title.box!) - SAME_SIZE_PT &&
        field.box.top - bottom(title.box!) <= FIELD_GAP_SHARE * slide.height,
    );
    // A subtitle under the title makes a title slide; a text field there a chapter's number or subline.
    if (under)
      add(
        [under.type === "Subtitle" ? "title" : "section"],
        WEIGHTS.fieldUnderTitle,
      );
  }
  if (title && bodies.length === 0) add(["content"], WEIGHTS.default);
  // Items need a body to go into, whatever the type says.
  if (bodies.length === 0) {
    scores.delete("bullets");
    scores.delete("two_column");
  }
  if (!title && bodies.length === 0 && fields.length === 0)
    add(["blank"], WEIGHTS.default);
  return scores;
}

const best = (scores: ReadonlyMap<LayoutRole, number>) =>
  LAYOUT_ROLES.reduce<LayoutRole | null>(
    (winner, role) =>
      (scores.get(role) ?? 0) > (winner ? (scores.get(winner) ?? 0) : 0)
        ? role
        : winner,
    null,
  );

/**
 * Each layout's role from its type and placeholder structure, in the master's order: between
 * title-like roles the first layout leans to title and the last one to closing. Null where nothing
 * points anywhere.
 */
export function layoutRoles(
  layouts: readonly RoleLayout[],
  slide: Size | null,
): (LayoutRole | null)[] {
  const scored = layouts.map((layout) => features(layout, slide));
  const first = scored[0];
  if (first && (first.get("title") ?? 0) > 0)
    first.set("title", (first.get("title") ?? 0) + WEIGHTS.order);
  const titleLike = scored
    .map((scores, i) => ({ scores, i }))
    .filter(({ scores }) => (scores.get("closing") ?? 0) > 0);
  const last = titleLike.at(-1);
  if (last && last.i > 0)
    last.scores.set(
      "closing",
      (last.scores.get("closing") ?? 0) + WEIGHTS.order,
    );
  return scored.map(best);
}
