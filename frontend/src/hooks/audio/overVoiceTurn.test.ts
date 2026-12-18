import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import words from "@/lib/toolCallGist/fixtures/spokenNumberWords.json";

import { hesitationMatcher } from "./hesitations";
import { listeningMatcher } from "./listeningWords";
import {
  BACKCHANNEL_EXTRA_SPEECH_MS,
  classifyOverVoiceTurn,
  echoCoverage,
  repeatsWaitLine,
  wordCount,
} from "./overVoiceTurn";
import { foldSpokenWords } from "./spokenWords";
import { stopMatcher } from "./stopWords";

import type { NumberWords } from "@/lib/toolCallGist/spokenNumbers";

const GERMAN = (words as unknown as Record<"de", NumberWords>).de;

const isListening = listeningMatcher(
  ["ja", "genau", "okay", "mhm", "oui", "d'accord"],
  hesitationMatcher(undefined),
);

/** What the voice was saying around the spot it was talked over at. */
const VOICE =
  "Für den Kunden Müller habe ich drei offene Angebote gefunden. Einen Moment, das größte ist das Angebot über die neue Fertigungsstraße.";

/**
 * As the app classifies a turn: with all the user said from the speech that
 * paused the voice on, here said at length unless `speechMs` is given.
 */
const turn = (
  text: string,
  spokeOn = false,
  voiceText = VOICE,
  speechMs = 1500,
) => classifyOverVoiceTurn(text, { voiceText, spokeOn, speechMs, isListening });

describe("a turn said over a reply's voice", () => {
  it("is nothing when it holds no words", () => {
    expect(turn("")).toBe("empty");
    expect(turn(" … ")).toBe("empty");
  });

  it("is the next message whatever its words, when said at length", () => {
    for (const said of [
      "Stopp!",
      "Okay.",
      "Nein.",
      "Warum?",
      "Und dann?",
      "Was heißt das?",
      "Zeig mir lieber die Angebote von Schmidt",
    ])
      expect(turn(said, true)).toBe("message");
  });

  it("said briefly, lets the voice go on for a listening word or two, but not for 'Stopp', 'Nein', a question or three words", () => {
    const brief = (said: string) => turn(said, true, VOICE, 500);
    expect(brief("Okay.")).toBe("backchannel");
    expect(brief("Mhm, genau.")).toBe("backchannel");
    expect(brief("Stopp!")).toBe("message");
    expect(brief("Nein.")).toBe("message");
    expect(brief("Hör auf.")).toBe("message");
    expect(brief("Okay, stopp.")).toBe("message");
    expect(brief("Warum?")).toBe("message");
    expect(brief("Und dann?")).toBe("message");
    expect(brief("Nein, warte mal")).toBe("message");
  });

  it("is the voice's echo when it only repeats what the voice was saying", () => {
    expect(turn("drei offene Angebote gefunden")).toBe("echo");
    expect(turn("das größte ist das Angebot")).toBe("echo");
    expect(turn("Einen Moment, das größte")).toBe("echo");
  });

  it("is the voice's echo when the recognizer misheard it slightly", () => {
    expect(turn("drei offen Angebot gefunden")).toBe("echo");
    expect(turn("für den Kunden Miller")).toBe("echo");
  });

  it("is the person's when their speech went on after the voice paused", () => {
    expect(turn("drei offene Angebote gefunden", true)).toBe("message");
  });

  it("is never echo when nothing was sounding", () => {
    expect(turn("drei offene Angebote gefunden", false, "")).toBe("message");
  });

  it("is a message when it only shares single words with the voice", () => {
    expect(turn("Und was ist mit dem Kunden Weber?")).toBe("message");
  });
});

describe("the voice's echo with numbers spelled another way (review 1)", () => {
  const AMOUNT =
    "Das Angebot liegt bei 48.500 Euro, freigegeben am 12. März 2025 von Frau Schneider.";
  const TIME = "Der Termin mit der Kessler GmbH ist am Dienstag um 14:30 Uhr.";
  const echo = (text: string, voiceText: string) =>
    classifyOverVoiceTurn(text, {
      voiceText,
      spokeOn: false,
      numberWords: GERMAN,
    });

  it("leaves numbers out on both sides", () => {
    expect(echo("Das Angebot liegt bei 48500 Euro", AMOUNT)).toBe("echo");
    expect(
      echo("Angebot liegt bei achtundvierzigtausendfünfhundert Euro", AMOUNT),
    ).toBe("echo");
    expect(
      echo(
        "am zwölften März zweitausendfünfundzwanzig von Frau Schneider",
        AMOUNT,
      ),
    ).toBe("echo");
    expect(
      echo("der Kessler GmbH ist am Dienstag um vierzehn Uhr dreißig", TIME),
    ).toBe("echo");
  });
});

