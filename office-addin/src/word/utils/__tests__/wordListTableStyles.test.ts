import {
  validateWordDocumentPlan,
  wordDocumentListStyle,
  wordDocumentTableStyle,
  wordPlainTextBlocks,
} from "@erato/frontend/word-review";
import { afterEach, describe, expect, it, vi } from "vitest";

import GOLDEN from "../../../test/fixtures/word-list-styles/compile-without-list-styles.json";
import {
  packageXml,
  paragraph,
  readySnapshot,
  W,
} from "../../../test/mocks/word/authoringFixtures";
import {
  listParagraph,
  PLAIN_LIST_NUMBERING,
  PLAIN_LIST_STYLES,
  styledPackageXml,
} from "../../../test/mocks/word/listStyleFixtures";
import {
  wordReadableStyles,
  wordStyleNamesBytes,
} from "../wordAuthoringReadData";
import {
  captureWordAuthoringSnapshot,
  compileWordDocumentPlan,
  verifyWordPlanOutput,
  verifyWordPlanWrite,
} from "../wordDocumentXml";

import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
  WordPlanBlock,
} from "@erato/frontend/word-review";

const item = (
  id: string,
  list: string,
  ordered: boolean,
  level: number,
  text: string,
  styleRef?: string,
): WordPlanBlock => ({
  id,
  type: "list-item",
  list,
  ordered,
  level,
  text,
  ...(styleRef ? { styleRef } : {}),
});

const insertPlan = (
  snapshot: WordAuthoringSnapshot,
  blocks: WordPlanBlock[],
): WordDocumentPlan => ({
  version: 1,
  snapshot: snapshot.token,
  readToken: "read-proof",
  scope: "body",
  entries: [
    { kind: "keep", source: snapshot.blocks.map((b) => b.ref) },
    { kind: "insert", blocks },
  ],
  deleted: [],
});

const parse = (xml: string) =>
  new DOMParser().parseFromString(xml, "application/xml");
const elements = (node: Document | Element, name: string) =>
  Array.from(node.getElementsByTagNameNS(W, name));
const val = (node: Element | undefined, name = "val") =>
  node?.getAttributeNS(W, name) ?? "";
/** The style and numbering of each new paragraph, in order. */
const listProperties = (xml: string, from = 0) =>
  elements(parse(xml), "p")
    .slice(from)
    .filter((p) => elements(p, "numPr").length)
    .map((p) => ({
      style: val(elements(p, "pStyle")[0]),
      level: val(elements(p, "ilvl")[0]),
      numId: val(elements(p, "numId")[0]),
    }));
const numDefinition = (xml: string, numId: string) =>
  elements(parse(xml), "num").find((n) => val(n, "numId") === numId);

/** Word's own pattern: each List Bullet / List Number style has a one-level list at level 0. */
const WORD_LIST_STYLES = `<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="20"/></w:numPr><w:contextualSpacing/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="ListBullet2"><w:name w:val="List Bullet 2"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="21"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="ListNumber"><w:name w:val="List Number"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="22"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/></w:style>`;
const oneLevel = (id: string, format: string, text: string, style: string) =>
  `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:pStyle w:val="${style}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`;
const WORD_LIST_NUMBERING = `${oneLevel("7", "bullet", "▪", "ListBullet")}${oneLevel("8", "bullet", "–", "ListBullet2")}${oneLevel("9", "decimal", "%1)", "ListNumber")}<w:num w:numId="20"><w:abstractNumId w:val="7"/></w:num><w:num w:numId="21"><w:abstractNumId w:val="8"/></w:num><w:num w:numId="22"><w:abstractNumId w:val="9"/></w:num>`;

