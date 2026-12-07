import {
  officeRelationshipTarget,
  officeXmlText,
  parseOfficeXml,
} from "./officeXml";
import { bytesSource, openOfficeZip } from "./officeZipReader";
import { packZipEntry, writePackedZip } from "./officeZipWriter";

import type { OfficeZip, PackedZipEntry } from "./officeZipReader";

export const OOXML = {
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  c: "http://schemas.openxmlformats.org/drawingml/2006/chart",
  x: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  rels: "http://schemas.openxmlformats.org/package/2006/relationships",
  ct: "http://schemas.openxmlformats.org/package/2006/content-types",
  cx: "http://schemas.microsoft.com/office/drawing/2014/chartex",
  c15: "http://schemas.microsoft.com/office/drawing/2012/chart",
  c16: "http://schemas.microsoft.com/office/drawing/2014/chart",
  xml: "http://www.w3.org/XML/1998/namespace",
} as const;

const REL_BASE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const OOXML_REL = {
  officeDocument: `${REL_BASE}/officeDocument`,
  slide: `${REL_BASE}/slide`,
  slideLayout: `${REL_BASE}/slideLayout`,
  slideMaster: `${REL_BASE}/slideMaster`,
  notesSlide: `${REL_BASE}/notesSlide`,
  notesMaster: `${REL_BASE}/notesMaster`,
  theme: `${REL_BASE}/theme`,
  tags: `${REL_BASE}/tags`,
  chart: `${REL_BASE}/chart`,
  package: `${REL_BASE}/package`,
  oleObject: `${REL_BASE}/oleObject`,
  worksheet: `${REL_BASE}/worksheet`,
  sharedStrings: `${REL_BASE}/sharedStrings`,
  table: `${REL_BASE}/table`,
} as const;

export const OOXML_CONTENT_TYPE = {
  notesSlide:
    "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
  notesMaster:
    "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml",
  theme: "application/vnd.openxmlformats-officedocument.theme+xml",
  tags: "application/vnd.openxmlformats-officedocument.presentationml.tags+xml",
} as const;

const MAX_XML_PART_BYTES = 16 * 1024 * 1024;
const MAX_PART_BYTES = 64 * 1024 * 1024;
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

export const children = (
  el: Element | null | undefined,
  ns?: string,
  name?: string,
): Element[] =>
  el
    ? Array.from(el.children).filter(
        (node) =>
          (ns === undefined || node.namespaceURI === ns) &&
          (name === undefined || node.localName === name),
      )
    : [];

export const child = (
  el: Element | null | undefined,
  ns: string,
  name: string,
): Element | null => children(el, ns, name)[0] ?? null;

export const path = (
  el: Element | null | undefined,
  ...steps: [string, string][]
): Element | null =>
  steps.reduce<Element | null>(
    (at, [ns, name]) => child(at, ns, name),
    el ?? null,
  );

export const descendants = (
  el: Element | Document | null | undefined,
  ns: string,
  name: string,
): Element[] => (el ? Array.from(el.getElementsByTagNameNS(ns, name)) : []);

/** A new element in `ns`, with the prefix the document's root already uses for it. */
export function element(
  doc: Document,
  ns: string,
  name: string,
  attributes: Record<string, string> = {},
  ...content: (Node | string)[]
): Element {
  const prefix = doc.documentElement.lookupPrefix(ns);
  const el = doc.createElementNS(ns, prefix ? `${prefix}:${name}` : name);
  for (const [key, value] of Object.entries(attributes)) {
    if (key.startsWith("r:")) el.setAttributeNS(OOXML.r, key, value);
    else el.setAttribute(key, value);
  }
  for (const item of content)
    el.appendChild(typeof item === "string" ? doc.createTextNode(item) : item);
  return el;
}

/** Puts `el` into `parent` before its first child named in `before`, else last. */
export function insertChild(
  parent: Element,
  el: Element,
  before: readonly string[],
): Element {
  const next = children(parent).find((item) => before.includes(item.localName));
  parent.insertBefore(el, next ?? null);
  return el;
}

