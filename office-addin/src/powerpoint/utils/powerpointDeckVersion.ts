/**
 * The pane's own writes to the open presentation, counted: a deck read keeps its snapshot only
 * while no apply ran since, and waits while one is writing. Edits the user makes by hand are not
 * counted; the read's per-slide hashes find those.
 */
let applies = 0;
let writing = 0;

export const deckVersion = (): number => applies;

export const deckWriting = (): boolean => writing > 0;

export function noteDeckWriteStarted(): void {
  writing += 1;
}

/** Also after a failed write: part of it may have reached the slides. */
export function noteDeckWriteEnded(): void {
  writing = Math.max(0, writing - 1);
  applies += 1;
}

/** The full slide ids the held deck read showed, by short id, and the presentation it read. */
let shown: {
  identity: string | null;
  ids: ReadonlyMap<string, string>;
} | null = null;

export function noteDeckReadSlides(
  identity: string | null,
  fullIds: readonly string[],
): void {
  shown = {
    identity,
    ids: new Map(fullIds.map((id) => [/^\d+/.exec(id)?.[0] ?? id, id])),
  };
}

/**
 * The slide each short id named in the held deck read of the presentation `identity` names now,
 * so a write never takes a slide that got the same number later for the one the read showed.
 */
export function deckReadSlideIds(
  identity: string | null,
): ReadonlyMap<string, string> | null {
  return shown && shown.identity === identity ? shown.ids : null;
}

export function resetDeckVersionForTests(): void {
  applies = 0;
  writing = 0;
  shown = null;
}
