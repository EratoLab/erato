import type { CardItem } from "./powerpointCardItems";
import type { DraftOp } from "./powerpointChangeValidation";
import type { DeckFooters } from "./powerpointDeckFooters";
import type { EvenGroup } from "./powerpointEvenOut";
import type { LayoutAnalysis } from "./powerpointLayouts";
import type { EditedSlide } from "./powerpointShapeChanges";
import type { PowerPointFlag } from "./powerpointWriteGuard";

/**
 * A change this pane checked and staged, kept by the submission's call id so the server's apply
 * call writes exactly what was checked. Pane memory only: after a reload the apply finds none.
 */
export interface PowerPointAcceptedChange {
  callId: string;
  chatId: string | null;
  messageId: string;
  /** The presentation's URL; null for a deck never saved. */
  identity: string | null;
  intent: string;
  ops: DraftOp[];
  /** The slide order the change was checked on. */
  before: string[];
  /** Existing slides the change names, anchors included. */
  slideIds: string[];
  /** Analyses of the layouts it applies or adds, for the checks after the write. */
  analyses: Map<string, LayoutAnalysis>;
  /** The top-level shapes of slides it edits, as checked, for the checks after the write. */
  editedSlides: Map<string, EditedSlide>;
  undoSteps: number;
  /** Bytes of the files it inserts. */
  fileBytes: number;
  /** For the slides it creates: their masters' footer decisions and the anchors' footers. */
  footers: DeckFooters;
  /** Titles and sublines evened out with the change; the card named the deck's slides it touches. */
  evenOut?: EvenGroup[];
  /** What the change does not write: the card lists it under "Check this", the result names it. */
  flags?: PowerPointFlag[];
  /** Titles of the slides it moves, deletes or copies, as checked, by slide id. */
  titles?: Map<string, string | null>;
  /** The card's items, as the receipt has them: the result says which of them the checks found. */
  items?: CardItem[];
}

const MAX_ACCEPTED = 32;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const accepted = new Map<string, PowerPointAcceptedChange>();

export function rememberPowerPointChange(change: PowerPointAcceptedChange) {
  accepted.delete(change.callId);
  accepted.set(change.callId, change);
  const total = () =>
    [...accepted.values()].reduce((sum, item) => sum + item.fileBytes, 0);
  while (
    accepted.size > MAX_ACCEPTED ||
    (accepted.size > 1 && total() > MAX_FILE_BYTES)
  )
    accepted.delete(accepted.keys().next().value!);
}

export const powerpointAcceptedChange = (callId: string) =>
  accepted.get(callId);

export function forgetPowerPointChange(callId: string): void {
  accepted.delete(callId);
}

export function forgetPowerPointChangesForTests(): void {
  accepted.clear();
}
