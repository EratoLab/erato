import { wordReadableObjects } from "./wordFieldTypes";

import type {
  WordAuthoringSnapshot,
  WordSourceBlock,
} from "@erato/frontend/word-review";

type WordSnapshotStyle = WordAuthoringSnapshot["styles"][number];
type WordHostOnlyStyleField =
  | "inUse"
  | "firstRowLook"
  | "role"
  | "defaultTable"
  | "listRole";

/** A style as reads name it: without its look and the fields only the host uses. */
function namedStyle({
  look: _look,
  inUse: _inUse,
  firstRowLook: _firstRowLook,
  role: _role,
  defaultTable: _defaultTable,
  listRole: _listRole,
  ...style
}: WordSnapshotStyle): Omit<
  WordSnapshotStyle,
  WordHostOnlyStyleField | "look"
> {
  return style;
}

/** The style catalogue a read returns: every style by name, and for the styles the body uses and the
 * role styles (the default paragraph style, Title, Heading 1–3, List Bullet, List Number, the default
 * table style), the look a block keeps when its plan sets no format. */
export function wordReadableStyles(
  styles: WordAuthoringSnapshot["styles"],
): Omit<WordSnapshotStyle, WordHostOnlyStyleField>[] {
  return styles.map((style) =>
    (style.inUse || style.role) && style.look
      ? { ...namedStyle(style), look: style.look }
      : namedStyle(style),
  );
}

/** What the catalogue costs without looks; reads refuse documents whose names alone exceed it. */
export function wordStyleNamesBytes(
  styles: readonly WordAuthoringSnapshot["styles"][number][],
): number {
  return new TextEncoder().encode(JSON.stringify(styles.map(namedStyle)))
    .length;
}

/** What a read's style catalogue may cost in names alone. */
export const WORD_STYLE_NAMES_BUDGET = 16384;

/** Styles a writer reaches for first, by canonical name. */
const ROLE_STYLE =
  /^(normal|title|subtitle|heading [1-9]|list (bullet|number)( [2-5])?|list paragraph|quote|caption|header|footer|table grid)$/;

/**
 * The styles a read lists. A corporate template can define hundreds (Phase 0 item 12: 582 styles,
 * 45 KB of names). Within the budget a read lists them all; past it, the default and the styles in
 * use, then the role styles, then the rest in document order as far as they fit, and how many it
 * left out. Plans may still name any style the document defines.
 */
export function wordCatalogueStyles<
  T extends WordAuthoringSnapshot["styles"][number],
>(styles: readonly T[]): { styles: T[]; omitted: number } {
  if (wordStyleNamesBytes(styles) <= WORD_STYLE_NAMES_BUDGET)
    return { styles: [...styles], omitted: 0 };
  const rank = (style: T) =>
    style.default || style.inUse
      ? 0
      : ROLE_STYLE.test(style.name.split(",", 1)[0].trim().toLowerCase())
        ? 1
        : 2;
  const kept = new Set<number>();
  let bytes = 2;
  const encoder = new TextEncoder();
  for (const { style, index } of styles
    .map((style, index) => ({ style, index }))
    .sort((a, b) => rank(a.style) - rank(b.style) || a.index - b.index)) {
    const {
      look: _look,
      inUse: _inUse,
      firstRowLook: _firstRowLook,
      ...listed
    } = style;
    const cost = encoder.encode(JSON.stringify(listed)).length + 1;
    if (bytes + cost > WORD_STYLE_NAMES_BUDGET) continue;
    kept.add(index);
    bytes += cost;
  }
  return {
    styles: styles.filter((_, index) => kept.has(index)),
    omitted: styles.length - kept.size,
  };
}

/** A read's style fields: the catalogue, and how many styles it left out when it had to. */
export function wordStyleCatalogue(styles: WordAuthoringSnapshot["styles"]): {
  styles: ReturnType<typeof wordReadableStyles>;
  stylesOmitted?: number;
} {
  const catalogue = wordCatalogueStyles(styles);
  return {
    styles: wordReadableStyles(catalogue.styles),
    ...(catalogue.omitted ? { stylesOmitted: catalogue.omitted } : {}),
  };
}

export type WordReadableSourceBlock = Omit<
  WordSourceBlock,
  "xml" | "paragraphOrdinal" | "outlineLevel"
>;

type WordSourceRun = NonNullable<WordSourceBlock["runs"]>[number];

const sameRunFormat = (a: WordSourceRun, b: WordSourceRun) => {
  const { text: _a, ...left } = a;
  const { text: _b, ...right } = b;
  const keys = Object.keys(left) as (keyof typeof left)[];
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => left[key] === right[key])
  );
};

/** Word splits a uniformly formatted span at proofing marks and revision IDs, which the capture
 * drops, so identical neighbours read as one run whatever Word's last proofing pass did. */
function joinedRuns(runs: readonly WordSourceRun[]): WordSourceRun[] {
  const joined: WordSourceRun[] = [];
  for (const run of runs) {
    const previous = joined.at(-1);
    if (previous && sameRunFormat(previous, run))
      joined[joined.length - 1] = {
        ...previous,
        text: previous.text + run.text,
      };
    else joined.push(run);
  }
  return joined;
}

/** A paragraph-wide run duplicates its text; send its font formatting once.
 * Mixed runs retain their boundaries, including explicit false marks. */
export function wordReadableSourceBlock(
  source: WordSourceBlock,
): WordReadableSourceBlock {
  const {
    xml: _xml,
    paragraphOrdinal: _ordinal,
    outlineLevel: _outlineLevel,
    runs: capturedRuns,
    objects,
    ...rest
  } = source;
  const block = {
    ...rest,
    ...(objects ? { objects: wordReadableObjects(objects) } : {}),
  };
  const runs = capturedRuns && joinedRuns(capturedRuns);
  if (
    runs?.length === 1 &&
    runs[0].text === source.text &&
    ["paragraph", "heading", "list-item"].includes(source.type)
  ) {
    const { text: _text, ...font } = runs[0];
    return {
      ...block,
      ...(Object.keys(font).length
        ? {
            format: {
              ...block.format,
              font: { ...block.format?.font, ...font },
            },
          }
        : {}),
    };
  }
  return { ...block, ...(runs !== undefined ? { runs } : {}) };
}
