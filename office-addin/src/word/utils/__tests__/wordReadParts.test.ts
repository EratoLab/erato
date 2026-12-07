import {
  inventoryWordMedia,
  inventoryWordNativeStructures,
  placeWordNoteMarker,
  wordNoteAnchorText,
} from "@erato/frontend/word-review";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  W,
  complexField,
  footnoteRef,
  inlinePicture,
  nativeChart,
  onPlatform,
  p,
  para,
  partsPackageXml,
  partsReport as report,
  partsSnapshot,
  run,
  textBox,
} from "../../../test/mocks/word/partsFixtures";
import { captureWordAuthoringSnapshot } from "../wordDocumentXml";
import {
  noteWordBodyCapture,
  WORD_PART_LIMITS,
  wordCutText,
  wordHeaderFooterLines,
  wordNoteLines,
  wordSnapshotParts,
  wordStoryAccess,
} from "../wordReadParts";
import { wordSourceHazards, wordSnapshotBookmarks } from "../wordWriteGuard";

import type { WordAuthoringSnapshot } from "@erato/frontend/word-review";

const holdsOf = (snapshot: WordAuthoringSnapshot, text: string) => {
  const block = snapshot.blocks.find((b) => b.text.includes(text));
  expect(block, text).toBeDefined();
  return wordSnapshotParts(snapshot).holds.get(block!.ref) ?? [];
};

