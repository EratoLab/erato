import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { setPowerPointLimits } from "../../../test/mocks/powerpoint/limits";
import {
  DEFAULT_LAYOUTS,
  MASTER_1,
  MASTER_2,
  SECRET_TEXTS,
  templateDeck,
} from "../../../test/mocks/powerpoint/templateDeck";
import { officeRelativeTarget, parseOfficeXml } from "../../../utils/officeXml";
import { bytesSource, openOfficeZip } from "../../../utils/officeZipReader";
import {
  readPptxLayouts,
  readPptxMasterThemes,
  readPptxSlideList,
} from "../powerpointPackage";
import { buildTemplateFile } from "../powerpointTemplateFile";

import type { PictureShrinker } from "../../../utils/officePictureShrink";

const LIMITS = {
  maxPictureBytes: 256 * 1024,
  maxPicturesBytes: 4096 * 1024,
};

async function build(
  deck: Uint8Array,
  master = String(MASTER_1),
  limits = LIMITS,
  shrink?: PictureShrinker,
) {
  const result = await buildTemplateFile(
    await openOfficeZip(bytesSource(deck)),
    master,
    limits,
    shrink ? { shrink } : {},
  );
  const zip = await openOfficeZip(bytesSource(result.bytes));
  const xml = async (name: string) =>
    parseOfficeXml(new TextDecoder().decode(await zip.read(name, 1 << 24)));
  return { result, zip, xml };
}

/** The copy's custom properties by name. */
async function properties(zip: Awaited<ReturnType<typeof build>>["zip"]) {
  if (!zip.has("docProps/custom.xml")) return {};
  const root = parseOfficeXml(
    new TextDecoder().decode(await zip.read("docProps/custom.xml", 1e6)),
  ).documentElement;
  return Object.fromEntries(
    Array.from(root.getElementsByTagName("property")).map((property) => [
      property.getAttribute("name"),
      property.textContent,
    ]),
  );
}

describe("officeRelativeTarget", () => {
  it("writes targets as PowerPoint does", () => {
    expect(
      officeRelativeTarget(
        "ppt/slideLayouts/slideLayout1.xml",
        "ppt/media/a.png",
      ),
    ).toBe("../media/a.png");
    expect(
      officeRelativeTarget("ppt/presentation.xml", "ppt/presProps.xml"),
    ).toBe("presProps.xml");
    expect(
      officeRelativeTarget(
        "ppt/presentation.xml",
        "ppt/slideMasters/slideMaster1.xml",
      ),
    ).toBe("slideMasters/slideMaster1.xml");
  });
});

