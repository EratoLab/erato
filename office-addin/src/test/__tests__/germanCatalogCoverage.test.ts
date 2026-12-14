import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The German catalog translates every message the code uses: an empty msgstr shows the English
 * source in a German interface, as the approval queue and "Allow all" did. Obsolete entries
 * (`#~`) are left aside; the code no longer uses them.
 */
function untranslated(po: string): string[] {
  return po.split(/\n\n+/).flatMap((block) => {
    const lines = block.split("\n").filter((line) => !line.startsWith("#~"));
    const text = lines.join("\n");
    const id = /^msgid "(.*)"$/m.exec(text)?.[1];
    if (!id) return [];
    const value = /^msgstr ((?:".*"\n?)+)/m.exec(text)?.[1] ?? "";
    const joined = [...value.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
      .map((match) => match[1])
      .join("");
    return joined.trim() ? [] : [id];
  });
}

const catalog = (locale: string) =>
  readFileSync(
    path.join(__dirname, "..", "..", "locales", locale, "messages.po"),
    "utf8",
  );

describe("German catalog", () => {
  it("translates every message the code uses", () => {
    expect(untranslated(catalog("de"))).toEqual([]);
  });

  it("finds an untranslated message, also on several lines, and leaves obsolete ones aside", () => {
    const po = [
      'msgid ""\nmsgstr ""\n"Language: de\\n"',
      'msgid "common.cancel"\nmsgstr ""',
      'msgid "common.save"\nmsgstr "Speichern"',
      'msgid "common.long"\nmsgstr ""\n"Ein "\n"langer Text"',
      'msgid "common.blank"\nmsgstr " "',
      '#~ msgid "common.gone"\n#~ msgstr ""',
    ].join("\n\n");
    expect(untranslated(po)).toEqual(["common.cancel", "common.blank"]);
  });

  it("is checked against the English catalog's message ids", () => {
    const ids = (po: string) =>
      new Set(
        po
          .split(/\n\n+/)
          .filter((block) => !block.includes("#~ msgid"))
          .flatMap((block) => /^msgid "(.+)"$/m.exec(block)?.[1] ?? []),
      );
    const english = ids(catalog("en"));
    const german = ids(catalog("de"));
    expect([...english].filter((id) => !german.has(id))).toEqual([]);
  });
});

describe("the PowerPoint card's languages", () => {
  // Every message the card shows about a change, by its id.
  const CARD_IDS =
    /^officeAddin\.powerpoint\.(?:card|label|changes|flags|dependents|openChecks)\./;
  const idsOf = (po: string) =>
    po
      .split(/\n\n+/)
      .filter((block) => !block.includes("#~ msgid"))
      .flatMap((block) => /^msgid "(.+)"$/m.exec(block)?.[1] ?? []);
  // A card message the locale's catalog leaves out or leaves empty.
  const cardGaps = (locale: string) => {
    const po = catalog(locale);
    const present = new Set(idsOf(po));
    const missing = new Set(untranslated(po));
    return idsOf(catalog("en"))
      .filter((id) => CARD_IDS.test(id))
      .filter((id) => !present.has(id) || missing.has(id));
  };

  it("names exactly the languages whose catalogs translate every card message", async () => {
    const { CARD_LANGUAGES } = await import(
      "../../powerpoint/utils/powerpointCardLanguage"
    );
    for (const locale of ["en", "de", "fr", "es", "pl", "zh"])
      expect(
        CARD_LANGUAGES.has(locale),
        `${locale}: ${cardGaps(locale).slice(0, 3).join(", ")}`,
      ).toBe(cardGaps(locale).length === 0);
  });
});