describe("short real questions over the voice (review 2)", () => {
  const VOICE_SAID =
    "Freigegeben von Frau Schneider, Termin am Dienstag, das Budget liegt bei Peter.";

  it("are the person's, though they repeat a word the voice said", () => {
    for (const said of [
      "Schneider?",
      "Dienstag?",
      "Ja, das Budget",
      "Peter",
      "Frau Schneider?",
    ])
      expect(turn(said, false, VOICE_SAID)).toBe("message");
  });
});

describe("a word or two said briefly over the voice", () => {
  const said = (text: string, speechMs: number, minSpeechMs?: number) =>
    classifyOverVoiceTurn(text, {
      voiceText: VOICE,
      spokeOn: true,
      speechMs,
      minSpeechMs,
      isListening,
    });
  // The default `talk_over_voice_min_speech_ms`, 300, and 700 ms more.
  const BRIEF_MS = 300 + BACKCHANNEL_EXTRA_SPEECH_MS;

  it("is a backchannel: the voice goes on", () => {
    for (const text of ["Ja.", "Mhm, okay.", "Genau", "Oui, d'accord"])
      expect(said(text, 700)).toBe("backchannel");
    expect(said("Ja, genau.", BRIEF_MS)).toBe("backchannel");
  });

  it("is a message with three words or more, or said for longer", () => {
    expect(said("Ja, mach das.", 700)).toBe("message");
    expect(said("Warte mal kurz", 900)).toBe("message");
    expect(said("Ja.", BRIEF_MS + 32)).toBe("message");
  });

  it("is a message when its words are not all listening words, or the language has none", () => {
    expect(said("Stopp.", 400)).toBe("message");
    expect(said("Halt, warte.", 400)).toBe("message");
    expect(
      classifyOverVoiceTurn("Ja.", {
        voiceText: VOICE,
        spokeOn: true,
        speechMs: 400,
      }),
    ).toBe("message");
  });

  it("is a message when it is a question, however short", () => {
    expect(said("Warum?", 400)).toBe("message");
    expect(said("Wie bitte ?", 400)).toBe("message");
    expect(said("本当？", 400)).toBe("message");
    expect(said("لماذا؟", 400)).toBe("message");
    expect(said("Γιατί\u037E", 400)).toBe("message");
  });

  it("is said briefly for longer where the deployment wants longer speech for a turn", () => {
    expect(said("Ja, genau.", 1500, 1000)).toBe("backchannel");
    expect(said("Ja, genau.", 1800, 1000)).toBe("message");
  });

  it("is a message when how long it was said is not known", () => {
    expect(
      classifyOverVoiceTurn("Ja.", { voiceText: VOICE, spokeOn: true }),
    ).toBe("message");
  });
});

describe("counting the words of a turn", () => {
  it("follows the language's own word boundaries, spaces or not", () => {
    expect(wordCount("Ja, genau.", "de")).toBe(2);
    expect(wordCount("Mach das, bitte!")).toBe(3);
    expect(wordCount("42 Euro")).toBe(2);
    expect(wordCount(" … ")).toBe(0);
    // No spaces between words: "Please wait a moment".
    expect(wordCount("ちょっと待ってください", "ja")).toBeGreaterThanOrEqual(3);
    // A tag the browser does not take.
    expect(wordCount("Ja, genau.", "de_DE")).toBe(2);
  });

  describe("in a browser without word segmentation", () => {
    beforeEach(() => vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined }));
    afterEach(() => vi.unstubAllGlobals());

    it("counts words between spaces and punctuation", () => {
      expect(wordCount("Ja, genau.")).toBe(2);
      expect(wordCount("Mach das, bitte!")).toBe(3);
    });

    it("does not count a script written without spaces, so it is never a backchannel", () => {
      expect(wordCount("好的")).toBeUndefined();
      expect(wordCount("ครับ")).toBeUndefined();
      expect(
        classifyOverVoiceTurn("好的", {
          voiceText: VOICE,
          spokeOn: true,
          speechMs: 400,
        }),
      ).toBe("message");
    });
  });
});

describe("how much of a turn repeats the voice", () => {
  const coverage = (said: string, voice: string) =>
    echoCoverage(foldSpokenWords(said), foldSpokenWords(voice));

  it("counts stretches of three words or more", () => {
    expect(coverage("aaaa bbbb cccc xxxx", "aaaa bbbb cccc dddd")).toBe(3 / 4);
    expect(coverage("aaaa bbbb xxxx", "aaaa bbbb cccc")).toBe(0);
    expect(coverage("bbbb", "aaaa bbbb cccc")).toBe(0);
  });

  it("does not take short words for each other", () => {
    expect(coverage("das ist", "was ist")).toBe(0);
  });
});

/** Production's German openers (erato-wait-lines.toml). */
const OPENERS = [
  "Einen Moment.",
  "Alles klar, einen Moment.",
  "Moment, ich kümmere mich darum.",
];

