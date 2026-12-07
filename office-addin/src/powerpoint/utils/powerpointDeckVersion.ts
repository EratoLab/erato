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

export function resetDeckVersionForTests(): void {
  applies = 0;
  writing = 0;
}