export function serializeXml(doc: Document): Uint8Array {
  const text = new XMLSerializer().serializeToString(doc);
  return new TextEncoder().encode(
    text.startsWith("<?xml") ? text : XML_HEAD + text,
  );
}

export interface PackageRelationship {
  id: string;
  type: string;
  /** The part's name for internal targets; the target as written for external ones. */
  target: string;
  external: boolean;
}

const relationshipsPart = (owner: string) => {
  if (owner === "") return "_rels/.rels";
  const slash = owner.lastIndexOf("/");
  return `${owner.slice(0, slash + 1)}_rels/${owner.slice(slash + 1)}.rels`;
};

function relativeTarget(owner: string, target: string): string {
  const from = owner.split("/").slice(0, -1);
  const to = target.split("/");
  let common = 0;
  while (
    common < from.length &&
    common < to.length - 1 &&
    from[common] === to[common]
  )
    common++;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}

/**
 * An Office package opened for editing. Parts are unpacked when read; on save, parts nobody wrote
 * are copied as stored, so a slide with large pictures costs a copy, not a second compression.
 */
export class EditablePackage {
  private readonly docs = new Map<string, Document>();
  private readonly dirty = new Set<string>();
  private readonly added = new Map<string, Uint8Array>();
  private readonly order: string[];

  private constructor(private readonly zip: OfficeZip) {
    this.order = zip.entries().map((entry) => entry.name);
  }

  static async open(bytes: Uint8Array): Promise<EditablePackage> {
    return new EditablePackage(await openOfficeZip(bytesSource(bytes)));
  }

  has(name: string): boolean {
    return this.zip.has(name) || this.added.has(name) || this.docs.has(name);
  }

  async bytes(name: string, maxBytes = MAX_PART_BYTES): Promise<Uint8Array> {
    const added = this.added.get(name);
    if (added) return added;
    const doc = this.docs.get(name);
    if (doc && this.dirty.has(name)) return serializeXml(doc);
    return this.zip.read(name, maxBytes);
  }

  async xml(name: string): Promise<Document> {
    let doc = this.docs.get(name);
    if (!doc) {
      doc = parseOfficeXml(
        officeXmlText(await this.bytes(name, MAX_XML_PART_BYTES)),
      );
      this.docs.set(name, doc);
    }
    return doc;
  }

  /** Marks a part read through `xml` as changed. */
  touch(name: string) {
    this.dirty.add(name);
  }

  putXml(name: string, doc: Document) {
    this.docs.set(name, doc);
    this.dirty.add(name);
    this.added.delete(name);
    if (!this.order.includes(name)) this.order.push(name);
  }

  putBytes(name: string, data: Uint8Array) {
    this.added.set(name, data);
    this.docs.delete(name);
    this.dirty.delete(name);
    if (!this.order.includes(name)) this.order.push(name);
  }

  /** `dir/base{n}.ext` with the lowest n no part has. */
  freeName(dir: string, base: string, ext: string): string {
    for (let n = 1; ; n++) {
      const name = `${dir}/${base}${n}.${ext}`;
      if (!this.has(name)) return name;
    }
  }

  async relationships(owner: string): Promise<PackageRelationship[]> {
    const part = relationshipsPart(owner);
    if (!this.has(part)) return [];
    const root = (await this.xml(part)).documentElement;
    return children(root, OOXML.rels, "Relationship").map((rel) => {
      const external = rel.getAttribute("TargetMode") === "External";
      const target = rel.getAttribute("Target") ?? "";
      return {
        id: rel.getAttribute("Id") ?? "",
        type: rel.getAttribute("Type") ?? "",
        target: external ? target : officeRelationshipTarget(owner, target),
        external,
      };
    });
  }

  async relationship(owner: string, id: string) {
    if (!id) return undefined;
    return (await this.relationships(owner)).find((rel) => rel.id === id);
  }

