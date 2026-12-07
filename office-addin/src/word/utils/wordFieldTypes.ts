import {
  isWordFieldInstruction,
  wordSourceDetails,
} from "@erato/frontend/word-review";

/** Fields whose result Word computes; a typed result is wrong as soon as Word updates it. */
export const WORD_COMPUTED_FIELDS = new Set([
  "TOC",
  "TOA",
  "REF",
  "PAGEREF",
  "NOTEREF",
  "SEQ",
  "STYLEREF",
  "PAGE",
  "NUMPAGES",
  "SECTIONPAGES",
  "DATE",
  "TIME",
  "DOCPROPERTY",
]);
const OTHER_FIELDS = new Set([
  "ADDIN",
  "AUTOTEXT",
  "AUTOTEXTLIST",
  "BIBLIOGRAPHY",
  "CITATION",
  "DDE",
  "DDEAUTO",
  "EMBED",
  "HYPERLINK",
  "INCLUDEPICTURE",
  "INCLUDETEXT",
  "LINK",
]);

/** A field's type as Word names it; TOC \c is a table of figures, and a bare name is a REF only when
 * it names one of `bookmarks` (lower case), as SHAPE, CONTROL and other codes are bare too. */
export function wordFieldType(
  instruction: string,
  bookmarks?: ReadonlySet<string>,
): string {
  const trimmed = instruction.trim();
  if (trimmed.startsWith("=")) return "=";
  const raw = /^[^\s\\]+/.exec(trimmed)?.[0] ?? "";
  const token = raw.toUpperCase();
  if (token === "TOC" && /\\c\b/i.test(trimmed)) return "TOF";
  if (
    token &&
    !isWordFieldInstruction(token) &&
    !OTHER_FIELDS.has(token) &&
    bookmarks?.has(raw.toLowerCase())
  )
    return "REF";
  return token;
}

export const isWordComputedField = (type: string) =>
  type === "TOF" || WORD_COMPUTED_FIELDS.has(type);

/** The objects a read returns, with `computed: true` on each field whose result Word works out:
 * its text is read-only, so the model keeps the field instead of typing over it. */
export function wordReadableObjects<T extends Record<string, unknown>>(
  objects: readonly T[] | undefined,
): T[] | undefined {
  return objects?.map((object) =>
    object.kind === "field" &&
    typeof object.instruction === "string" &&
    isWordComputedField(wordFieldType(object.instruction))
      ? { ...object, computed: true }
      : object,
  );
}

/** A story's details as a read returns them, with its computed fields marked. */
export function wordReadableStoryDetails(
  xml: string,
  ref: string,
): ReturnType<typeof wordSourceDetails> {
  const details = wordSourceDetails(xml, ref);
  return details.objects
    ? { ...details, objects: wordReadableObjects(details.objects) }
    : details;
}
