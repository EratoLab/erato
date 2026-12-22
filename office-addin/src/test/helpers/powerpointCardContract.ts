/**
 * The card's contract with the change it shows: every submitted change is on it, old → new where
 * it has an old and a new text, and no PowerPoint shape name or id is. Works on the card's lines
 * in any language: it looks for the change's own text, which the card quotes as given.
 */
export interface CardContractChange {
  op: string;
  slideId?: string;
  find?: string;
  replace?: string;
  old?: string;
  text?: string;
  paragraphs?: string[];
  cells?: { row: number; column: number; old: string; text: string }[];
  order?: number[];
}

export interface CardContractFlag {
  proposed: string;
}

const ARROW = "→";
/** Slide ids as PowerPoint gives them ("256#2001"), and shape ids as the operations name them. */
const IDS = /\b\d{3,}#\d+\b|\bshapeId\b|\bslideId\b/;

/** Lines that hold `text` once quoted, in either language's quotes. */
const quotedIn = (lines: readonly string[], text: string) =>
  lines.filter(
    (line) =>
      line.includes(`“${text}”`) ||
      line.includes(`„${text}“`) ||
      line.includes(`"${text}"`),
  );

/** Each violation of the contract, as a short line; empty where the card keeps it. */
export function cardContractViolations({
  changes,
  flags = [],
  card,
  before,
  forbidden,
}: {
  changes: readonly CardContractChange[];
  flags?: readonly CardContractFlag[];
  /** The card's text, every item shown (the list opened). */
  card: string;
  /** The slide ids in order before the change, to find a moved slide's position. */
  before: readonly string[];
  /** Default shape names of the deck, none of which the card may show. */
  forbidden: readonly string[];
}): string[] {
  const lines = card.split("\n");
  const out: string[] = [];
  changes.forEach((change, i) => {
    const at = `/changes/${i}`;
    const arrowed = (old: string, text: string, what: string) => {
      const found = quotedIn(lines, text).filter((line) => line.includes(old));
      if (found.length === 0) out.push(`${at}: ${what} “${text}” missing`);
      else if (!found.some((line) => line.includes(ARROW)))
        out.push(`${at}: ${what} “${text}” without ${ARROW}`);
    };
    switch (change.op) {
      case "replace_text":
        arrowed(change.find ?? "", change.replace ?? "", "new text");
        break;
      case "set_paragraph":
        arrowed(change.old ?? "", change.text ?? "", "paragraph");
        break;
      case "edit_table":
        for (const cell of change.cells ?? [])
          if (cell.text) arrowed(cell.old, cell.text, "cell");
          else if (quotedIn(lines, cell.old).length === 0)
            out.push(`${at}: emptied cell “${cell.old}” missing`);
        break;
      case "move_slide": {
        const from = before.indexOf(change.slideId ?? "") + 1;
        const moved = lines.some((line) =>
          [...line.matchAll(/(\d+)(?:–(\d+))?/g)].some(([, a, b]) => {
            const first = Number(a);
            const last = b ? Number(b) : first;
            return (
              first <= from && from <= last && /→|become|werden|wird/.test(line)
            );
          }),
        );
        if (!moved) out.push(`${at}: move of slide ${from} missing`);
        break;
      }
      case "reorder_paragraphs":
        if (!lines.some((line) => /“.*”, “|„.*“, „/.test(line)))
          out.push(`${at}: new paragraph order missing`);
        break;
      default:
        break;
    }
  });
  flags.forEach((flag, i) => {
    if (quotedIn(lines, flag.proposed).length === 0)
      out.push(`/flags/${i}: proposed “${flag.proposed}” missing`);
  });
  for (const name of forbidden)
    if (card.includes(name)) out.push(`shows PowerPoint's name “${name}”`);
  const id = IDS.exec(card);
  if (id) out.push(`shows an id: ${id[0]}`);
  return out;
}
