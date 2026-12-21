import { EditablePackage, OOXML, descendants } from "../../utils/officePackage";
import { officeXmlText } from "../../utils/officeXml";
import { bytesSource, openOfficeZip } from "../../utils/officeZipReader";

const CUSTOM_XML = `${OOXML.r}/customXml`;
const LINKING_PART =
  /^ppt\/(?:presentation|(?:slides|slideLayouts|slideMasters|notesSlides|notesMasters|handoutMasters)\/[^/]+)\.xml$/;
/** Masters and layouts only: a slide copied in place keeps its own links. */
const DESIGN_PART = /^ppt\/(?:slideLayouts|slideMasters)\/[^/]+\.xml$/;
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
 *
 * `scope: "design"` takes the links of masters and layouts only, for a slide the pane copies in
 * place of itself or next to itself (a round-trip copy, a duplicate): its own links stay with it.
 */
export async function withoutCustomXmlLinks(
  bytes: Uint8Array,
  { scope = "all" }: { scope?: "all" | "design" } = {},
): Promise<Uint8Array | null> {
  const zip = await openOfficeZip(bytesSource(bytes));
  const candidates: string[] = [];
  const linking = scope === "design" ? DESIGN_PART : LINKING_PART;
  for (const { name } of zip.entries()) {
    if (!linking.test(name)) continue;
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
