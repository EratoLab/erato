import { describe, expect, it } from "vitest";

import {
  A,
  bytesOf,
  DOC_MAIN,
  fictiveTemplate,
  liveBlank,
  pack,
} from "../../../test/mocks/word/templateFixtures";
import {
  readWordPackage,
  wordContentTypes,
  wordXmlText,
} from "../wordDocumentPackageCodec";
import {
  buildWordTemplateForBlankDocument,
  verifyWordTemplateImport,
  readWordTemplate,
  wordDocumentBlankIssue,
  wordTemplateHash,
  WordTemplateRefusal,
} from "../wordTemplatePackage";

import type { WordDocumentParts } from "../wordDocumentPackageCodec";

const text = (parts: WordDocumentParts, path: string) =>
  wordXmlText(parts.get(path)!);

function refusal(run: () => unknown): WordTemplateRefusal {
  try {
    run();
  } catch (error) {
    if (error instanceof WordTemplateRefusal) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("reading a template", () => {
  it("accepts a .dotx and a .docx", () => {
    expect(
      readWordTemplate(bytesOf(fictiveTemplate())).has("word/styles.xml"),
    ).toBe(true);
    expect(
      readWordTemplate(bytesOf(fictiveTemplate({ mainType: DOC_MAIN }))).size,
    ).toBeGreaterThan(0);
  });

  it("refuses macros, other files and a template without styles", () => {
    expect(
      refusal(() =>
        readWordTemplate(
          bytesOf(
            fictiveTemplate({
              mainType:
                "application/vnd.ms-word.template.macroEnabledTemplate.main+xml",
            }),
          ),
        ),
      ).code,
    ).toBe("template_macros");
    expect(
      refusal(() =>
        readWordTemplate(
          bytesOf(
            fictiveTemplate({
              mainType:
                "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
            }),
          ),
        ),
      ).code,
    ).toBe("template_not_word");
    expect(
      refusal(() =>
        readWordTemplate(bytesOf(fictiveTemplate({ styles: false }))),
      ).code,
    ).toBe("template_not_word");
    expect(
      refusal(() => readWordTemplate(new Uint8Array([1, 2, 3]))).code,
    ).toBe("template_unreadable");
  });
});

describe("a blank open document", () => {
  it("is blank with empty paragraphs and no stories", () => {
    expect(wordDocumentBlankIssue(pack(liveBlank()))).toBeUndefined();
    expect(
      wordDocumentBlankIssue(
        pack(liveBlank({ body: "<w:p/><w:p><w:r><w:t> </w:t></w:r></w:p>" })),
      ),
    ).toBeUndefined();
  });

  it("is not blank with text, a second section, a header or a comment", () => {
    expect(
      wordDocumentBlankIssue(
        pack(liveBlank({ body: "<w:p><w:r><w:t>Draft</w:t></w:r></w:p>" })),
      ),
    ).toBe("text");
    expect(wordDocumentBlankIssue(pack(liveBlank({ body: "<w:tbl/>" })))).toBe(
      "text",
    );
    expect(
      wordDocumentBlankIssue(
        pack(liveBlank({ body: "<w:p><w:pPr><w:sectPr/></w:pPr></w:p>" })),
      ),
    ).toBe("sections");
    expect(
      wordDocumentBlankIssue(
        pack(
          liveBlank({ header: "<w:p><w:r><w:t>Own header</w:t></w:r></w:p>" }),
        ),
      ),
    ).toBe("headers");
    expect(
      wordDocumentBlankIssue(
        pack(liveBlank({ comments: '<w:comment w:id="0"><w:p/></w:comment>' })),
      ),
    ).toBe("comments");
  });
});

describe("building the package for a blank document", () => {
  const build = (template = fictiveTemplate(), live = liveBlank()) =>
    buildWordTemplateForBlankDocument(
      pack(live),
      readWordTemplate(bytesOf(template)),
    );

  it("brings the template's styles, theme, numbering, headers, footers and page setup", () => {
    const result = build();
    const parts = readWordPackage(result.bytes);
    expect(wordContentTypes(parts).get("word/document.xml")).toBe(DOC_MAIN);
    expect(text(parts, "word/styles.xml")).toContain("Fictive Serif");
    expect(text(parts, "word/theme/theme1.xml")).toContain("Fictive Theme");
    expect(parts.has("word/numbering.xml")).toBe(true);
    expect(parts.has("word/header1.xml")).toBe(true);
    expect(parts.has("word/footer1.xml")).toBe(true);
    expect(parts.has("word/media/logo.png")).toBe(true);
    const doc = text(parts, "word/document.xml");
    expect(doc).toContain('w:w="11906"');
    // The header linked from the cover section carries into the last section.
    expect(doc).toMatch(/<w:headerReference w:type="default" r:id="rHdr"\/>/);
    expect(doc).toMatch(/<w:footerReference w:type="default" r:id="rFtr"\/>/);
  });

  it("leaves out the template's text, sample pictures, building blocks, custom XML and properties", () => {
    const result = build();
    const parts = readWordPackage(result.bytes);
    const doc = text(parts, "word/document.xml");
    expect(doc).not.toContain("Sample text");
    expect(doc.match(/<w:p[ />]/g)).toHaveLength(1);
    expect(parts.has("word/media/sample.png")).toBe(false);
    expect(parts.has("word/glossary/document.xml")).toBe(false);
    expect(parts.has("customXml/item1.xml")).toBe(false);
    expect(parts.has("docProps/thumbnail.jpeg")).toBe(false);
    expect(text(parts, "docProps/core.xml")).toContain("Fictive Author");
    expect(result.leftOut).toEqual(
      expect.arrayContaining(["body-text", "building-blocks", "custom-xml"]),
    );
  });

  it("keeps the document's settings and compatibility mode, with the template's odd and even pages", () => {
    const parts = readWordPackage(build().bytes);
    const settings = text(parts, "word/settings.xml");
    expect(settings).toContain('<w:zoom w:percent="100"/>');
    // Word keeps only evenAndOddHeaders of a template's settings (Phase 0 item 15).
    expect(settings).toContain("<w:evenAndOddHeaders/>");
    expect(settings).toContain('<w:defaultTabStop w:val="720"/>');
    expect(settings).not.toContain("defaultTableStyle");
    expect(settings).toContain('w:val="15"');
    expect(settings).not.toContain('w:val="14"');
    // Schema order: defaultTabStop, clickAndTypeStyle, evenAndOddHeaders, compat.
    expect(settings.indexOf("clickAndTypeStyle")).toBeLessThan(
      settings.indexOf("evenAndOddHeaders"),
    );
    expect(settings.indexOf("evenAndOddHeaders")).toBeLessThan(
      settings.indexOf("w:compat"),
    );
  });

  it("summarizes what changes and names the role styles by the template's IDs", () => {
    const result = build();
    expect(result.summary.changedStyles).toEqual(
      expect.arrayContaining(["normal", "heading 1", "title", "list bullet"]),
    );
    expect(result.summary.addedStyles).toBe(4);
    expect(result.summary.theme).toEqual({
      name: "Fictive Theme",
      headings: "Fictive Serif",
      body: "Fictive Sans",
    });
    expect(result.summary.headers).toEqual({
      default: true,
      first: false,
      even: false,
    });
    expect(result.summary.footers).toEqual({
      default: true,
      first: false,
      even: false,
    });
    expect(result.summary.page).toEqual({
      widthCm: 21,
      heightCm: 29.7,
      landscape: false,
      marginsCm: [2.5, 2.5, 2, 2.5],
    });
    expect(result.roleStyles).toEqual({
      body: "Normal",
      title: "Titel",
      heading_1: "berschrift1",
      bullet: "Aufzhlungszeichen",
      table: "TableGrid",
    });
  });

  it("refuses an open document that is not blank", () => {
    expect(
      refusal(() =>
        build(
          fictiveTemplate(),
          liveBlank({ body: "<w:p><w:r><w:t>Draft</w:t></w:r></w:p>" }),
        ),
      ).code,
    ).toBe("document_not_blank");
  });
});

describe("headers and footers from an untrusted template", () => {
  const build = (options: Parameters<typeof fictiveTemplate>[0]) =>
    buildWordTemplateForBlankDocument(
      pack(liveBlank()),
      readWordTemplate(bytesOf(fictiveTemplate(options))),
    );

  it("keeps PAGE split over runs and NUMPAGES", () => {
    const parts = readWordPackage(build({}).bytes);
    expect(text(parts, "word/header1.xml")).toContain("GE \\* MERGEFORMAT");
    expect(text(parts, "word/footer1.xml")).toContain("NUMPAGES");
  });

  it("refuses fields that fetch or run things, also split over runs", () => {
    for (const header of [
      '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> INCLUDE</w:instrText></w:r><w:r><w:instrText>PICTURE "logo.png" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>',
      '<w:p><w:fldSimple w:instr=" LINK Excel.Sheet.12 data.xlsx "/></w:p>',
      '<w:p><w:fldSimple w:instr=" DDEAUTO cmd x "/></w:p>',
      '<w:p><w:fldSimple w:instr=" IF 1 = 1 x "/></w:p>',
      "<w:p><w:r><w:object/></w:r></w:p>",
    ])
      expect(refusal(() => build({ header, headerRels: [] })).code).toBe(
        "template_unsafe",
      );
  });

  it("drops pictures linked to outside files and reports them", () => {
    const result = build({
      header: `<w:p><w:r><w:t>Fictive Ltd</w:t></w:r></w:p><w:p><w:r><w:drawing><a:blip xmlns:a="${A}" r:link="rRemote"/></w:drawing></w:r></w:p>`,
      headerRels: [
        ["rRemote", "image", "https://example.invalid/pixel.png", true],
      ],
    });
    const parts = readWordPackage(result.bytes);
    const header = text(parts, "word/header1.xml");
    expect(header).toContain("Fictive Ltd");
    expect(header).not.toContain("rRemote");
    expect(text(parts, "word/_rels/header1.xml.rels")).not.toContain(
      "example.invalid",
    );
    expect(result.leftOut).toContain("linked-pictures");
  });
});

describe("the template hash", () => {
  it("is stable for the same template and differs for another", () => {
    const one = readWordTemplate(bytesOf(fictiveTemplate()));
    const again = readWordTemplate(bytesOf(fictiveTemplate()));
    const other = readWordTemplate(
      bytesOf(
        fictiveTemplate({
          footer: "<w:p><w:r><w:t>Other footer</w:t></w:r></w:p>",
        }),
      ),
    );
    expect(wordTemplateHash(one)).toBe(wordTemplateHash(again));
    expect(wordTemplateHash(one)).not.toBe(wordTemplateHash(other));
  });
});

describe("checking an import by role", () => {
  const expected = () =>
    readWordPackage(
      buildWordTemplateForBlankDocument(
        pack(liveBlank()),
        readWordTemplate(bytesOf(fictiveTemplate())),
      ).bytes,
    );
  /** The expected package as Word might hold it, edited part by part. */
  const edited = (edit: (path: string, xml: string) => string) => {
    const parts = new Map(expected());
    for (const [path, bytes] of parts)
      if (/\.(xml|rels)$/.test(path))
        parts.set(
          path,
          new TextEncoder().encode(edit(path, wordXmlText(bytes))),
        );
    return parts;
  };

  it("passes the package itself", () => {
    expect(verifyWordTemplateImport(expected(), expected())).toEqual([]);
  });

  it("tolerates Word's own rewrites", () => {
    const actual = edited((path, xml) =>
      path === "word/styles.xml"
        ? // Run defaults kept, and the template's language written into its styles.
          xml
            .replace(/<w:sz w:val="21"\/>/, '<w:sz w:val="22"/>')
            .replaceAll(
              '<w:rFonts w:ascii="Fictive Serif"/>',
              '<w:rFonts w:ascii="Fictive Serif" w:hAnsi="Fictive Serif"/><w:lang w:val="nb-NO"/>',
            )
        : path === "word/document.xml" ||
            path === "word/_rels/document.xml.rels"
          ? // Relationship ids renumbered.
            xml.replaceAll('"rHdr"', '"rId9"').replaceAll('"rFtr"', '"rId10"')
          : path === "word/footer1.xml"
            ? // A field result updated.
              xml.replace("<w:t>2</w:t>", "<w:t>1</w:t>")
            : xml,
    );
    expect(verifyWordTemplateImport(expected(), actual)).toEqual([]);
  });

  it("accepts a numbered style's indent Word dropped as equal to its level's, and repeated tab stops", () => {
    const numbered = (keepIndent: boolean) => (path: string, xml: string) =>
      path === "word/styles.xml"
        ? xml
            .replace(
              '<w:style w:type="paragraph" w:styleId="Aufzhlungszeichen"><w:name w:val="List Bullet"/>',
              `<w:style w:type="paragraph" w:styleId="Aufzhlungszeichen"><w:name w:val="List Bullet"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr>${keepIndent ? '<w:ind w:left="357" w:hanging="357"/>' : ""}</w:pPr>`,
            )
            .replace(
              '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/>',
              '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="center" w:pos="4535"/><w:tab w:val="right" w:pos="9070"/></w:tabs></w:pPr>',
            )
        : path === "word/numbering.xml"
          ? xml.replace(
              '<w:numFmt w:val="bullet"/>',
              '<w:numFmt w:val="bullet"/><w:pPr><w:ind w:left="357" w:hanging="357"/></w:pPr>',
            )
          : xml;
    expect(
      verifyWordTemplateImport(edited(numbered(true)), edited(numbered(false))),
    ).toEqual([]);
    // An indent that differs from the level's is a change.
    const flattened = edited((path, xml) =>
      numbered(false)(path, xml).replace(
        '<w:numPr><w:numId w:val="1"/></w:numPr>',
        '<w:numPr><w:numId w:val="1"/></w:numPr><w:ind w:left="0" w:firstLine="0"/>',
      ),
    );
    expect(verifyWordTemplateImport(edited(numbered(true)), flattened)).toEqual(
      ["style List Bullet: paragraph formatting"],
    );
  });

  it("reports a flattened style, a changed font, a lost header and other theme fonts", () => {
    const actual = edited((path, xml) =>
      path === "word/styles.xml"
        ? xml
            .replace(
              '<w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/>',
              '<w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:pPr><w:ind w:left="0" w:firstLine="0"/></w:pPr>',
            )
            .replace(
              '<w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/><w:rPr><w:rFonts w:ascii="Fictive Serif"/>',
              '<w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/><w:rPr><w:rFonts w:ascii="Calibri"/>',
            )
        : path === "word/document.xml"
          ? xml.replace(/<w:headerReference[^>]*\/>/, "")
          : path === "word/theme/theme1.xml"
            ? xml.replace(
                'typeface="Fictive Serif"',
                'typeface="Calibri Light"',
              )
            : xml,
    );
    expect(verifyWordTemplateImport(expected(), actual)).toEqual([
      "style heading 1: paragraph formatting",
      "style Title: font formatting",
      "theme fonts",
      "header (all pages)",
    ]);
  });
});