/** A house template's pattern: the List Bullet and List Number styles share one multilevel list each. */
const HOUSE_LIST_STYLES = `<w:style w:type="paragraph" w:styleId="Aufzaehlung"><w:name w:val="List Bullet,Aufzählung"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="10"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Aufzaehlung2"><w:name w:val="List Bullet 2"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="10"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Nummerierung"><w:name w:val="List Number"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="11"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Nummerierung2"><w:name w:val="List Number 2"/><w:basedOn w:val="Nummerierung"/><w:pPr><w:numPr><w:ilvl w:val="1"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Listenabsatz"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/></w:style>`;
const level = (ilvl: number, format: string, text: string, style: string) =>
  `<w:lvl w:ilvl="${ilvl}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:pStyle w:val="${style}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(ilvl + 1) * 425}" w:hanging="425"/></w:pPr></w:lvl>`;
const HOUSE_LIST_NUMBERING = `<w:abstractNum w:abstractNumId="5"><w:multiLevelType w:val="multilevel"/>${level(0, "bullet", "■", "Aufzaehlung")}${level(1, "bullet", "–", "Aufzaehlung2")}</w:abstractNum><w:abstractNum w:abstractNumId="6"><w:multiLevelType w:val="multilevel"/>${level(0, "decimal", "%1.", "Nummerierung")}${level(1, "lowerLetter", "%2)", "Nummerierung2")}</w:abstractNum><w:num w:numId="10"><w:abstractNumId w:val="5"/></w:num><w:num w:numId="11"><w:abstractNumId w:val="6"/><w:lvlOverride w:ilvl="1"><w:startOverride w:val="3"/><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerRoman"/><w:lvlText w:val="%2."/></w:lvl></w:lvlOverride></w:num>`;

