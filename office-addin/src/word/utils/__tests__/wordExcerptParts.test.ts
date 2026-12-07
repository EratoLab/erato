import { describe, expect, it } from "vitest";

import {
  footnoteRef,
  p,
  paragraphReads,
  partsPackageXml,
  partsReport,
  partsSnapshot,
  run,
} from "../../../test/mocks/word/partsFixtures";
import {
  buildWordDocumentArgs,
  DOCUMENT_TEXT_BUDGET_BYTES,
} from "../buildWordDocumentArgs";
import {
  resolveWordActionFacet,
  WORD_AUTHORING_FACET_ID,
  WORD_DOCUMENT_REVIEW_FACET_ID,
  wordDocumentFacetInput,
  wordDocumentSendInput,
} from "../wordActionFacet";
import { captureWordAuthoringSnapshot } from "../wordDocumentXml";
import {
  WORD_EXCERPT_PARTS_UNREAD,
  wordExcerptWithParts,
} from "../wordExcerptParts";
import { WORD_READ_PARTS_ARG } from "../wordReadParts";

import type { WordDocumentBuild } from "../buildWordDocumentArgs";

const utf8 = (value: string) => new TextEncoder().encode(value).length;

function trackedBuild(ooxml = partsPackageXml(partsReport)): WordDocumentBuild {
  const paragraphs = paragraphReads(ooxml);
  return {
    ...buildWordDocumentArgs(paragraphs),
    paragraphs,
    trackChanges: true,
    authoring: partsSnapshot(ooxml, "TrackAll"),
  };
}

describe("the review excerpt with the parts of the file", () => {
  it("lists headers, marks computed fields, folds the table of contents and puts notes and pictures after their paragraph", () => {
    const build = trackedBuild();
    expect(build.authoring?.issue).toBe("tracking");
    const excerpt = wordExcerptWithParts(build.paragraphs!, build.authoring);
    expect(excerpt.args.document_text.split("\n")).toEqual([
      "[s1|header, ro] Brendholm Logistik GmbH · Quartalsbericht Q3 2026",
      "[s1|footer, ro] Seite {PAGE}",
      "[1|H1] 1 Überblick",
      "[2] Der Umsatz stieg im dritten Quartal auf {REF: 84,2} Mio. EUR (Vj. 79,9 Mio. EUR).",
      "[2|footnote 1, ro] Ohne die im Juli übernommene Velstra Kühllogistik; einschließlich betrug der Umsatz 86,0 Mio. EUR.",
      "[3] Tabelle {SEQ Tabelle: 1} zeigt die Segmente; Segment 1 wächst.",
      '[4|chart picture 15.9×7.4 cm, ro] alt: "Säulendiagramm Umsatz je Quartal 2026"; values not readable',
      '[5|picture 4.0×3.0 cm floating, ro] alt: "Firmenlogo"',
      '[6|chart column 15.9×7.4 cm, ro] "Umsatz je Quartal": Q1 78.1 · Q2 80.4 · Q3 84.2 (series "Umsatz")',
      "[7] Lage im Überblick.",
      "[7|text box, ro] Kernaussage: die Auslastung bleibt hoch.",
      "[8|SmartArt, ro] text not readable here",
      "[9|embedded object Excel.Sheet.12, ro] content not readable",
      "[10] V-2026-0042",
      "[11] Siehe die Endnote",
      "[11|endnote 1, ro] Alle Werte sind ungeprüft.",
      "[12–14|TOC, ro] table of contents: 3 entries; Word rebuilds it",
      "[15] Ende des ersten Teils.",
      "[s2|header, ro] Anhang",
      "[16] Zweiter Teil.",
      "[parts] 12 of 12 sent",
    ]);
    // A table of contents' paragraphs are not rendered, so no edit can name them.
    expect([...excerpt.renderedOrdinals]).toEqual([1, 2, 3, 7, 10, 11, 15, 16]);
    expect(excerpt.args.paragraphs_sent).toBe("16");
    expect(excerpt.coverage.truncated).toBe(false);
  });

  it("lists the parts after the last paragraph when Word's paragraphs do not match the file", () => {
    const build = trackedBuild();
    const shifted = build.paragraphs!.slice(1).map((paragraph, k) => ({
      ...paragraph,
      ordinal: k + 1,
    }));
    const text = wordExcerptWithParts(shifted, build.authoring).args
      .document_text;
    expect(text).not.toContain("{REF");
    expect(text).toContain(
      "[–|footnote 1, ro] Ohne die im Juli übernommene Velstra Kühllogistik",
    );
    expect(text.split("\n").at(-1)).toBe(
      "[parts] 12 of 12 sent; listed without paragraph numbers: Word's paragraphs did not match the file",
    );
  });

  it("says it read no parts where the capture has no file", () => {
    const paragraphs = paragraphReads(partsPackageXml(partsReport));
    const unread = {
      ...captureWordAuthoringSnapshot("", "doc", ""),
      issue: "too-large" as const,
    };
    const text = wordExcerptWithParts(paragraphs, unread).args.document_text;
    expect(text.split("\n").at(-1)).toBe(WORD_EXCERPT_PARTS_UNREAD);
    expect(text).toContain("[2] Der Umsatz stieg im dritten Quartal auf 84,2");
  });

  it("keeps the 60 KB budget with many long notes: notes are cut with a marker and what does not fit is counted", () => {
    const note =
      "Die Werte enthalten die übernommene Velstra Kühllogistik, deren Integration bis zum Jahresende läuft. ".repeat(
        6,
      );
    const paragraphs = Array.from({ length: 400 }, (_, k) =>
      p(
        `${run(`Absatz ${k + 1}: Der Umsatz der Region stieg deutlich, getragen von höheren Mengen im Lagergeschäft und neuen Kunden.`)}${footnoteRef(k + 1)}`,
      ),
    ).join("");
    const ooxml = partsPackageXml({
      body: paragraphs,
      footnotes: Object.fromEntries(
        Array.from({ length: 400 }, (_, k) => [k + 1, note]),
      ),
    });
    const build = trackedBuild(ooxml);
    const excerpt = wordExcerptWithParts(build.paragraphs!, build.authoring);
    const text = excerpt.args.document_text;
    expect(utf8(text)).toBeLessThanOrEqual(DOCUMENT_TEXT_BUDGET_BYTES);
    const lines = text.split("\n");
    const notes = lines.filter((l) => /^\[\d+\|footnote \d+, ro\]/.test(l));
    expect(notes[0]).toMatch(/…\[\+\d+ chars\]$/);
    expect(utf8(notes[0])).toBeLessThan(360);
    // Past half the part budget, notes are cut shorter.
    expect(utf8(notes.at(-1)!)).toBeLessThan(utf8(notes[0]));
    const noteBytes = notes.reduce((sum, l) => sum + utf8(l) + 1, 0);
    expect(noteBytes).toBeLessThanOrEqual(8_192);
    expect(lines.at(-1)).toMatch(
      /^\[parts\] \d+ of 400 sent; not sent: \d+ footnotes after paragraph \d+ \(send limit\)$/,
    );
    // Every paragraph is still sent; only part lines were left out.
    expect(excerpt.args.paragraphs_sent).toBe("400");
  });
});

