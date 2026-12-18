import { describe, expect, it } from "vitest";

import { wordParagraphStyleLooks, wordTableStyleLook } from "../wordStyleLook";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";

const stylesPart = (styles: string, theme = "") =>
  new DOMParser().parseFromString(
    `<root><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160"/></w:pPr></w:pPrDefault></w:docDefaults>${styles}</w:styles>${theme}</root>`,
    "application/xml",
  );

const NORMAL = `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/></w:rPr></w:style>`;
const THEME = `<a:theme xmlns:a="${A}"><a:themeElements><a:fontScheme name="Haus"><a:majorFont><a:latin typeface="Haus Serif"/></a:majorFont><a:minorFont><a:latin typeface="Haus Sans"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
const TABLES = `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/></w:style><w:style w:type="table" w:styleId="Basis"><w:name w:val="Basis"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0"/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="18"/></w:rPr></w:style><w:style w:type="table" w:styleId="Haus"><w:name w:val="Haus"/><w:basedOn w:val="Basis"/><w:rPr><w:color w:val="404040"/></w:rPr></w:style>`;

describe("wordTableStyleLook", () => {
  it("is a cell paragraph's look: defaults, the table style chain, then the default paragraph style", () => {
    expect(
      wordTableStyleLook(stylesPart(NORMAL + TABLES, THEME), "Haus"),
    ).toEqual({
      alignment: "center",
      spacingAfter: 0,
      font: { fontFamily: "Haus Sans", fontSize: 9, color: "404040" },
    });
  });

  it("lets the default paragraph style win where it sets a property too", () => {
    const normal = NORMAL.replace(
      "<w:rPr>",
      '<w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr>',
    );
    expect(
      wordTableStyleLook(stylesPart(normal + TABLES, THEME), "Haus")
        ?.spacingAfter,
    ).toBe(6);
  });

  it("knows only table styles", () => {
    const doc = stylesPart(NORMAL + TABLES);
    expect(wordTableStyleLook(doc, "Normal")).toBeUndefined();
    expect(wordTableStyleLook(doc, "Fehlt")).toBeUndefined();
    expect(wordTableStyleLook(stylesPart(TABLES), "Basis")).toEqual({
      alignment: "center",
      spacingAfter: 0,
      font: { fontSize: 9 },
    });
  });
});

describe("wordParagraphStyleLooks", () => {
  it("still resolves paragraph styles alone, with theme fonts", () => {
    const looks = wordParagraphStyleLooks(stylesPart(NORMAL + TABLES, THEME));
    expect([...looks.keys()]).toEqual(["Normal"]);
    expect(looks.get("Normal")).toEqual({
      spacingAfter: 8,
      font: { fontFamily: "Haus Sans", fontSize: 11 },
    });
  });
});