const ROLE_STYLES = `<w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="56"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="1F4E79"/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="berschrift4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:rPr><w:i/></w:rPr></w:style><w:style w:type="paragraph" w:customStyle="1" w:styleId="Fliesstext"><w:name w:val="Fliesstext"/><w:basedOn w:val="Normal"/></w:style>`;
const TABLE_STYLES = `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/></w:style><w:style w:type="table" w:customStyle="1" w:styleId="Hausgitter"><w:name w:val="Hausgitter"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:sz w:val="18"/></w:rPr><w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr></w:style><w:style w:type="table" w:customStyle="1" w:styleId="Streifen"><w:name w:val="Streifen"/><w:basedOn w:val="TableNormal"/></w:style>`;
const table = (style: string) =>
  `<w:tbl><w:tblPr><w:tblStyle w:val="${style}"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>x</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;

afterEach(() => vi.restoreAllMocks());

describe("new lists in a document without List Bullet or List Number styles", () => {
  // The plans the golden file was compiled from, by origin/main before this change.
  const goldenBlocks = (): WordPlanBlock[] => [
    item("a1", "tasks", true, 0, "Erstens"),
    item("a2", "tasks", true, 1, "Unterpunkt"),
    item("a3", "tasks", false, 2, "Tief"),
    item("a4", "tasks", true, 0, "Zweitens"),
    item("a5", "tasks", true, 1, "Wieder eins"),
    item("b1", "points", false, 0, "Punkt", "ListParagraph"),
    item("b2", "points", false, 1, "Unterpunkt"),
    item("c1", "existing-1", false, 0, "Weiter"),
    item("d1", "styled", false, 0, "Eigener Stil", "Punkte"),
  ];
  const goldenPlan = (token: string, blocks: WordPlanBlock[]) => ({
    version: 1 as const,
    snapshot: token,
    readToken: "read-proof",
    scope: "body" as const,
    entries: [
      { kind: "keep" as const, source: ["b1", "b2", "b3"] },
      { kind: "insert" as const, blocks },
    ],
    deleted: [],
  });

  it("compile exactly as before, through plans and the parts route", () => {
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(
      "00000000-0000-4000-8000-000000000000",
    );
    const styled = readySnapshot(
      styledPackageXml({
        body:
          paragraph("Vorher") +
          listParagraph("Alt", "1") +
          paragraph("Nachher"),
        styles: PLAIN_LIST_STYLES,
        numbering: PLAIN_LIST_NUMBERING,
        settings: '<w:defaultTabStop w:val="708"/>',
      }),
    );
    expect(styled.styles.some((s) => s.listRole || s.defaultTable)).toBe(false);
    const text = wordPlainTextBlocks(
      "- Eins\n  1. a\n  2. b\n- Zwei\n  1. c\n\n1. Neu\n2. Liste\n\n| x | y |\n|---|---|\n| 1 | 2 |",
      {
        idPrefix: "r1",
        table: wordDocumentTableStyle(styled),
        listStyle: wordDocumentListStyle(styled),
        replaced: [styled.blocks[1]],
      },
    );
    expect(
      compileWordDocumentPlan(
        goldenPlan(styled.token, [...goldenBlocks(), ...text.blocks]),
        styled,
      ),
    ).toBe(GOLDEN.styled);
    const bare = readySnapshot(
      packageXml(paragraph("A") + paragraph("B") + paragraph("C")),
    );
    expect(
      compileWordDocumentPlan(
        goldenPlan(
          bare.token,
          goldenBlocks().filter(
            (b) => !b.list?.startsWith("existing-") && b.styleRef === undefined,
          ),
        ),
        bare,
      ),
    ).toBe(GOLDEN.bare);
  });
});

describe("new lists take the document's List Bullet and List Number styles", () => {
  const house = () =>
    readySnapshot(
      styledPackageXml({
        body:
          paragraph("Einleitung") +
          listParagraph("Alter Punkt", "11", 0, "Nummerierung"),
        styles: HOUSE_LIST_STYLES,
        numbering: HOUSE_LIST_NUMBERING,
      }),
    );

  it("marks the styles whose numbering makes items of their kind at their level", () => {
    const roles = Object.fromEntries(
      house()
        .styles.filter((s) => s.listRole)
        .map((s) => [s.id, s.listRole]),
    );
    expect(roles).toEqual({
      Aufzaehlung: { ordered: false, level: 0 },
      Aufzaehlung2: { ordered: false, level: 1 },
      Nummerierung: { ordered: true, level: 0 },
      // Its level comes from its own numPr, its list from the style it is based on.
      Nummerierung2: { ordered: true, level: 1 },
    });
  });

  it("writes bullets in the style for their level, on the style's own list", () => {
    const s = house();
    const plan = insertPlan(s, [
      item("n1", "points", false, 0, "Erster Punkt"),
      item("n2", "points", false, 1, "Darunter"),
      item("n3", "points", false, 0, "Zweiter Punkt"),
    ]);
    expect(validateWordDocumentPlan(plan, s)).toBeNull();
    const xml = compileWordDocumentPlan(plan, s);
    expect(listProperties(xml, 2)).toEqual([
      { style: "Aufzaehlung", level: "0", numId: "10" },
      { style: "Aufzaehlung2", level: "1", numId: "10" },
      { style: "Aufzaehlung", level: "0", numId: "10" },
    ]);
    // No list definition of the pane's own.
    expect(elements(parse(xml), "abstractNum")).toHaveLength(2);
    const after = captureWordAuthoringSnapshot(xml, "doc-A", "Off");
    expect(verifyWordPlanOutput(plan, s, after)).toBe(true);
    expect(
      after.blocks
        .slice(2)
        .map((b) => [b.type, b.level, b.ordered, b.styleRef]),
    ).toEqual([
      ["list-item", 0, false, "Aufzaehlung"],
      ["list-item", 1, false, "Aufzaehlung2"],
      ["list-item", 0, false, "Aufzaehlung"],
    ]);
  });

  it("starts each new numbered list at 1 on the style's definition, keeping the instance's formats", () => {
    const s = house();
    const plan = insertPlan(s, [
      item("a1", "first", true, 0, "Eins"),
      item("a2", "first", true, 1, "Eins a"),
      item("a3", "first", true, 0, "Zwei"),
      item("p1", "first-gap", false, 0, "Zwischenpunkt"),
      item("b1", "second", true, 0, "Wieder eins"),
    ]);
    const xml = compileWordDocumentPlan(plan, s);
    const items = listProperties(xml, 2);
    expect(items.map((i) => [i.style, i.level])).toEqual([
      ["Nummerierung", "0"],
      ["Nummerierung2", "1"],
      ["Nummerierung", "0"],
      ["Aufzaehlung", "0"],
      ["Nummerierung", "0"],
    ]);
    // One instance per new list, and the sublevel shares its list's instance; never the
    // document's own list 11, which the kept item counts on.
    const [first, , , , second] = items.map((i) => i.numId);
    expect(new Set([items[0].numId, items[1].numId, items[2].numId])).toEqual(
      new Set([first]),
    );
    expect(first).not.toBe("11");
    expect(second).not.toBe(first);
    for (const numId of [first, second]) {
      const num = numDefinition(xml, numId)!;
      expect(val(elements(num, "abstractNumId")[0])).toBe("6");
      const overrides = elements(num, "lvlOverride");
      expect(
        overrides.map((o) => [
          val(o, "ilvl"),
          val(elements(o, "startOverride")[0]),
          val(elements(o, "numFmt")[0]),
        ]),
      ).toEqual([
        // List 11's own level 1 format stays, without its start; level 0 starts again.
        ["1", "", "lowerRoman"],
        ["0", "1", ""],
      ]);
    }
    expect(
      verifyWordPlanOutput(
        plan,
        s,
        captureWordAuthoringSnapshot(xml, "doc-A", "Off"),
      ),
    ).toBe(true);
  });

  it("verifies a whole-document write of list-styled lists against the package Word returns", () => {
    const ooxml = styledPackageXml({
      body:
        paragraph("Einleitung") +
        listParagraph("Alter Punkt", "11", 0, "Nummerierung"),
      styles: HOUSE_LIST_STYLES,
      numbering: HOUSE_LIST_NUMBERING,
      settings: '<w:defaultTabStop w:val="708"/>',
    });
    const s = captureWordAuthoringSnapshot(ooxml, "doc-A", "Off", true);
    s.blocks.forEach((b) => s.read.add(b.ref));
    s.readToken = "read-proof";
    const plan = insertPlan(s, [
      item("a1", "first", true, 0, "Eins"),
      item("a2", "first", false, 1, "Punkt darunter"),
      item("a3", "first", true, 0, "Zwei"),
    ]);
    const written = compileWordDocumentPlan(plan, s);
    const after = captureWordAuthoringSnapshot(written, "doc-A", "Off", true);
    expect(verifyWordPlanWrite(plan, s, after)).toMatchObject({
      ok: true,
      tier: "strict",
    });
    // A write that lost the list style is no success.
    const lost = written.replaceAll(
      '<w:pStyle w:val="Nummerierung"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="12"/>',
      '<w:pStyle w:val="Normal"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="12"/>',
    );
    expect(lost).not.toBe(written);
    expect(
      verifyWordPlanWrite(
        plan,
        s,
        captureWordAuthoringSnapshot(lost, "doc-A", "Off", true),
      ).ok,
    ).toBe(false);
  });

  it("keeps the generic definition where an item names another style", () => {
    const s = house();
    const plan = insertPlan(s, [
      item("n1", "points", false, 0, "Absatz", "Listenabsatz"),
      item("n2", "points", false, 0, "Noch einer"),
    ]);
    const xml = compileWordDocumentPlan(plan, s);
    const [a, b] = listProperties(xml, 2);
    expect(a.style).toBe("Listenabsatz");
    // The level's first item decided: the generic list, in the document's default style.
    expect(b).toEqual({ style: "Normal", level: "0", numId: a.numId });
    expect(
      val(elements(numDefinition(xml, a.numId)!, "abstractNumId")[0]),
    ).toBe("7");
  });

  it("takes a named list style for its own kind and level only", () => {
    const s = house();
    const plan = insertPlan(s, [
      item("n1", "points", false, 0, "Punkt", "Nummerierung"),
    ]);
    const [only] = listProperties(compileWordDocumentPlan(plan, s), 2);
    // A list style named for another kind still means "the list style": bullets get List Bullet.
    expect(only).toEqual({ style: "Aufzaehlung", level: "0", numId: "10" });
  });

  it("uses Word's one-level list styles at level 0 and the generic definition below", () => {
    const s = readySnapshot(
      styledPackageXml({
        body: paragraph("Einleitung"),
        styles: WORD_LIST_STYLES,
        numbering: WORD_LIST_NUMBERING,
      }),
    );
    // List Bullet 2 numbers at level 0 of its own list, which the capture reads as level 0.
    expect(
      s.styles.filter((x) => x.listRole).map((x) => [x.id, x.listRole]),
    ).toEqual([
      ["ListBullet", { ordered: false, level: 0 }],
      ["ListNumber", { ordered: true, level: 0 }],
    ]);
    const { blocks, issues } = wordPlainTextBlocks(
      "- Abruf\n  1. bis 14 Uhr\n  2. im Portal\n- Lieferung\n  1. frei Haus\n    - verpackt",
      { idPrefix: "r1", listStyle: wordDocumentListStyle(s) },
    );
    expect(issues).toEqual([]);
    expect(blocks.map((b) => b.styleRef)).toEqual([
      "ListBullet",
      undefined,
      undefined,
      "ListBullet",
      undefined,
      undefined,
    ]);
    const plan = insertPlan(s, blocks);
    expect(validateWordDocumentPlan(plan, s)).toBeNull();
    const xml = compileWordDocumentPlan(plan, s);
    const items = listProperties(xml, 1);
    expect(items.map((i) => [i.style, i.level])).toEqual([
      ["ListBullet", "0"],
      ["Normal", "1"],
      ["Normal", "1"],
      ["ListBullet", "0"],
      ["Normal", "1"],
      ["Normal", "2"],
    ]);
    expect(items[0].numId).toBe("20");
    // Each numbered sublist under a List Bullet item starts again at 1.
    expect(items[1].numId).toBe(items[2].numId);
    expect(items[4].numId).not.toBe(items[1].numId);
    const generic = val(
      elements(numDefinition(xml, items[1].numId)!, "abstractNumId")[0],
    );
    const restart = numDefinition(xml, items[4].numId)!;
    expect(val(elements(restart, "abstractNumId")[0])).toBe(generic);
    expect(
      elements(restart, "lvlOverride").map((o) => [
        val(o, "ilvl"),
        val(elements(o, "startOverride")[0]),
      ]),
    ).toEqual([["1", "1"]]);
    // The bullet below the number shares the generic list it continues.
    expect(items[5].numId).toBe(items[4].numId);
    const after = captureWordAuthoringSnapshot(xml, "doc-A", "Off");
    expect(verifyWordPlanOutput(plan, s, after)).toBe(true);
    expect(after.blocks.slice(1).map((b) => [b.level, b.ordered])).toEqual([
      [0, false],
      [1, true],
      [1, true],
      [0, false],
      [1, true],
      [2, false],
    ]);
  });

  it("ignores list styles whose numbering does not make their kind of item", () => {
    const styles = `<w:style w:type="paragraph" w:styleId="ListNumber"><w:name w:val="List Number"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/></w:style><w:style w:type="paragraph" w:styleId="ListBullet2"><w:name w:val="List Bullet 2"/><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="2"/></w:numPr></w:pPr></w:style><w:style w:type="paragraph" w:styleId="ListNumber2"><w:name w:val="List Number 2"/><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="0"/></w:numPr></w:pPr></w:style>`;
    // A bullet List Number, a List Bullet without numbering, a List Bullet 2 whose definition only
    // links a numbering style, and a List Number 2 that switches numbering off.
    const numbering = `<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="2"><w:numStyleLink w:val="Gliederung"/></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>`;
    const s = readySnapshot(
      styledPackageXml({ body: paragraph("A"), styles, numbering }),
    );
    expect(s.styles.some((x) => x.listRole)).toBe(false);
    const plan = insertPlan(s, [
      item("n1", "one", true, 0, "Nummer"),
      item("n2", "two", false, 0, "Punkt"),
      item("n3", "two", false, 1, "Darunter"),
    ]);
    const items = listProperties(compileWordDocumentPlan(plan, s), 1);
    expect(items.map((i) => i.style)).toEqual(["Normal", "Normal", "Normal"]);
  });
});

describe("new tables and the read", () => {
  const styled = (settings?: string, styles = TABLE_STYLES) =>
    readySnapshot(
      styledPackageXml({
        body: paragraph("Vorher") + table("Streifen") + table("Streifen"),
        styles: ROLE_STYLES + HOUSE_LIST_STYLES + styles,
        numbering: HOUSE_LIST_NUMBERING,
        ...(settings === undefined ? {} : { settings }),
      }),
    );

  it("take the default table style before the most used one", () => {
    const s = styled('<w:defaultTableStyle w:val="Hausgitter"/>');
    expect(s.styles.filter((x) => x.defaultTable).map((x) => x.id)).toEqual([
      "Hausgitter",
    ]);
    expect(wordDocumentTableStyle(s)).toEqual({
      styleRef: "Hausgitter",
      headerLook: true,
    });
    // Without a default, the most used style, as before.
    expect(wordDocumentTableStyle(styled())).toEqual({ styleRef: "Streifen" });
  });

  it("take the table style marked default when the settings name none or a missing one", () => {
    const marked = TABLE_STYLES.replace(
      '<w:style w:type="table" w:customStyle="1" w:styleId="Hausgitter">',
      '<w:style w:type="table" w:default="1" w:customStyle="1" w:styleId="Hausgitter">',
    );
    for (const settings of [
      undefined,
      '<w:defaultTableStyle w:val="Fehlt"/>',
      '<w:defaultTableStyle w:val="TableNormal"/>',
    ])
      expect(wordDocumentTableStyle(styled(settings, marked)).styleRef).toBe(
        "Hausgitter",
      );
    // Normal Table, which every document marks default, is never one.
    expect(
      styled('<w:defaultTableStyle w:val="TableNormal"/>').styles.some(
        (x) => x.defaultTable,
      ),
    ).toBe(false);
  });

  it("gives the look of role styles the text does not use yet, and nothing host-only", () => {
    const s = styled('<w:defaultTableStyle w:val="Hausgitter"/>');
    const read = wordReadableStyles(s.styles);
    const looks = Object.fromEntries(
      read.filter((x) => x.look).map((x) => [x.id, x.look]),
    );
    expect(Object.keys(looks).sort()).toEqual([
      "Aufzaehlung",
      "Hausgitter",
      "Normal",
      "Nummerierung",
      "Titel",
      "berschrift1",
    ]);
    expect(looks.berschrift1).toEqual({
      keepNext: true,
      spacingAfter: 8,
      font: {
        fontFamily: "Georgia",
        fontSize: 16,
        color: "1F4E79",
        bold: true,
      },
    });
    // A cell paragraph: the defaults, the table style, then the default paragraph style.
    expect(looks.Hausgitter).toEqual({
      spacingAfter: 0,
      font: { fontFamily: "Georgia", fontSize: 9 },
    });
    for (const style of read)
      expect(Object.keys(style).sort()).toEqual(
        expect.not.arrayContaining([
          "inUse",
          "firstRowLook",
          "role",
          "defaultTable",
          "listRole",
        ]),
      );
    // The names budget is what it was before the role marks.
    const unmarked = s.styles.map(
      ({ role: _r, defaultTable: _d, listRole: _l, ...style }) => style,
    );
    expect(wordStyleNamesBytes(s.styles)).toBe(wordStyleNamesBytes(unmarked));
  });

  it("gives a used style's look as before and leaves others without one", () => {
    const s = styled();
    const read = wordReadableStyles(s.styles);
    expect(read.find((x) => x.id === "Fliesstext")?.look).toBeUndefined();
    expect(read.find((x) => x.id === "berschrift4")?.look).toBeUndefined();
    expect(read.find((x) => x.id === "Streifen")?.look).toBeUndefined();
    expect(read.find((x) => x.id === "Normal")?.look).toEqual({
      spacingAfter: 8,
      font: { fontFamily: "Georgia", fontSize: 11 },
    });
  });
});
