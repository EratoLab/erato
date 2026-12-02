/** The most initials hold, in code points, as the app's panel takes them. */
const MOST = 3;

/** What a person sees as one character: a flag, an accented letter. */
const characters = (text: string): string[] =>
  typeof Intl.Segmenter === "function"
    ? Array.from(
        new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
          text,
        ),
        ({ segment }) => segment,
      )
    : Array.from(text);

/** A name's first letter, as a capital; none where it starts with no letter. */
const firstLetter = (name: string): string | undefined => {
  const letter = characters(name).find((character) => /\p{L}/u.test(character));
  return letter?.toUpperCase();
};

/**
 * The initials an avatar without a picture shows for a person: the first
 * letters of the first two names, at most three code points (a capital can
 * be longer than its letter). None without a name, so nothing stands for
 * the person that is not theirs.
 */
export function personInitials(name?: string | null): string | undefined {
  const names = (name ?? "")
    .replace(/\p{Cf}/gu, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const letters = names
    .map(firstLetter)
    .filter((letter): letter is string => letter !== undefined)
    .slice(0, 2);
  const kept: string[] = [];
  for (const letter of letters) {
    if (kept.length + Array.from(letter).length > MOST) break;
    kept.push(...Array.from(letter));
  }
  return kept.length > 0 ? kept.join("") : undefined;
}
