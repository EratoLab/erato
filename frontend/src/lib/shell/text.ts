/** The most a description's text may hold (the contract's `Text`). */
export const SHELL_TEXT_MAX = 1000;

/** What a person sees as one character: a flag, a family emoji, an accent. */
const characters = (text: string): string[] =>
  typeof Intl.Segmenter === "function"
    ? Array.from(
        new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
          text,
        ),
        ({ segment }) => segment,
      )
    : Array.from(text);

/**
 * A text as a description may send it: at most `max` code points, as JSON
 * Schema counts them, cut before a character with an ellipsis. One text past
 * the contract's limit would have the app refuse the whole piece. An empty
 * text stays empty; the contract has none, so a builder leaves it out.
 */
export function shellText(text: string, max = SHELL_TEXT_MAX): string {
  if (Array.from(text).length <= max) return text;
  let kept = "";
  let points = 0;
  for (const character of characters(text)) {
    const size = Array.from(character).length;
    if (points + size > max - 1) break;
    kept += character;
    points += size;
  }
  return `${kept}…`;
}
