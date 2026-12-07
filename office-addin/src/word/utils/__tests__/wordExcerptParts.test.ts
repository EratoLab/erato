import { describe, expect, it } from "vitest";

import {
  storyFacts,
  validationContext,
} from "../../../test/mocks/word/commentDrafts";
import {
  complexField,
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
import {
  parseWordCommentChanges,
  validateWordCommentChanges,
} from "../wordCommentChanges";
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
  it("lists headers, folds the table of contents and puts fields, notes and pictures after their paragraph", () => {
    const build = trackedBuild();
    expect(build.authoring?.issue).toBe("tracking");
    const excerpt = wordExcerptWithParts(build.paragraphs!, build.authoring);
    expect(excerpt.args.document_text.split("\n")).toEqual([
      "[s1|header, ro] Brendholm Logistik GmbH · Quartalsbericht Q3 2026",
      "[s1|footer, ro] Seite {PAGE}",
      "[1|H1] 1 Überblick",
      // Word's own text, as a comment quotes it; the field's result follows as a part line.
      "[2] Der Umsatz stieg im dritten Quartal auf 84,2 Mio. EUR (Vj. 79,9 Mio. EUR).",
      "[2.f1|REF, ro] 84,2",
      "[2.fn1|footnote 1, ro] Ohne die im Juli übernommene Velstra Kühllogistik; einschließlich betrug der Umsatz 86,0 Mio. EUR.",
      "[3] Tabelle 1 zeigt die Segmente; Segment 1 wächst.",
      "[3.f1|SEQ Tabelle, ro] 1",
      '[4.img1|chart picture 15.9×7.4 cm, ro] alt: "Säulendiagramm Umsatz je Quartal 2026"; values not readable',
      '[5.img1|picture 4.0×3.0 cm floating, ro] alt: "Firmenlogo"',
      '[6.chart1|chart column 15.9×7.4 cm, ro] "Umsatz je Quartal": Q1 78,1 · Q2 80,4 · Q3 84,2 (series "Umsatz")',
      "[7] Lage im Überblick.",
      "[7.box1|text box, ro] Kernaussage: die Auslastung bleibt hoch.",
      "[8.art1|SmartArt, ro] text not readable here",
      '[9.obj1|embedded object, ro] "Excel.Sheet.12"; content not readable',
      "[10] V-2026-0042",
      "[11] Siehe die Endnote",
      "[11.en1|endnote i, ro] Alle Werte sind ungeprüft.",
      "[12–14|TOC, ro] table of contents: 3 entries; Word rebuilds it",
      "[15] Ende des ersten Teils.",
      "[s2|header, ro] Anhang",
      "[16] Zweiter Teil.",
      "[parts] 14 of 14 sent",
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
      "[parts] 14 of 14 sent; listed without paragraph numbers: Word's paragraphs did not match the file",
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
    const notes = lines.filter((l) =>
      /^\[\d+\.fn1\|footnote \d+, ro\]/.test(l),
    );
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

describe("the excerpt's sections", () => {
  it("counts the sections Word lays out, not one kept only as a tracked change's old value", () => {
    const sectPr = (header: string, extra = "") =>
      `<w:sectPr><w:headerReference w:type="default" r:id="${header}"/><w:pgSz w:w="11906" w:h="16838"/>${extra}</w:sectPr>`;
    const ooxml = partsPackageXml({
      body: [
        p(run("Teil eins.")),
        p(
          run("Ende Teil eins."),
          sectPr(
            "rIdHeader1",
            '<w:sectPrChange w:id="9" w:author="Prüferin" w:date="2026-01-01T00:00:00Z"><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:sectPrChange>',
          ),
        ),
        p(run("Anhang A.")),
        p(run("Ende Anhang A."), sectPr("rIdHeader2")),
        p(run("Teil drei.")),
      ].join(""),
      finalSection: sectPr("rIdHeader3"),
      headers: {
        rIdHeader1: p(run("Kopf eins")),
        rIdHeader2: p(run("Kopf Anhang")),
        rIdHeader3: p(run("Kopf drei")),
      },
    });
    const lines = wordExcerptWithParts(
      paragraphReads(ooxml),
      partsSnapshot(ooxml, "TrackAll"),
    ).args.document_text.split("\n");
    expect(lines.slice(0, -1)).toEqual([
      "[s1|header, ro] Kopf eins",
      "[1] Teil eins.",
      "[2] Ende Teil eins.",
      "[s2|header, ro] Kopf Anhang",
      "[3] Anhang A.",
      "[4] Ende Anhang A.",
      "[s3|header, ro] Kopf drei",
      "[5] Teil drei.",
    ]);
  });
});

describe("a comment on the excerpt with parts", () => {
  it("places a quote copied from a paragraph that holds a field, a tab and a no-break hyphen", () => {
    const ooxml = partsPackageXml({
      body: [
        p(
          `${run("7.3")}<w:r><w:tab/></w:r>${run("Die Frist gemäß Ziffer ")}${complexField("REF _Ref42 \\r \\h", "4.2")}${run(" beträgt 30 Tage; die E")}<w:r><w:noBreakHyphen/></w:r>${run("Mail gilt.")}`,
        ),
        p(run("Ohne Feld.")),
      ].join(""),
    });
    // Word's paragraph text, with the tab and the no-break hyphen it shows.
    const word =
      "7.3\tDie Frist gemäß Ziffer 4.2 beträgt 30 Tage; die E\u2011Mail gilt.";
    const paragraphs = paragraphReads(ooxml).map((read, k) =>
      k === 0 ? { ...read, text: word } : read,
    );
    const lines = wordExcerptWithParts(
      paragraphs,
      partsSnapshot(ooxml, "TrackAll"),
    ).args.document_text.split("\n");
    expect(lines.slice(0, 2)).toEqual([`[1] ${word}`, "[1.f1|REF, ro] 4.2"]);
    const quote = lines[0].slice("[1] ".length);
    const ctx = validationContext({ story: storyFacts([word, "Ohne Feld."]) });
    const parsed = parseWordCommentChanges(
      {
        changes: [
          { op: "add", anchor: { para: 1, quote }, text: "Frist prüfen." },
        ],
      },
      ctx.rowCap,
    );
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const result = validateWordCommentChanges(parsed, ctx);
    expect(result.ok, JSON.stringify(result)).toBe(true);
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
    expect(prepared.build?.args.document_text).toContain("[2.f1|REF, ro] 84,2");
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
