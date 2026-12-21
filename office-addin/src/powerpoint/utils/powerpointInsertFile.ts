import { EditablePackage, OOXML, descendants } from "../../utils/officePackage";
import { officeXmlText } from "../../utils/officeXml";
import { bytesSource, openOfficeZip } from "../../utils/officeZipReader";

const CUSTOM_XML = `${OOXML.r}/customXml`;
const LINKING_PART =
  /^ppt\/(?:presentation|(?:slides|slideLayouts|slideMasters|notesSlides|notesMasters|handoutMasters)\/[^/]+)\.xml$/;
const MAX_LINKING_PART_BYTES = 16 * 1024 * 1024;

const relsOf = (part: string) => {
  const slash = part.lastIndexOf("/");
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
};

/**
 * The file as the pane inserts it: without its parts' links to custom XML data (`p:custData`).
 * PowerPoint for Windows refuses `insertSlidesFromBase64` with InvalidArgument when the file's
 * master links a custom XML part, and inserts the same file without the link (16.0.20625, measured
 * 2026-12-18); masters from template and document systems carry such links. The data would not
 * come along anyway: the slides take the deck's design. Tags stay, and so do the custom XML parts
 * themselves, which nothing names any more. Null when no part links one: the file goes in as
 * downloaded.
 */
export async function withoutCustomXmlLinks(
  bytes: Uint8Array,
): Promise<Uint8Array | null> {
  const zip = await openOfficeZip(bytesSource(bytes));
  const candidates: string[] = [];
  for (const { name } of zip.entries()) {
    if (!LINKING_PART.test(name)) continue;
    const text = officeXmlText(await zip.read(name, MAX_LINKING_PART_BYTES));
    if (text.includes("custData")) candidates.push(name);
  }
  if (candidates.length === 0) return null;
  const pkg = await EditablePackage.open(bytes);
  let changed = false;
  for (const part of candidates) {
    const doc = await pkg.xml(part);
    const links = descendants(doc, OOXML.p, "custData");
    if (links.length === 0) continue;
    const ids = new Set<string>();
    for (const link of links) {
      const id = link.getAttributeNS(OOXML.r, "id");
      if (id) ids.add(id);
      const list = link.parentElement;
      link.remove();
      if (list && list.children.length === 0) list.remove();
    }
    pkg.touch(part);
    changed = true;
    const rels = relsOf(part);
    if (!pkg.has(rels)) continue;
    const relsDoc = await pkg.xml(rels);
    for (const rel of descendants(relsDoc, OOXML.rels, "Relationship"))
      if (
        ids.has(rel.getAttribute("Id") ?? "") &&
        rel.getAttribute("Type") === CUSTOM_XML
      )
        rel.remove();
    pkg.touch(rels);
  }
  return changed ? pkg.save() : null;
}
