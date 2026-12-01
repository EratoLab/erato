import { numbersSaid } from "@/lib/toolCallGist/spokenNumbers";

import { foldSpokenWords } from "./spokenWords";

import type { NumberWords } from "@/lib/toolCallGist/spokenNumbers";

/**
 * What a turn said over a reply's voice is: nothing (a cough, a noise), the
 * voice's own echo that got past echo cancellation, or the user's next
 * message, whatever its words.
 */
export type OverVoiceTurn = "empty" | "echo" | "message";

/**
 * Words that only repeat the voice are its echo when they are covered this
 * much by stretches of what it was saying, each at least `ECHO_RUN` words
 * long: an echo held back from before the speech was confirmed runs to
 * several words, while a short question ("Schneider?") that picks up one
 * word of the voice is the person's.
 */
export const ECHO_COVERAGE = 0.6;
export const ECHO_RUN = 3;
/**
 * A wait line is a few fixed words ("Alles klar, einen Moment."), so two of
 * them in a row are enough: the recognizer hears the line's start and
 * mishears its end ("Alles klar. Nett").
 */
export const WAIT_LINE_ECHO_RUN = 2;

/**
 * The words compared for echo. Numbers are left out on both sides: the
 * recognizer writes "48.500" as "48500" or in words, and a time or an amount
 * alone says little about where the words came from.
 */
const comparedWords = (text: string, numberWords?: NumberWords): string[] =>
  foldSpokenWords(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => {
        if (word.length < 2 || /\p{N}/u.test(word)) return false;
        const read = numbersSaid([word], numberWords);
        return read.sure.size === 0 && read.maybe.size === 0;
      })
      .join(" "),
  );

const editDistance = (a: string, b: string): number => {
  let previous = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1)
      row[j] = Math.min(
        previous[j] + 1,
        row[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    previous = row;
  }
  return previous[b.length];
};

/** One spoken word heard by the recognizer twice. */
const sameWord = (a: string, b: string): boolean => {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 4) return false;
  if (a.slice(0, 4) === b.slice(0, 4) && Math.abs(a.length - b.length) <= 2)
    return true;
  return editDistance(a, b) <= (shorter >= 6 ? 2 : 1);
};

/**
 * How much of `said` is made of stretches of `minRun` words or more that
 * also stand in `voice` word for word, a slightly misheard word still
 * counting.
 */
export function echoCoverage(
  said: string[],
  voice: string[],
  minRun: number = ECHO_RUN,
): number {
  if (said.length < minRun || voice.length === 0) return 0;
  const covered = new Array<boolean>(said.length).fill(false);
  for (let from = 0; from < said.length; from += 1) {
    let longest = 0;
    for (let at = 0; at < voice.length; at += 1) {
      let length = 0;
      while (
        from + length < said.length &&
        at + length < voice.length &&
        sameWord(said[from + length], voice[at + length])
      )
        length += 1;
      longest = Math.max(longest, length);
    }
    if (longest >= minRun)
      for (let offset = 0; offset < longest; offset += 1)
        covered[from + offset] = true;
  }
  return covered.filter(Boolean).length / said.length;
}

/**
 * Whether a turn only repeats one of the wait lines the voice said for it
 * ("Einen Moment", "Alles klar. Nett" for "Alles klar, einen Moment."): the
 * microphone heard the voice, not the person. A single word counts where a
 * short line (an opener, two words at most) holds it ("Moment"); a longer
 * line, such as one naming what is searched for, is no reason to doubt a
 * one-word answer.
 */
export function repeatsWaitLine(
  text: string,
  lines: readonly string[],
  numberWords?: NumberWords,
): boolean {
  const said = comparedWords(text, numberWords);
  if (said.length === 0) return false;
  return lines.some((line) => {
    const voice = comparedWords(line, numberWords);
    if (voice.length === 0) return false;
    if (said.length === 1)
      return voice.length <= 2 && voice.some((word) => sameWord(said[0], word));
    return echoCoverage(said, voice, WAIT_LINE_ECHO_RUN) >= ECHO_COVERAGE;
  });
}

/**
 * `voiceText`: what the voice was saying when the user talked over it, empty
 * when nothing was sounding. `spokeOn`: the user's speech went on once the
 * voice had paused; an echo ends with the voice, so such a turn is the
 * user's even where it quotes the reply. `doubtful`: the speech that
 * stopped the voice was no louder than the voice's own echo, and its level
 * fell part way when the voice was lowered for it; if it did not go on once
 * the voice paused, it is the echo, however the recognizer wrote it, unless
 * it only says stop. `waitLines`: the lines sounding
 * when the turn's speech began, or just before; words that only repeat one
 * are its echo either way. `overWaitLine`: the voice was talked over while a
 * wait line played. The line falls silent then, so only speech that went on
 * afterwards is the person's: an echo, however the recognizer garbled it
 * ("Es hat. Lieb dich." for "Alles klar, einen Moment."), ends with the line.
 */
export function classifyOverVoiceTurn(
  text: string,
  {
    voiceText,
    spokeOn,
    doubtful = false,
    numberWords,
    waitLines = [],
    overWaitLine = false,
  }: {
    voiceText: string;
    spokeOn: boolean;
    doubtful?: boolean;
    numberWords?: NumberWords;
    waitLines?: readonly string[];
    overWaitLine?: boolean;
  },
): OverVoiceTurn {
  if (foldSpokenWords(text).length === 0) return "empty";
  if (overWaitLine && !spokeOn) return "echo";
  if (repeatsWaitLine(text, waitLines, numberWords)) return "echo";
  if (
    !spokeOn &&
    echoCoverage(
      comparedWords(text, numberWords),
      comparedWords(voiceText, numberWords),
    ) >= ECHO_COVERAGE
  )
    return "echo";
  if (doubtful && !spokeOn && voiceText.trim() !== "" && !isStopTurn(text))
    return "echo";
  return "message";
}

/**
 * Words a person says to stop or hold the voice. Short, so they end before
 * the voice has paused; a turn of only these, with a filler word or two
 * ("Warte mal", "Okay, stopp", "Hör auf"), is the person's even then.
 */
const STOP_WORDS = new Set([
  "stopp",
  "stop",
  "halt",
  "warte",
  "wart",
  "warten",
  "moment",
  "hoer",
  "aufhoeren",
  "pause",
  "nein",
  "no",
  "wait",
  "hold",
]);
const FILLER_WORDS = new Set([
  "auf",
  "okay",
  "ok",
  "mal",
  "bitte",
  "doch",
  "kurz",
  "jetzt",
  "please",
  "on",
  "a",
  "sec",
  "second",
  "now",
]);

export function isStopTurn(text: string): boolean {
  const words = foldSpokenWords(text);
  return (
    words.length > 0 &&
    words.length <= 4 &&
    words.some((word) => STOP_WORDS.has(word)) &&
    words.every((word) => STOP_WORDS.has(word) || FILLER_WORDS.has(word))
  );
}
