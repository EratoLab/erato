export const isDefaultTableStyle = (styleId: string, name: string) =>
  styleId.toLowerCase() === "tablenormal" ||
  name.toLowerCase() === "normal table";

/** Word's "Table Grid", by its canonical w:name (aliases follow a comma) or its built-in ID. */
export const isTableGridStyle = (styleId: string, name: string) =>
  styleId.toLowerCase() === "tablegrid" ||
  name.split(",", 1)[0].trim().toLowerCase() === "table grid";

/** A Paragraph.styleBuiltIn value (Office.js Word.BuiltInStyleName) that a canonical style name maps to. */
export type WordBuiltInParagraphStyle =
  | "Normal"
  | "Title"
  | "Subtitle"
  | "Quote"
  | "IntenseQuote"
  | "NoSpacing"
  | "ListParagraph"
  | "Caption"
  | "TocHeading"
  | "Bibliography"
  | "Header"
  | "Footer"
  | "FootnoteText"
  | "EndnoteText"
  | `Heading${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`
  | `Toc${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;

/** Paragraph.styleBuiltIn values, keyed by the canonical w:name every locale keeps. */
const BUILT_IN_PARAGRAPH_STYLES: Record<string, WordBuiltInParagraphStyle> = {
  normal: "Normal",
  title: "Title",
  subtitle: "Subtitle",
  quote: "Quote",
  "intense quote": "IntenseQuote",
  "no spacing": "NoSpacing",
  "list paragraph": "ListParagraph",
  caption: "Caption",
  "toc heading": "TocHeading",
  bibliography: "Bibliography",
  header: "Header",
  footer: "Footer",
  "footnote text": "FootnoteText",
  "endnote text": "EndnoteText",
};

/** The locale-independent Paragraph.styleBuiltIn name of a paragraph style, if Word has one. Word
 * goes by the w:name alone, whose aliases follow a comma ("heading 2,h2"): a custom style with ID
 * "Heading2" is no built-in heading, and setting the built-in one makes Word add its own and rename
 * the document's (ERMAIN-973). */
export function wordBuiltInParagraphStyle(
  name: string,
): WordBuiltInParagraphStyle | undefined {
  const own = name.split(",", 1)[0];
  const heading = /^heading ([1-9])$/i.exec(own);
  if (heading) return `Heading${heading[1]}` as WordBuiltInParagraphStyle;
  const toc = /^toc ([1-9])$/i.exec(own);
  if (toc) return `Toc${toc[1]}` as WordBuiltInParagraphStyle;
  return BUILT_IN_PARAGRAPH_STYLES[own.toLowerCase()];
}

/** The kind and level of new list item a style is for. */
export interface WordListStyleRole {
  ordered: boolean;
  /** 0-based, as a list item's level. */
  level: number;
}

/** Word's List Bullet and List Number styles by their canonical w:name, which every locale keeps:
 * "list bullet" is for bullets at level 0, "list number 3" for numbers at level 2. Kept apart from
 * wordBuiltInParagraphStyle, whose names Paragraph.styleBuiltIn sets in place. */
export function wordListStyleRole(name: string): WordListStyleRole | undefined {
  const own = name.split(",", 1)[0].trim();
  const match = /^list (bullet|number)(?: ([2-9]))?$/i.exec(own);
  if (!match) return undefined;
  return {
    ordered: match[1].toLowerCase() === "number",
    level: match[2] ? Number(match[2]) - 1 : 0,
  };
}

/** The style new list items of a kind and level take: the document's List Bullet or List Number
 * style for that level, where the capture found that its own numbering makes such items there. */
export function wordListRoleStyle<
  T extends { id: string; listRole?: WordListStyleRole },
>(styles: readonly T[], ordered: boolean, level: number): T | undefined {
  return styles.find(
    (style) =>
      style.listRole?.ordered === ordered && style.listRole.level === level,
  );
}

/** The paragraph style a heading of `level` compiles to: Word's built-in heading by its canonical
 * name, which localized Word keeps under another ID (e.g. "berschrift2"), else a style with the
 * built-in heading's ID. */
export function wordHeadingStyle<T extends { id: string; name: string }>(
  paragraphStyles: readonly T[],
  level: number,
): T | undefined {
  return (
    paragraphStyles.find(
      (style) => wordBuiltInParagraphStyle(style.name) === `Heading${level}`,
    ) ??
    paragraphStyles.find(
      (style) => style.id.toLowerCase() === `heading${level}`,
    )
  );
}
