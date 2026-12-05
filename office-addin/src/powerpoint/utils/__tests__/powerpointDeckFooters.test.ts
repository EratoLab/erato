import { describe, expect, it } from "vitest";

import { footerEvidence } from "../powerpointDeckFooters";
import { MAX_FOOTER_SLIDES } from "../powerpointTemplateFile";

describe("footerEvidence", () => {
  it("reads the same first slides per master as the file, hidden ones counted toward the window", () => {
    const slides = Array.from(
      { length: 2 * MAX_FOOTER_SLIDES + 20 },
      (_, i) => ({
        id: `${256 + i}#${i + 1}`,
        slideMaster: { id: i % 2 === 0 ? "M1" : "M2" },
      }),
    );
    const hidden = new Set([
      slides[0].id,
      slides[2 * MAX_FOOTER_SLIDES + 2].id,
    ]);
    const evidence = footerEvidence(slides, new Set(["M1"]), (slide) =>
      hidden.has(slide.id),
    );
    const window = slides
      .filter((slide) => slide.slideMaster.id === "M1")
      .slice(0, MAX_FOOTER_SLIDES);
    expect(evidence).toEqual(window.filter((slide) => !hidden.has(slide.id)));
  });
});
