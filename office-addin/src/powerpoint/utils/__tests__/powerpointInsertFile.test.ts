import { describe, expect, it } from "vitest";

import {
  DEFAULT_LAYOUTS,
  templateDeckParts,
  withMasterCustomXml,
} from "../../../test/mocks/powerpoint/templateDeck";
import { bytesSource, openOfficeZip } from "../../../utils/officeZipReader";
import { writeOfficeZip } from "../../../utils/officeZipWriter";
import { withoutCustomXmlLinks } from "../powerpointInsertFile";

const MASTER = "ppt/slideMasters/slideMaster1.xml";
const MASTER_RELS = "ppt/slideMasters/_rels/slideMaster1.xml.rels";
const decode = (bytes: Uint8Array | undefined) =>
  new TextDecoder().decode(bytes);

const pack = (parts: Map<string, Uint8Array>) =>
  writeOfficeZip([...parts].map(([name, data]) => ({ name, data })));

const deckParts = () =>
  templateDeckParts({
    layouts: DEFAULT_LAYOUTS,
    photoBytes: 1000,
    slideLayouts: [DEFAULT_LAYOUTS[0].sldLayoutId],
  });

describe("withoutCustomXmlLinks", () => {
  it("drops the master's link to its custom XML and keeps its tags", async () => {
    const parts = withMasterCustomXml(deckParts());
    expect(decode(parts.get(MASTER))).toContain("p:custData ");
    const cleaned = await withoutCustomXmlLinks(await pack(parts));
    expect(cleaned).not.toBeNull();
    const zip = await openOfficeZip(bytesSource(cleaned!));
    const master = decode(await zip.read(MASTER, 1 << 20));
    const rels = decode(await zip.read(MASTER_RELS, 1 << 20));
    expect(master).not.toContain("custData ");
    expect(master).toContain('<p:custDataLst><p:tags r:id="rIdTags"/>');
    expect(rels).not.toContain("rIdMasterXml");
    expect(rels).toContain("rIdTags");
    // Every other part is as it was.
    const before = await openOfficeZip(bytesSource(await pack(parts)));
    for (const { name } of before.entries())
      if (name !== MASTER && name !== MASTER_RELS)
        expect(decode(await zip.read(name, 1 << 22))).toBe(
          decode(await before.read(name, 1 << 22)),
        );
  });

  it("leaves a file without such links as it is", async () => {
    expect(await withoutCustomXmlLinks(await pack(deckParts()))).toBeNull();
  });
});