  async relationshipOfType(owner: string, type: string) {
    return (await this.relationships(owner)).find(
      (rel) => rel.type === type && !rel.external,
    );
  }

  /** Gives `to` the relationships of `from`; relative targets stay right only within one folder. */
  async copyRelationships(from: string, to: string) {
    const source = relationshipsPart(from);
    if (this.has(source))
      this.putBytes(relationshipsPart(to), await this.bytes(source));
  }

  /** Adds an internal relationship from `owner` and returns its id. */
  async addRelationship(
    owner: string,
    type: string,
    target: string,
  ): Promise<string> {
    const part = relationshipsPart(owner);
    if (!this.has(part))
      this.putXml(
        part,
        parseOfficeXml(`<Relationships xmlns="${OOXML.rels}"></Relationships>`),
      );
    const doc = await this.xml(part);
    const used = new Set(
      children(doc.documentElement, OOXML.rels, "Relationship").map((rel) =>
        rel.getAttribute("Id"),
      ),
    );
    let n = used.size + 1;
    while (used.has(`rId${n}`)) n++;
    const rel = doc.createElementNS(OOXML.rels, "Relationship");
    rel.setAttribute("Id", `rId${n}`);
    rel.setAttribute("Type", type);
    rel.setAttribute("Target", relativeTarget(owner, target));
    doc.documentElement.appendChild(rel);
    this.touch(part);
    return `rId${n}`;
  }

  async contentType(name: string): Promise<string | null> {
    const root = (await this.xml("[Content_Types].xml")).documentElement;
    const override = children(root, OOXML.ct, "Override").find(
      (el) => el.getAttribute("PartName") === `/${name}`,
    );
    if (override) return override.getAttribute("ContentType");
    const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    return (
      children(root, OOXML.ct, "Default")
        .find((el) => el.getAttribute("Extension")?.toLowerCase() === ext)
        ?.getAttribute("ContentType") ?? null
    );
  }

  async setContentType(name: string, type: string) {
    const doc = await this.xml("[Content_Types].xml");
    const root = doc.documentElement;
    let override = children(root, OOXML.ct, "Override").find(
      (el) => el.getAttribute("PartName") === `/${name}`,
    );
    if (!override) {
      override = doc.createElementNS(OOXML.ct, "Override");
      override.setAttribute("PartName", `/${name}`);
      root.appendChild(override);
    }
    override.setAttribute("ContentType", type);
    this.touch("[Content_Types].xml");
  }

  /** Parts reachable from the package root that are missing, or present without a content type. */
  async structuralProblems(): Promise<string[]> {
    const problems: string[] = [];
    const seen = new Set<string>();
    const visit = async (owner: string) => {
      for (const rel of await this.relationships(owner)) {
        if (rel.external || seen.has(rel.target)) continue;
        seen.add(rel.target);
        if (!this.has(rel.target)) {
          problems.push(
            `${owner || "/"} names ${rel.target}, which is missing`,
          );
          continue;
        }
        if (!(await this.contentType(rel.target)))
          problems.push(`${rel.target} has no content type`);
        await visit(rel.target);
      }
    };
    await visit("");
    return problems;
  }

  async save(): Promise<Uint8Array> {
    const entries: PackedZipEntry[] = [];
    for (const name of this.order) {
      const added = this.added.get(name);
      const doc = this.dirty.has(name) ? this.docs.get(name) : undefined;
      if (added) entries.push(await packZipEntry(name, added));
      else if (doc) entries.push(await packZipEntry(name, serializeXml(doc)));
      else if (this.zip.has(name)) entries.push(await this.zip.packed(name));
    }
    // [Content_Types].xml first, as Office writes it.
    entries.sort(
      (a, b) =>
        Number(b.name === "[Content_Types].xml") -
        Number(a.name === "[Content_Types].xml"),
    );
    return writePackedZip(entries);
  }
}