describe("the parts a read lists for a capture", () => {
  beforeEach(() => onPlatform("PC"));
  afterEach(() => onPlatform());

  it("names computed fields as fields with their result, never as plain text", () => {
    const snapshot = partsSnapshot(report);
    expect(holdsOf(snapshot, "dritten Quartal")[0]).toBe(
      "[field-1|REF, ro] 84,2",
    );
    // The result "1" occurs twice in the block, so the phrase says where this one stands.
    expect(holdsOf(snapshot, "zeigt die Segmente")).toEqual([
      '[field-1|SEQ Tabelle, ro] 1 after "Tabelle"',
    ]);
    // The block text the plans and expectedText rely on is unchanged.
    expect(
      snapshot.blocks.find((b) => b.text.includes("dritten Quartal"))!.text,
    ).toBe(
      "Der Umsatz stieg im dritten Quartal auf 84,2 Mio. EUR (Vj. 79,9 Mio. EUR).",
    );
  });

  it("lists a table of contents once, with its entries counted, and not its page references", () => {
    const snapshot = partsSnapshot(report);
    expect(holdsOf(snapshot, "Ausblick")).toEqual([
      "[field-1|TOC, ro] table of contents: 3 entries; Word rebuilds it",
    ]);
  });

  it("anchors a note where its reference stands, in the offset unit a new note's anchor uses", () => {
    const snapshot = partsSnapshot(report);
    const block = snapshot.blocks.find((b) =>
      b.text.includes("dritten Quartal"),
    )!;
    expect(holdsOf(snapshot, "dritten Quartal")[1]).toBe(
      '[story_footnote-1|footnote 1, own] after "EUR (Vj. 79,9 Mio. EUR)."',
    );
    const story = wordSnapshotParts(snapshot).stories.get("footnote-1")!;
    expect(story).toMatchObject({ access: "own", number: "1" });
    const start = story.anchors![0].start!;
    expect(story.anchors).toEqual([{ block: block.ref, start }]);
    expect(block.text.slice(0, start)).toBe(block.text);
    // Placing a note at that offset puts it where the reference is: right after the same text.
    const root = new DOMParser().parseFromString(
      block.xml,
      "application/xml",
    ).documentElement;
    const nodes = Array.from(root.children);
    const reference = root.getElementsByTagNameNS(W, "footnoteReference")[0];
    const before = wordNoteAnchorText(nodes);
    reference.parentElement!.remove();
    const marker = root.ownerDocument.createElementNS(W, "w:r");
    marker.setAttribute("data-marker", "1");
    placeWordNoteMarker(nodes, start, marker);
    expect(wordNoteAnchorText(nodes)).toBe(before);
    const sibling = marker.previousElementSibling;
    expect(sibling?.textContent?.endsWith("79,9 Mio. EUR).")).toBe(true);
    expect(wordSnapshotParts(snapshot).stories.get("endnote-1")).toMatchObject({
      number: "1",
      anchors: [{ block: expect.any(String), start: 17 }],
    });
  });

  it("describes pictures by size and alt text, and says which show a chart or a table", () => {
    const snapshot = partsSnapshot(report);
    const [chartPicture] = snapshot.blocks
      .map((b) => wordSnapshotParts(snapshot).holds.get(b.ref) ?? [])
      .filter((h) => h[0]?.startsWith("[image-1|chart picture"));
    expect(chartPicture).toEqual([
      '[image-1|chart picture 15.9×7.4 cm, ro] alt: "Säulendiagramm Umsatz je Quartal 2026"; values not readable',
    ]);
    const logo = snapshot.blocks.find((b) =>
      (wordSnapshotParts(snapshot).holds.get(b.ref) ?? [])[0]?.includes(
        "Firmenlogo",
      ),
    )!;
    expect(wordSnapshotParts(snapshot).holds.get(logo.ref)).toEqual([
      '[image-1|picture 4.0×3.0 cm floating, ro] alt: "Firmenlogo"',
    ]);
    const captioned = partsSnapshot({
      body: [
        p(inlinePicture({ name: "Bild 3" })),
        para("Abbildung 2: Umsatz je Region"),
        p(inlinePicture({ descr: "Tabelle der Kennzahlen" })),
        p(inlinePicture({})),
      ].join(""),
    });
    expect([...wordSnapshotParts(captioned).holds.values()]).toEqual([
      [
        "[image-1|chart picture 4.0×3.0 cm, ro] no alt text; values not readable",
      ],
      [
        '[image-1|table picture 4.0×3.0 cm, ro] alt: "Tabelle der Kennzahlen"; values not readable',
      ],
      ["[image-1|picture 4.0×3.0 cm, ro] no alt text"],
    ]);
  });

  it("reads a native chart's saved values, a text box's text, and names SmartArt, embedded objects and locked controls", () => {
    const snapshot = partsSnapshot(report);
    const all = [...wordSnapshotParts(snapshot).holds.values()].flat();
    expect(all).toContain(
      '[drawing-1|chart column 15.9×7.4 cm, ro] "Umsatz je Quartal": Q1 78.1 · Q2 80.4 · Q3 84.2 (series "Umsatz")',
    );
    expect(all).toContain(
      "[drawing-1|text box, ro] Kernaussage: die Auslastung bleibt hoch.",
    );
    expect(all).toContain("[drawing-1|SmartArt, ro] text not readable here");
    expect(all).toContain(
      "[object-1|embedded object Excel.Sheet.12, ro] content not readable",
    );
    expect(all).toContain(
      '[control-1|locked content control "Vertragsnummer", ro] V-2026-0042',
    );
  });

  it("shows a long chart series by its ends and says how many points it has", () => {
    const points = Array.from(
      { length: 20 },
      (_, k) => [`M${k + 1}`, k + 1] as [string, number],
    );
    const snapshot = partsSnapshot({
      body: p(nativeChart({})),
      charts: {
        rIdChart1: { type: "line", series: [{ name: "Menge", points }] },
      },
    });
    expect([...wordSnapshotParts(snapshot).holds.values()][0][0]).toBe(
      '[drawing-1|chart line 15.9×7.4 cm, ro] M1 1 · M2 2 · M3 3 · … · M18 18 · M19 19 · M20 20 · (20 points) (series "Menge")',
    );
  });

  it("numbers parts as the write guard and the native edits do", () => {
    const snapshot = partsSnapshot({
      body: p(
        `${complexField('HYPERLINK "https://example.invalid"', "Link")}${complexField("PAGE", "4")}${inlinePicture({ descr: "Erstes Bild" })}${textBox("Kasten")}${inlinePicture({ descr: "Zweites Bild", name: "Grafik 2" })}${complexField("REF _Ref9 \\h", "3.2")}`,
      ),
    });
    const block = snapshot.blocks[0];
    const holds = wordSnapshotParts(snapshot).holds.get(block.ref)!;
    const root = new DOMParser().parseFromString(
      block.xml,
      "application/xml",
    ).documentElement;
    const fields = inventoryWordNativeStructures(root).filter(
      (o) => o.kind === "field",
    );
    const media = inventoryWordMedia(root, block.ref);
    expect(fields.map((f) => f.target)).toEqual([
      "field-1",
      "field-2",
      "field-3",
    ]);
    expect(holds).toEqual([
      "[field-2|PAGE, ro]",
      "[field-3|REF, ro] 3.2",
      '[image-1|picture 4.0×3.0 cm, ro] alt: "Erstes Bild"',
      "[drawing-1|text box, ro] Kasten",
      '[image-2|picture 4.0×3.0 cm, ro] alt: "Zweites Bild"',
    ]);
    expect(media.map((m) => m.target).sort()).toEqual(
      ["drawing-1", "image-1", "image-2"].sort(),
    );
    const flagged = wordSourceHazards(
      block.xml,
      block.text,
      wordSnapshotBookmarks(snapshot),
    )
      .filter((h) => h.kind === "field-result")
      .map((h) => h.target);
    expect(flagged).toEqual(["field-2", "field-3"]);
  });

  it("cuts a block's phrases at eight and says how many more there are", () => {
    const snapshot = partsSnapshot({
      body: p(
        Array.from({ length: 11 }, (_, k) =>
          complexField(`REF _Ref${k} \\h`, `${k}.1`),
        ).join(run(" und ")),
      ),
    });
    const holds = [...wordSnapshotParts(snapshot).holds.values()][0];
    expect(holds).toHaveLength(WORD_PART_LIMITS.phrasesPerBlock + 1);
    expect(holds.at(-1)).toBe("+3 more: see this block's objects");
  });

  it("gives headers and footers the sections that show them, inherited ones marked, and their own parts", () => {
    const snapshot = partsSnapshot(report);
    const { stories } = wordSnapshotParts(snapshot);
    expect(stories.get("header1")).toEqual({
      access: "own",
      usedBy: ["section-1 default"],
    });
    expect(stories.get("footer1")).toEqual({
      access: "own",
      usedBy: ["section-1 default", "section-2 default (inherited)"],
      holds: ["[field-1|PAGE, ro]"],
    });
    expect(wordHeaderFooterLines(snapshot, 0, snapshot.blocks.length)).toEqual([
      "[story_header1|header section-1, own] Brendholm Logistik GmbH · Quartalsbericht Q3 2026",
      "[story_footer1|footer section-1, own] Seite 3",
      "[story_header2|header section-2, own] Anhang",
    ]);
    // A read of the second section alone gets its own header and the footer it inherits.
    const last = snapshot.blocks.length;
    expect(wordHeaderFooterLines(snapshot, last - 1, last)).toEqual([
      "[story_header2|header section-2, own] Anhang",
      "[story_footer1|footer section-2, own] Seite 3",
    ]);
  });

  it("cuts a long note in a section read's line and says where to read the rest", () => {
    const long = "Die Kühllogistik wurde im Juli übernommen. ".repeat(12);
    const snapshot = partsSnapshot({
      body: p(`${run("Umsatz")}${footnoteRef(2)}`),
      footnotes: { 2: long },
    });
    const [line] = wordNoteLines(snapshot, snapshot.blocks[0].ref);
    expect(
      line.startsWith(
        "[story_footnote-2|footnote 1 at b1, own] Die Kühllogistik",
      ),
    ).toBe(true);
    expect(line).toMatch(/…\[\+\d+ chars; read story_footnote-2\]$/);
    expect(new TextEncoder().encode(line).length).toBeLessThan(
      WORD_PART_LIMITS.noteBytes + 80,
    );
  });

  it.each([
    ["Word for the web", () => onPlatform("OfficeOnline"), "Off"],
    ["Track Changes", () => {}, "TrackAll"],
  ])("keeps every part read-only on %s", (_name, setup, tracking) => {
    setup();
    const snapshot = partsSnapshot(report, tracking);
    expect(wordStoryAccess(snapshot)).toBe("ro");
    const parts = wordSnapshotParts(snapshot);
    expect([...parts.stories.values()].every((s) => s.access === "ro")).toBe(
      true,
    );
    expect(
      [...parts.holds.values()].flat().every((h) => h.includes(", ro]")),
    ).toBe(true);
  });

  it("keeps stories read-only where the deployment turned the import off", () => {
    window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = {
      word_apply: { pc: { whole_document_import: "off" } },
    };
    try {
      expect(wordStoryAccess(partsSnapshot(report))).toBe("ro");
    } finally {
      delete window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
    }
  });

  it("says what a body read leaves out, with a fixed sentence and never document text", () => {
    const body = partsPackageBody();
    const blocked = captureWordAuthoringSnapshot(body, "doc", "Off", false);
    noteWordBodyCapture(blocked, "package-blocked");
    expect(wordSnapshotParts(blocked).note).toBe(
      "Headers and footers are not in this read: Word for the web did not share the whole file.",
    );
    const afterApply = captureWordAuthoringSnapshot(body, "doc", "Off", false);
    noteWordBodyCapture(afterApply, "after-apply");
    expect(wordSnapshotParts(afterApply).note).toBe(
      "Headers and footers are not in this read: it was taken from the body after the last change.",
    );
    // Body reads list no stories and keep every part read-only; a note's text comes along.
    const parts = wordSnapshotParts(afterApply);
    expect(parts.stories.size).toBe(0);
    expect([...parts.holds.values()].flat()).toContain(
      '[story_footnote-1|footnote 1, ro] after "Umsatz"; note: Ohne die Kühllogistik.',
    );
    const withoutNotes = captureWordAuthoringSnapshot(
      body.replace(
        /<pkg:part pkg:name="\/word\/footnotes\.xml".*?<\/pkg:part>/,
        "",
      ),
      "doc",
      "Off",
      false,
    );
    expect(wordSnapshotParts(withoutNotes).note).toBe(
      "Headers, footers and notes are not in this read: only the document body was read.",
    );
  });

  it("leaves a note instead of failing the read when the parts cannot be listed", () => {
    const snapshot = partsSnapshot(report);
    const broken = {
      ...snapshot,
      blocks: null,
    } as unknown as WordAuthoringSnapshot;
    expect(wordSnapshotParts(broken)).toMatchObject({
      note: "Notes, fields, pictures, headers and footers could not be listed for this copy.",
      holds: new Map(),
    });
  });

  it("cuts text at a word with a marker that counts what was cut", () => {
    expect(wordCutText("kurz", 10)).toBe("kurz");
    expect(wordCutText("eins zwei drei vier fünf", 14)).toBe(
      "eins zwei …[+15 chars]",
    );
    expect(wordCutText("eins zwei drei vier", 9, "story_footnote-1")).toBe(
      "eins zwei …[+10 chars; read story_footnote-1]",
    );
  });
});

function partsPackageBody(): string {
  return partsPackageXml({
    body: p(`${run("Umsatz")}${footnoteRef(1)}`),
    footnotes: { 1: "Ohne die Kühllogistik." },
  });
}
