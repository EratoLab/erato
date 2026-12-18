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
  styles: WordAuthoringSnapshot["styles"],
): number {
  return new TextEncoder().encode(JSON.stringify(styles.map(namedStyle)))
    .length;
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
