import { END, START } from "./powerpointChanges";

/** What a change does to the slide order; `index` is the operation's place in `changes`. */
export type SlidePlacement =
  | { kind: "insert"; index: number; anchor: string; count: number }
  | { kind: "add"; index: number; anchor: string }
  | { kind: "replace"; index: number; slideId: string }
  | { kind: "move"; index: number; slideId: string; anchor: string }
  | { kind: "delete"; index: number; slideId: string };

/** The id a new slide gets in a plan before PowerPoint names it. */
export const newSlideKey = (index: number, k = 0) => `new:${index}:${k}`;

const newCount = (placement: SlidePlacement) =>
  placement.kind === "insert"
    ? placement.count
    : placement.kind === "add" || placement.kind === "replace"
      ? 1
      : 0;

export const newSlideKeys = (placement: SlidePlacement): string[] =>
  Array.from({ length: newCount(placement) }, (_, k) =>
    newSlideKey(placement.index, k),
  );

/** Slides this change takes out: deleted ones and the old slides of replacements. */
export const leavingSlides = (placements: readonly SlidePlacement[]) =>
  new Set(
    placements.flatMap((p) =>
      p.kind === "delete" || p.kind === "replace" ? [p.slideId] : [],
    ),
  );

/**
 * The order the change intends, on `before`: a slide placed after an anchor follows the anchor and
 * whatever earlier operations of the change put there, in list order; a replacement takes its old
 * slide's place. `id` names new slides (their plan keys until PowerPoint gives ids).
 */
export function intendedOrder(
  before: readonly string[],
  placements: readonly SlidePlacement[],
  id: (key: string) => string = (key) => key,
): string[] {
  const leaving = leavingSlides(placements);
  const moved = new Set(
    placements.flatMap((p) => (p.kind === "move" ? [p.slideId] : [])),
  );
  const replacement = new Map(
    placements.flatMap((p) =>
      p.kind === "replace" ? [[p.slideId, id(newSlideKey(p.index))]] : [],
    ),
  );
  const after = new Map<string, string[]>();
  const place = (anchor: string, ids: string[]) =>
    after.set(anchor, [...(after.get(anchor) ?? []), ...ids]);
  for (const p of placements)
    if (p.kind === "insert" || p.kind === "add")
      place(p.anchor, newSlideKeys(p).map(id));
    else if (p.kind === "move") place(p.anchor, [p.slideId]);
  const order = [...(after.get(START) ?? [])];
  for (const slide of before) {
    const replaced = replacement.get(slide);
    if (replaced) order.push(replaced);
    else if (!leaving.has(slide) && !moved.has(slide)) order.push(slide);
    order.push(...(after.get(slide) ?? []));
  }
  order.push(...(after.get(END) ?? []));
  return order;
}

/**
 * Where the writes put new slides before any move: each insert after the last slide an earlier
 * insert of this change put after the same anchor, else after the anchor ("start": first;
 * "end": after the last slide at that moment); a replacement after its old slide; adds at the end.
 */
export function placedOrder(
  before: readonly string[],
  placements: readonly SlidePlacement[],
): string[] {
  const order = [...before];
  const chainEnd = new Map<string, string>();
  for (const p of placements) {
    if (p.kind !== "insert" && p.kind !== "replace") continue;
    const anchor = p.kind === "insert" ? p.anchor : p.slideId;
    const target =
      chainEnd.get(anchor) ??
      (anchor === START ? null : anchor === END ? order.at(-1) : anchor);
    const keys = newSlideKeys(p);
    const at = target ? order.indexOf(target) + 1 : 0;
    order.splice(at, 0, ...keys);
    chainEnd.set(anchor, keys.at(-1)!);
  }
  for (const p of placements)
    if (p.kind === "add") order.push(...newSlideKeys(p));
  return order;
}

/**
 * The `moveTo` calls that turn `current` into `target`, ignoring the slides that are about to be
 * deleted: each mover, in target order, goes right after its predecessor in `target` unless it is
 * already there. Only slides in `movers` move, and every index is the slide's position right after
 * its move, counted on the order of that moment.
 */
export function slideMoves(
  current: readonly string[],
  target: readonly string[],
  movers: ReadonlySet<string>,
  leaving: ReadonlySet<string>,
): { slideId: string; index: number }[] {
  const order = [...current];
  const moves: { slideId: string; index: number }[] = [];
  target.forEach((slideId, i) => {
    if (!movers.has(slideId)) return;
    const before = i > 0 ? target[i - 1] : null;
    const at = order.indexOf(slideId);
    let previous: string | null = null;
    for (let j = at - 1; j >= 0 && previous === null; j--)
      if (!leaving.has(order[j])) previous = order[j];
    if (previous === before) return;
    order.splice(at, 1);
    const index = before === null ? 0 : order.indexOf(before) + 1;
    order.splice(index, 0, slideId);
    moves.push({ slideId, index });
  });
  return moves;
}
