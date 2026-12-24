/**
 * Layouts that stay in their master when the pane deletes a slide. Measured on PowerPoint for
 * Windows 16.0.20625 (2026-12-24):
 * - deleting the last slide on a layout takes that layout out of its master unless the layout is
 *   `preserve`d; Office.js cannot set that flag (no layout property or insert option has it), and
 *   only a slide's export shows it;
 * - a master inserted with source formatting (apply_master) has no layout preserved, whatever its
 *   file said, so its covers and closings went with their last slide; `userDrawn` comes through
 *   the insert but does not keep a layout;
 * - a layout a slide only moves off (applyLayout) stays, as do layouts no slide ever used;
 * - a slide moved onto another layout and deleted in the same sync leaves both layouts in place;
 * - inserting the master's carrier again reuses the master and puts a lost layout back in its place.
 *
 * So a slide that is the last on its layout goes onto the layout of a slide that stays on its
 * master first, in the sync that deletes it: no extra Undo step, and nothing to tell the user.
 * Where PowerPoint refuses that move, the slide goes plainly in one more sync; where it refuses
 * only the delete, the receipt names the move (powerpointChangeWrite).
 */

export interface SlideOnLayout {
  id: string;
  layoutId: string;
  masterId: string;
}

/**
 * For each slide about to be deleted that would leave its layout without a slide, the layout of a
 * slide on the same master that stays: the slide goes onto it before it is deleted. `slides` is
 * every slide with the layout it will have when the deletes run. A slide whose master keeps no
 * other slide has no such layout; PowerPoint then removes the whole master with it, which no move
 * prevents.
 */
export function layoutKeepers(
  slides: readonly SlideOnLayout[],
  leaving: ReadonlySet<string>,
): Map<string, { layoutId: string; masterId: string }> {
  const staying = slides.filter((slide) => !leaving.has(slide.id));
  const out = new Map<string, { layoutId: string; masterId: string }>();
  for (const slide of slides) {
    if (!leaving.has(slide.id)) continue;
    if (staying.some((other) => other.layoutId === slide.layoutId)) continue;
    const host = staying.find((other) => other.masterId === slide.masterId);
    if (host)
      out.set(slide.id, { layoutId: host.layoutId, masterId: host.masterId });
  }
  return out;
}

/** The layouts and masters a write took out of the deck, as the receipt words them for the model. */
export function lostLayoutWarnings(
  before: readonly {
    masterId: string;
    master: string;
    layoutId: string;
    layout: string;
  }[],
  after: readonly { masterId: string; layoutId: string }[],
): string[] {
  const kept = new Set(after.map((entry) => entry.layoutId));
  const masters = new Set(after.map((entry) => entry.masterId));
  const byMaster = new Map<string, typeof before>();
  for (const entry of before)
    if (!kept.has(entry.layoutId))
      byMaster.set(entry.masterId, [
        ...(byMaster.get(entry.masterId) ?? []),
        entry,
      ]);
  return [...byMaster].map(([masterId, lost]) => {
    const master = lost[0].master;
    if (!masters.has(masterId))
      return `PowerPoint removed the master "${master}" with its last slide; new slides cannot use its layouts any more. Tell the user.`;
    const one = lost.length === 1;
    const names = lost
      .slice(0, 8)
      .map((entry) => `"${entry.layout}"`)
      .join(", ");
    return `PowerPoint removed ${one ? "the layout" : "the layouts"} ${names}${lost.length > 8 ? ", …" : ""} from the master "${master}" with the last slide on ${one ? "it" : "each"}; new slides cannot use ${one ? "it" : "them"} any more. Tell the user.`;
  });
}

/**
 * The layouts of a master's file that its copy in the deck lacks, by name, a name the file uses
 * twice counted twice: as the receipt words them for the model.
 */
export function missingLayoutWarning(
  master: string,
  file: readonly string[],
  deck: readonly string[],
): string[] {
  const left = [...deck];
  const missing = file.filter((name) => {
    const at = left.indexOf(name);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
  if (missing.length === 0) return [];
  const one = missing.length === 1;
  const names = missing
    .slice(0, 8)
    .map((name) => `"${name}"`)
    .join(", ");
  return [
    `The master "${master}" in the presentation lacks ${one ? "the layout" : "the layouts"} ${names}${missing.length > 8 ? ", …" : ""} of its file; new slides cannot use ${one ? "it" : "them"}. Tell the user.`,
  ];
}
