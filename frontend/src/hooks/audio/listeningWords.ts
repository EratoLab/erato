import { tokens } from "./hesitations";

/**
 * Whether a short turn said over the voice only shows the user is listening
 * ("genau", "mhm, okay", "got it"), so the voice goes on. The list is the
 * language's from the deployment (`audio_conversational.listening_words`,
 * German and English built in there); a language without one has none, and
 * every turn over the voice stops it. Every word must belong to an entry,
 * read in order, or be a hesitation sound: "okay, stopp" is not listening.
 * Matching ignores case, punctuation and drawn-out letters, as hesitations do.
 */
export function listeningMatcher(
  entries: readonly string[] | undefined,
  hesitations: (text: string) => boolean = () => false,
): (text: string) => boolean {
  const phrases = (Array.isArray(entries) ? entries : [])
    .filter((entry): entry is string => typeof entry === "string")
    .map(tokens)
    .filter((parts) => parts.length > 0);
  if (phrases.length === 0) return () => false;
  return (text) => {
    const said = tokens(text);
    if (said.length === 0) return false;
    // covered[at]: the words from `at` on are listening words.
    const covered = new Array<boolean>(said.length + 1).fill(false);
    covered[said.length] = true;
    for (let at = said.length - 1; at >= 0; at -= 1) {
      covered[at] =
        (hesitations(said[at]) && covered[at + 1]) ||
        phrases.some(
          (phrase) =>
            at + phrase.length <= said.length &&
            covered[at + phrase.length] &&
            phrase.every((word, offset) => said[at + offset] === word),
        );
    }
    return covered[0];
  };
}