describe("buildTemplateFile", () => {
  it("keeps only the chosen master's design parts", async () => {
    const { zip } = await build(await templateDeck());
    expect(
      zip
        .entries()
        .map((entry) => entry.name)
        .sort(),
    ).toEqual(
      [
        "[Content_Types].xml",
        "_rels/.rels",
        "docProps/app.xml",
        "docProps/core.xml",
        "docProps/custom.xml",
        "ppt/presentation.xml",
        "ppt/_rels/presentation.xml.rels",
        "ppt/presProps.xml",
        "ppt/viewProps.xml",
        "ppt/tableStyles.xml",
        "ppt/slideMasters/slideMaster1.xml",
        "ppt/slideMasters/_rels/slideMaster1.xml.rels",
        ...[1, 2, 3, 4, 5].flatMap((n) => [
          `ppt/slideLayouts/slideLayout${n}.xml`,
          `ppt/slideLayouts/_rels/slideLayout${n}.xml.rels`,
        ]),
        "ppt/theme/theme1.xml",
        "ppt/media/image1.png",
        "ppt/media/image2.jpeg",
        "ppt/media/image3.emf",
        "ppt/media/image4.emf",
      ].sort(),
    );
  });

  it("carries no slide text, notes, comments, authors, labels, tags or custom XML", async () => {
    const { zip } = await build(await templateDeck());
    for (const { name } of zip.entries()) {
      const text = new TextDecoder().decode(await zip.read(name, 1 << 24));
      for (const secret of SECRET_TEXTS) expect(text).not.toContain(secret);
      expect(text).not.toMatch(/notesMaster|commentAuthors|customXml|tags\//);
    }
  });

  it("leaves no slide list, fonts, shows or sections in the presentation part, and one master", async () => {
    const { xml } = await build(await templateDeck());
    const root = (await xml("ppt/presentation.xml")).documentElement;
    expect(Array.from(root.children).map((el) => el.localName)).toEqual([
      "sldMasterIdLst",
      "sldSz",
      "notesSz",
      "defaultTextStyle",
      "extLst",
    ]);
    expect(
      Array.from(root.getElementsByTagName("p:sldMasterId")).map((el) =>
        el.getAttribute("id"),
      ),
    ).toEqual([String(MASTER_1)]);
    expect(root.getElementsByTagName("p:ext")).toHaveLength(1);
    expect(root.getElementsByTagName("p:ext")[0].getAttribute("uri")).toBe(
      "{EFAFB233-063F-42B5-8137-9DF3F51BA10A}",
    );
    expect(root.hasAttribute("embedTrueTypeFonts")).toBe(false);
  });

  it("keeps the layouts' part names and sldLayoutIds, so the pane's reader reads the copy like the deck", async () => {
    const deck = await templateDeck();
    const { result, zip } = await build(deck);
    const ids = result.layouts.map((layout) => layout.sldLayoutId);
    expect(result.layouts.map((layout) => layout.part)).toEqual(
      [1, 2, 3, 4, 5].map((n) => `ppt/slideLayouts/slideLayout${n}.xml`),
    );
    const before = await readPptxLayouts(
      await openOfficeZip(bytesSource(deck)),
      ids,
    );
    const after = await readPptxLayouts(zip, ids);
    expect([...after.layouts.keys()]).toEqual([...before.layouts.keys()]);
    expect([...after.layouts.values()].map((layout) => layout.name)).toEqual([
      "Title Slide",
      "Title and Content",
      "Section Header",
      "Two Content",
      "Closing",
    ]);
    expect(after.slideSize).toEqual(before.slideSize);
    expect(await readPptxSlideList(zip)).toEqual([]);
    const [theme] = await readPptxMasterThemes(zip);
    expect(theme.theme?.name).toBe("Fictive Nordwind");
    expect(result.layouts[1].twin).toEqual({
      name: "Title and Content",
      type: "obj",
      placeholders: [
        { type: "title", idx: 0 },
        { type: "obj", idx: 1 },
        { type: "ftr", idx: 11 },
        { type: "sldNum", idx: 12 },
      ],
    });
  });

  it("declares the footer most slides on the master carry, and leaves the copy's footers their own text", async () => {
    const { result, zip, xml } = await build(await templateDeck());
    expect(result.footer).toBe("Fictive board · Q3");
    expect(await properties(zip)).toEqual({
      "deck.footer": "Fictive board · Q3",
    });
    // The design tools take a layout's own footer text for a sample, never for the deck's footer.
    for (const part of [
      "ppt/slideMasters/slideMaster1.xml",
      "ppt/slideLayouts/slideLayout2.xml",
    ]) {
      const text = new XMLSerializer().serializeToString(await xml(part));
      expect(text).toContain("Presentation title");
      expect(text).not.toContain("Fictive board · Q3");
    }
  });

  describe("where the deck's Header & Footer settings hide the footer its slides carry", () => {
    const hfOf = async (
      xml: Awaited<ReturnType<typeof build>>["xml"],
      part: string,
    ) => {
      const hf = (await xml(part)).getElementsByTagName("p:hf")[0];
      return hf
        ? Object.fromEntries(
            Array.from(hf.attributes).map((a) => [a.name, a.value]),
          )
        : null;
    };
    const HIDING_MASTER = '<p:hf hdr="0" ftr="0" dt="0"/>';

    it("shows the footer placeholder in the copy's layouts, so new slides carry the declared footer", async () => {
      const { result, zip, xml } = await build(
        await templateDeck({ masterHf: HIDING_MASTER }),
      );
      expect(result.footer).toBe("Fictive board · Q3");
      expect(await properties(zip)).toEqual({
        "deck.footer": "Fictive board · Q3",
      });
      // The content layout the slides are on takes the master's settings with the footer on.
      expect(await hfOf(xml, "ppt/slideLayouts/slideLayout2.xml")).toEqual({
        hdr: "0",
        dt: "0",
      });
      // The title layout has no visible slide, and new title slides stay as the deck has them.
      expect(await hfOf(xml, "ppt/slideLayouts/slideLayout1.xml")).toBeNull();
      expect(await hfOf(xml, "ppt/slideMasters/slideMaster1.xml")).toEqual({
        hdr: "0",
        ftr: "0",
        dt: "0",
      });
      expect(result.masterFooter.footerLayouts).toEqual([
        "ppt/slideLayouts/slideLayout2.xml",
      ]);
      // The pane reads the copy as the design tools do: the content layout shows its footer.
      const layouts = await readPptxLayouts(zip, ["2147483650", "2147483649"]);
      expect(layouts.layouts.get("2147483650")?.shownFooters).toContain(
        "Footer",
      );
      expect(layouts.layouts.get("2147483649")?.shownFooters).not.toContain(
        "Footer",
      );
    });

    it("turns on only the footer of a layout's own settings, and only where its visible slides carry one", async () => {
      const [title, content, ...rest] = DEFAULT_LAYOUTS;
      const { xml } = await build(
        await templateDeck({
          layouts: [
            { ...title, hf: '<p:hf ftr="0"/>' },
            { ...content, hf: '<p:hf sldNum="0" ftr="0"/>' },
            ...rest,
          ],
          footers: [
            "",
            "Fictive board · Q3",
            "Fictive board · Q3",
            "Fictive board · Q3",
          ],
          slideLayouts: [2147483649, 2147483650, 2147483650, 2147483650],
          subtitles: ["Fictive fleet review", null, null, null],
        }),
      );
      expect(await hfOf(xml, "ppt/slideLayouts/slideLayout2.xml")).toEqual({
        sldNum: "0",
      });
      expect(await hfOf(xml, "ppt/slideLayouts/slideLayout1.xml")).toEqual({
        ftr: "0",
      });
    });

    it("leaves the settings as they are where the visible slides declare no footer", async () => {
      for (const deck of [
        { footers: ["", "", " "] },
        { footers: ["Notes", "Notes", ""], hiddenSlides: [0, 1] },
      ]) {
        const { result, xml } = await build(
          await templateDeck({ ...deck, masterHf: HIDING_MASTER }),
        );
        expect(result.footer).toBeNull();
        expect(result.masterFooter.footerLayouts).toEqual([]);
        expect(await hfOf(xml, "ppt/slideLayouts/slideLayout2.xml")).toBeNull();
      }
    });
  });

  it("writes every XML part with one declaration, as hosts that serialize a document's own do", async () => {
    const serializer = XMLSerializer.prototype.serializeToString;
    const spy = vi
      .spyOn(XMLSerializer.prototype, "serializeToString")
      .mockImplementation(function (this: XMLSerializer, node: Node) {
        const out = serializer.call(this, node);
        return node.nodeType === Node.DOCUMENT_NODE
          ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${out}`
          : out;
      });
    onTestFinished(() => spy.mockRestore());
    const { zip } = await build(await templateDeck());
    for (const { name } of zip.entries()) {
      if (!/\.(xml|rels)$/.test(name)) continue;
      const text = new TextDecoder().decode(await zip.read(name, 1 << 24));
      expect(text.match(/<\?xml/g), name).toHaveLength(1);
      expect(() => parseOfficeXml(text), name).not.toThrow();
    }
  });

  it("declares no footer where the slides carry none or no footer placeholder, the most common holds a field, or it is too long", async () => {
    const declaresNone = async (deck: Uint8Array) => {
      const { result, zip } = await build(deck);
      expect(result.footer).toBeNull();
      expect(zip.has("docProps/custom.xml")).toBe(false);
    };
    await declaresNone(await templateDeck({ footers: [null, " ", null] }));
    await declaresNone(await templateDeck({ footers: [null] }));
    await declaresNone(
      await templateDeck({
        footers: ["12/4/2026", "12/4/2026", "12/4/2026"],
        fieldFooters: [0, 1, 2],
      }),
    );
    onTestFinished(setPowerPointLimits({ characters_per_footer: 10 }));
    await declaresNone(await templateDeck());
  });

  it("replaces pictures above the size limit with a plain fill of the same format and name", async () => {
    const { result, zip } = await build(await templateDeck());
    expect(result.mediaReplaced).toEqual([
      { part: "ppt/media/image2.jpeg", bytes: 600 * 1024 },
    ]);
    const photo = await zip.read("ppt/media/image2.jpeg", 1e6);
    expect(photo.length).toBeLessThan(1024);
    expect([...photo.slice(0, 2)]).toEqual([0xff, 0xd8]);
    expect((await zip.read("ppt/media/image1.png", 1e6)).length).toBe(
      8 * 1024 + 8,
    );
  });

  it("keeps a picture above the size limit as a smaller copy where it can be redrawn", async () => {
    const calls: [number, string, number][] = [];
    const smaller = new Uint8Array(20 * 1024).fill(7);
    const { result, zip } = await build(
      await templateDeck(),
      String(MASTER_1),
      LIMITS,
      async (bytes, extension, maxBytes) => {
        calls.push([bytes.length, extension, maxBytes]);
        return smaller;
      },
    );
    expect(calls).toEqual([[600 * 1024, "jpeg", LIMITS.maxPictureBytes]]);
    expect(result.mediaReplaced).toEqual([]);
    expect([...(await zip.read("ppt/media/image2.jpeg", 1e6))]).toEqual([
      ...smaller,
    ]);
  });

  it("falls back to the plain fill where the smaller copy does not fit the limits", async () => {
    const tooBig = await build(
      await templateDeck(),
      String(MASTER_1),
      LIMITS,
      async () => new Uint8Array(LIMITS.maxPictureBytes + 1),
    );
    expect(tooBig.result.mediaReplaced.map((item) => item.part)).toEqual([
      "ppt/media/image2.jpeg",
    ]);
    const overTotal = await build(
      await templateDeck(),
      String(MASTER_1),
      { maxPictureBytes: 100 * 1024, maxPicturesBytes: 60 * 1024 },
      async () => new Uint8Array(90 * 1024),
    );
    expect(overTotal.result.mediaReplaced.map((item) => item.part)).toEqual([
      "ppt/media/image2.jpeg",
    ]);
  });

  it("renames a large picture without a plain-fill constant to PNG and rewrites its relationships", async () => {
    const { result, zip } = await build(
      await templateDeck({ emfBytes: 300 * 1024 }),
    );
    expect(result.mediaReplaced.map((item) => item.part)).toEqual([
      "ppt/media/image2.jpeg",
      "ppt/media/image3.emf",
    ]);
    expect(zip.has("ppt/media/image3.emf")).toBe(false);
    expect(zip.has("ppt/media/image3.png")).toBe(true);
    const rels = new TextDecoder().decode(
      await zip.read("ppt/slideLayouts/_rels/slideLayout2.xml.rels", 1e6),
    );
    expect(rels).toContain('Target="../media/image3.png"');
    const types = new TextDecoder().decode(
      await zip.read("[Content_Types].xml", 1e6),
    );
    expect(types).toContain('Extension="png"');
  });

  it("replaces the largest pictures first while the kept ones exceed the total", async () => {
    const { result } = await build(await templateDeck(), String(MASTER_1), {
      maxPictureBytes: 1024 * 1024,
      maxPicturesBytes: 60 * 1024,
    });
    expect(result.mediaReplaced.map((item) => item.part)).toEqual([
      "ppt/media/image2.jpeg",
    ]);
    const tighter = await build(await templateDeck(), String(MASTER_1), {
      maxPictureBytes: 1024 * 1024,
      maxPicturesBytes: 20 * 1024,
    });
    expect(tighter.result.mediaReplaced.map((item) => item.part)).toEqual([
      "ppt/media/image2.jpeg",
      "ppt/media/image3.emf",
    ]);
  });

  it("turns an embedded object into its picture and drops tags, links to slides and the object's parts", async () => {
    const { zip, xml } = await build(await templateDeck());
    const master = (await xml("ppt/slideMasters/slideMaster1.xml"))
      .documentElement;
    expect(master.getElementsByTagName("p:oleObj")).toHaveLength(0);
    expect(master.getElementsByTagName("mc:AlternateContent")).toHaveLength(0);
    expect(master.getElementsByTagName("p:custDataLst")).toHaveLength(0);
    const object = Array.from(master.getElementsByTagName("p:pic")).find(
      (pic) =>
        pic.getElementsByTagName("p:cNvPr")[0].getAttribute("name") ===
        "Object 8",
    );
    expect(object?.getElementsByTagName("a:off")[0].getAttribute("x")).toBe(
      String(20 * 12700),
    );
    const links = Array.from(master.getElementsByTagName("a:hlinkClick"));
    expect(links).toHaveLength(1);
    const rels = new TextDecoder().decode(
      await zip.read("ppt/slideMasters/_rels/slideMaster1.xml.rels", 1e6),
    );
    expect(rels).toContain("https://example.org/");
    expect(rels).not.toMatch(/oleObject|vmlDrawing|tags|slides\//);
    for (const id of Array.from(master.getElementsByTagName("*")).flatMap(
      (el) =>
        Array.from(el.attributes)
          .filter((a) => a.prefix === "r")
          .map((a) => a.value),
    ))
      expect(rels).toContain(`Id="${id}"`);
  });

  it("counts no hidden example slide or sample text, and names those texts for the design tools", async () => {
    const { result, zip, xml } = await build(
      await templateDeck({
        footers: [
          "Presentation title",
          "Notes",
          "Presentation\ntitle",
          "Notes",
          "",
        ],
        hiddenSlides: [0, 1, 2, 3],
        slideLayouts: [
          2147483650, 2147483650, 2147483650, 2147483650, 2147483649,
        ],
        subtitles: [null, null, null, null, ""],
        titles: ["", "", "", "", ""],
      }),
    );
    expect(result.masterFooter).toMatchObject({
      decision: { kind: "none" },
      footer: { text: null, source: "none" },
      hidden: ["256", "257", "258", "259"],
    });
    expect(result.footer).toBeNull();
    expect(await properties(zip)).toEqual({
      "deck.footer.hidden": "Presentation title\nNotes",
    });
    expect(
      new XMLSerializer().serializeToString(
        await xml("ppt/slideLayouts/slideLayout2.xml"),
      ),
    ).not.toContain("Notes");
  });

  it("takes the title slide's subtitle for the deck's footer where the visible slides do not tell, and leaves it undeclared", async () => {
    const { result, zip, xml } = await build(
      await templateDeck({
        footers: ["", "Notes"],
        hiddenSlides: [1],
        slideLayouts: [2147483649, 2147483650],
        subtitles: ["  Fictive fleet review\nQ3 board", null],
      }),
    );
    expect(result.masterFooter.footer).toEqual({
      text: "Fictive fleet review",
      source: "title slide",
    });
    expect(result.footer).toBeNull();
    expect(await properties(zip)).toEqual({ "deck.footer.hidden": "Notes" });
    expect(
      new XMLSerializer().serializeToString(
        await xml("ppt/slideLayouts/slideLayout2.xml"),
      ),
    ).toContain("Presentation title");
  });

  it("builds the second master alone when asked", async () => {
    const { result, zip } = await build(await templateDeck(), String(MASTER_2));
    expect(result.master.part).toBe("ppt/slideMasters/slideMaster2.xml");
    expect(result.layouts.map((layout) => layout.name)).toEqual([
      "Aurora Title",
      "Aurora Content",
    ]);
    expect(zip.has("ppt/slideMasters/slideMaster1.xml")).toBe(false);
    expect(zip.has("ppt/theme/theme2.xml")).toBe(true);
    expect(zip.has("ppt/theme/theme1.xml")).toBe(false);
    expect(result.footer).toBeNull();
  });

  it("gives the same bytes for the same deck", async () => {
    const deck = await templateDeck();
    const a = await build(deck);
    const b = await build(deck);
    expect([...a.result.bytes]).toEqual([...b.result.bytes]);
  });

  it("refuses a master the file does not have", async () => {
    await expect(build(await templateDeck(), "999")).rejects.toThrow(
      /not in the presentation file/,
    );
  });

  it("builds from a template PowerPoint saved, with its layouts and no slides", async () => {
    const potx = new Uint8Array(
      readFileSync(
        path.join(
          __dirname,
          "../../../test/fixtures/powerpoint/nordwind-master.potx",
        ),
      ),
    );
    const source = await openOfficeZip(bytesSource(potx));
    const presentation = new TextDecoder().decode(
      await source.read("ppt/presentation.xml", 1e6),
    );
    const masterId = /<p:sldMasterId id="(\d+)"/.exec(presentation)![1];
    const { result, zip, xml } = await build(potx, masterId);
    expect(result.layouts.length).toBeGreaterThan(5);
    expect(await readPptxSlideList(zip)).toEqual([]);
    const types = new TextDecoder().decode(
      await zip.read("[Content_Types].xml", 1e6),
    );
    expect(types).toContain("presentationml.presentation.main+xml");
    expect(types).not.toContain("template.main+xml");
    expect(zip.has("docProps/thumbnail.jpeg")).toBe(false);
    const core = new XMLSerializer().serializeToString(
      await xml("docProps/core.xml"),
    );
    expect(core).not.toContain("Fictive Design");
    // The design interpreter's tests take this file as `template-file.pptx`.
    const out = process.env.ERATO_TEMPLATE_FILE_OUT;
    if (out) {
      mkdirSync(out, { recursive: true });
      writeFileSync(path.join(out, "template-file.pptx"), result.bytes);
      writeFileSync(
        path.join(out, "template-deck-copy.pptx"),
        (await build(await templateDeck())).result.bytes,
      );
    }
  });
});
