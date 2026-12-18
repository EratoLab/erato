import { describe, expect, it } from "vitest";

import {
  WORD_STYLE_NAMES_BUDGET,
  wordCatalogueStyles,
  wordStyleCatalogue,
  wordStyleNamesBytes,
} from "../wordAuthoringReadData";

import type { WordAuthoringSnapshot } from "@erato/frontend/word-review";

type Style = WordAuthoringSnapshot["styles"][number];

const corporate = (count: number): Style[] => [
  ...Array.from({ length: count }, (_, i) => ({
    id: `FictiveCorporateStyleNumber${i}`,
    name: `Fictive Corporate Style Number ${i} With A Long Name`,
    type: "paragraph",
  })),
  { id: "Heading2", name: "heading 2", type: "paragraph" },
  { id: "ListBullet", name: "List Bullet", type: "paragraph" },
  { id: "TableGrid", name: "Table Grid", type: "table" },
  {
    id: "Normal",
    name: "Normal",
    type: "paragraph",
    default: true,
    inUse: true,
  },
  { id: "Fliesstext", name: "Fliesstext", type: "paragraph", inUse: true },
];

describe("the style catalogue a read lists", () => {
  it("lists every style while the names fit", () => {
    const styles = corporate(10);
    expect(wordCatalogueStyles(styles)).toEqual({ styles, omitted: 0 });
    expect(wordStyleCatalogue(styles).stylesOmitted).toBeUndefined();
  });

  it("past the budget keeps the styles in use and the role styles, and counts the rest", () => {
    const styles = corporate(300);
    expect(wordStyleNamesBytes(styles)).toBeGreaterThan(
      WORD_STYLE_NAMES_BUDGET,
    );
    const { styles: listed, omitted } = wordCatalogueStyles(styles);
    expect(wordStyleNamesBytes(listed)).toBeLessThanOrEqual(
      WORD_STYLE_NAMES_BUDGET,
    );
    expect(listed.map((s) => s.id)).toEqual(
      expect.arrayContaining([
        "Normal",
        "Fliesstext",
        "Heading2",
        "ListBullet",
        "TableGrid",
      ]),
    );
    expect(omitted).toBe(styles.length - listed.length);
    expect(omitted).toBeGreaterThan(0);
    // Document order stays.
    expect(listed.at(-1)?.id).toBe("Fliesstext");
    expect(wordStyleCatalogue(styles).stylesOmitted).toBe(omitted);
  });
});