describe("a turn that only repeats a wait line", () => {
  it("is the voice's, as the phone heard its own openers on 2026-12-01", () => {
    // The turns sent as the person's in that conversation.
    for (const heard of [
      "Einen Moment",
      "Alles klar. Nett",
      "Ich kümmere mich darum",
    ])
      expect(repeatsWaitLine(heard, OPENERS), heard).toBe(true);
    expect(repeatsWaitLine("Moment.", ["Okay, Moment."])).toBe(true);
    expect(repeatsWaitLine("Okay", ["Okay, Moment."])).toBe(true);
  });

  it("does not take a one-word answer for a longer line that holds the word", () => {
    expect(repeatsWaitLine("Schneider", ["Ich suche nach Schneider."])).toBe(
      false,
    );
    expect(repeatsWaitLine("noch", ["Ich bin noch dran."])).toBe(false);
  });

  it("is the person's when it says more than the line", () => {
    for (const said of [
      "Sehr gut, dann mach ich doch mal weiter",
      "Alles klar, dann erzähl mir mehr über den See",
      "Nein, warte",
      "Ja",
    ])
      expect(repeatsWaitLine(said, OPENERS), said).toBe(false);
  });

  it("is nobody's echo while no line was said", () => {
    expect(repeatsWaitLine("Einen Moment", [])).toBe(false);
    expect(repeatsWaitLine("", OPENERS)).toBe(false);
  });

  it("over a wait line, is the person's only if they went on once the line fell silent", () => {
    // Heard on the locked phone, 2026-12-01: an opener, garbled.
    const garbled = "Es hat. Lieb dich.";
    expect(
      classifyOverVoiceTurn(garbled, {
        voiceText: "",
        spokeOn: false,
        overWaitLine: true,
      }),
    ).toBe("echo");
    expect(
      classifyOverVoiceTurn("Warte, ich habe noch eine Frage", {
        voiceText: "",
        spokeOn: true,
        overWaitLine: true,
      }),
    ).toBe("message");
    expect(
      classifyOverVoiceTurn(garbled, { voiceText: "", spokeOn: false }),
    ).toBe("message");
  });

  it("is echo also over a reply, whatever the reply was saying", () => {
    expect(
      classifyOverVoiceTurn("Alles klar. Nett", {
        voiceText: "",
        spokeOn: true,
        waitLines: OPENERS,
      }),
    ).toBe("echo");
    expect(
      classifyOverVoiceTurn("Alles klar. Nett", {
        voiceText: "",
        spokeOn: false,
      }),
    ).toBe("message");
  });
});

describe("a word too short to be a turn over the reply", () => {
  const isStop = stopMatcher(
    { stop: ["stopp", "halt", "hoer auf", "einen moment"], fillers: ["bitte"] },
    ["ja", "genau", "okay", "mhm"],
  );
  const burst = (text: string, voiceText = VOICE) =>
    classifyOverVoiceTurn(text, {
      voiceText,
      spokeOn: false,
      speechMs: 190,
      minSpeechMs: 300,
      isListening,
      burst: true,
      isStop,
    });

  it("stops the reply where it only says stop", () => {
    for (const said of ["Stopp!", "Stopp, bitte.", "Hör auf!", "Okay, stopp."])
      expect(burst(said), said).toBe("message");
  });

  it("lets the voice go on where it says anything else: an echo burst, a word", () => {
    for (const said of ["Fertigungsstraße", "Angebote", "Berlin", "Ja"])
      expect(burst(said), said).toBe("burst");
  });

  it("lets the voice go on where the voice was saying the stop itself", () => {
    // "Einen Moment" stands in the reply: its echo is no stop.
    expect(burst("Einen Moment")).toBe("burst");
    expect(burst("Einen Moment, ja")).toBe("burst");
    expect(burst("Halt", "Halten Sie die Unterlagen bereit, halt alles.")).toBe(
      "burst",
    );
  });

  it("stops the reply where the voice's own words came before the stop", () => {
    // The word's lead-in held the echo of what the voice was saying.
    expect(burst("Angebote. Stopp.")).toBe("message");
    expect(burst("Fertigungsstraße, stopp bitte")).toBe("message");
  });

  it("is still echo over a wait line, and empty without words", () => {
    expect(
      classifyOverVoiceTurn("Stopp", {
        voiceText: "",
        spokeOn: false,
        overWaitLine: true,
        burst: true,
        isStop,
      }),
    ).toBe("echo");
    expect(burst("")).toBe("empty");
  });

  it("leaves turns that were confirmed as they were", () => {
    expect(
      classifyOverVoiceTurn("Berlin", {
        voiceText: VOICE,
        spokeOn: false,
        speechMs: 400,
        minSpeechMs: 300,
        isListening,
        isStop,
      }),
    ).toBe("message");
  });
});