describe("the review facet with read_parts", () => {
  const ids = new Set([WORD_AUTHORING_FACET_ID, WORD_DOCUMENT_REVIEW_FACET_ID]);
  const args = (facet: string, extra: string[] = []) =>
    new Map([[facet, new Set(["document_text", ...extra])]]);

  it("sends today's excerpt to a package without read_parts", () => {
    const build = trackedBuild();
    const prepared = wordDocumentSendInput(
      build,
      ids,
      args(WORD_DOCUMENT_REVIEW_FACET_ID),
    );
    expect(prepared.build?.args).toEqual(
      buildWordDocumentArgs(build.paragraphs!).args,
    );
    expect(prepared.build?.authoring).toBeUndefined();
    const facet = resolveWordActionFacet(
      wordDocumentFacetInput({
        ...prepared,
        documentName: "Bericht.docx",
        documentIdentity: "doc",
        availableFacetIds: ids,
        availableFacetArgs: args(WORD_DOCUMENT_REVIEW_FACET_ID),
      }),
    );
    expect(facet?.args).not.toHaveProperty(WORD_READ_PARTS_ARG);
  });

  it("sends the excerpt with parts, and the switch, where the package advertises read_parts", () => {
    const build = trackedBuild();
    const advertised = args(WORD_DOCUMENT_REVIEW_FACET_ID, [
      WORD_READ_PARTS_ARG,
    ]);
    const prepared = wordDocumentSendInput(build, ids, advertised);
    expect(prepared.trackChanges).toBe(true);
    expect(prepared.build?.args.document_text).toContain("{REF: 84,2}");
    expect(prepared.build?.renderedOrdinals.has(12)).toBe(false);
    const facet = resolveWordActionFacet(
      wordDocumentFacetInput({
        ...prepared,
        documentName: "Bericht.docx",
        documentIdentity: "doc",
        availableFacetIds: ids,
        availableFacetArgs: advertised,
      }),
    );
    expect(facet?.id).toBe(WORD_DOCUMENT_REVIEW_FACET_ID);
    expect(facet?.args?.[WORD_READ_PARTS_ARG]).toBe("1");
  });

  it("leaves an authoring capture's excerpt alone and sends the switch to authoring where advertised", () => {
    const ooxml = partsPackageXml(partsReport);
    const paragraphs = paragraphReads(ooxml);
    const build: WordDocumentBuild = {
      ...buildWordDocumentArgs(paragraphs),
      paragraphs,
      authoring: partsSnapshot(ooxml),
    };
    const advertised = new Map([
      [WORD_AUTHORING_FACET_ID, new Set([WORD_READ_PARTS_ARG])],
      [WORD_DOCUMENT_REVIEW_FACET_ID, new Set([WORD_READ_PARTS_ARG])],
    ]);
    const prepared = wordDocumentSendInput(build, ids, advertised);
    expect(prepared.build).toBe(build);
    const facet = resolveWordActionFacet(
      wordDocumentFacetInput({
        ...prepared,
        documentName: "Bericht.docx",
        documentIdentity: "doc",
        availableFacetIds: ids,
        availableFacetArgs: advertised,
      }),
    );
    expect(facet).toMatchObject({
      id: WORD_AUTHORING_FACET_ID,
      args: { document_text: "", [WORD_READ_PARTS_ARG]: "1" },
    });
  });
});
