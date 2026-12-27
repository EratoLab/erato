import { foldSpokenWords } from "./spokenWords";

/**
 * One language's words that stop the voice, as the server's voice commands
 * have them (`AUDIO_CONVERSATIONAL_STOP_WORDS`): the `stop` phrases, folded
 * and without their fillers, and the fillers said with them.
 */
export interface StopWords {
  stop?: string[];
  fillers?: string[];
}

/**
 * Words as the voice commands compare them: folded as `foldSpokenWords`
 * folds, an apostrophe dropped rather than splitting the word ("That's
 * enough" is `thats enough`).
 */
export const stopWordsOf = (text: string): string[] =>
  foldSpokenWords(text.replace(/['’ʼ]/gu, ""));

const phrasesOf = (entries: readonly unknown[] | undefined): string[][] =>
  (Array.isArray(entries) ? entries : [])
    .filter((entry): entry is string => typeof entry === "string")
    .map(stopWordsOf)
    .filter((words) => words.length > 0);

/**
 * Whether a turn only says stop: one or more of the voice commands' stop
 * phrases ("Stopp", "Hör auf", "Wait"), with fillers ("bitte"), hesitation
 * sounds and `companions` (the language's listening words: "okay", "alles
 * klar") around them, nothing else. A language without stop words has
 * none.
 */
export function stopMatcher(
  words: StopWords | undefined,
  companions: readonly string[] = [],
  isHesitation: (word: string) => boolean = () => false,
): (text: string) => boolean {
  const stops = phrasesOf(words?.stop);
  const around = [...phrasesOf(words?.fillers), ...phrasesOf(companions)];
  if (stops.length === 0) return () => false;
  return (text) => {
    const said = stopWordsOf(text);
    const at = (phrase: string[], from: number) =>
      from + phrase.length <= said.length &&
      phrase.every((word, offset) => said[from + offset] === word);
    // From `from` on: only words around a stop (`plain`), or those and at
    // least one stop phrase (`stopping`).
    const plain = new Array<boolean>(said.length + 1).fill(false);
    const stopping = new Array<boolean>(said.length + 1).fill(false);
    plain[said.length] = true;
    for (let from = said.length - 1; from >= 0; from -= 1) {
      const next = (length: number) =>
        plain[from + length] || stopping[from + length];
      plain[from] =
        (isHesitation(said[from]) && plain[from + 1]) ||
        around.some(
          (phrase) => at(phrase, from) && plain[from + phrase.length],
        );
      stopping[from] =
        (isHesitation(said[from]) && stopping[from + 1]) ||
        around.some(
          (phrase) => at(phrase, from) && stopping[from + phrase.length],
        ) ||
        stops.some((phrase) => at(phrase, from) && next(phrase.length));
    }
    return stopping[0];
  };
}
