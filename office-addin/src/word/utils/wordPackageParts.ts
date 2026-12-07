/**
 * Single parts of a captured flat Word package, read by name without parsing the whole file, and
 * the numbers Word shows in a given number format. Shared by the parts a read lists and the
 * author style profile.
 */

const PKG = "http://schemas.microsoft.com/office/2006/xmlPackage";
const REL = "http://schemas.openxmlformats.org/package/2006/relationships";

export function parseWordXml(xml: string): Element | undefined {
  if (!xml || /<!DOCTYPE|<!ENTITY/i.test(xml)) return undefined;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return doc.getElementsByTagName("parsererror").length
    ? undefined
    : doc.documentElement;
}

export interface WordPackageReader {
  part: (name: string) => Element | undefined;
  /** Relationship id → the part it names; an external target is kept as written. */
  relationships: (owner: string) => Map<string, string>;
  /** The relationship ids of `owner` whose target is outside the package (TargetMode External). */
  external: (owner: string) => Set<string>;
}

/** Reads single parts of the flat package by name without parsing the whole file. */
export function wordPackageReader(ooxml: string): WordPackageReader {
  const cache = new Map<string, Element | undefined>();
  let whole: Document | null | undefined;
  const fromWhole = (name: string) => {
    if (whole === undefined) {
      const root = parseWordXml(ooxml);
      whole = root ? root.ownerDocument : null;
    }
    const part = Array.from(
      whole?.getElementsByTagNameNS(PKG, "part") ?? [],
    ).find((p) => p.getAttributeNS(PKG, "name") === name);
    return (
      part?.getElementsByTagNameNS(PKG, "xmlData")[0]?.firstElementChild ??
      undefined
    );
  };
  const part = (name: string) => {
    if (cache.has(name)) return cache.get(name);
    let found: Element | undefined;
    const at = ooxml.indexOf(`pkg:name="${name}"`);
    if (at >= 0) {
      const open = "<pkg:xmlData>";
      const start = ooxml.indexOf(open, at);
      const end = ooxml.indexOf("</pkg:xmlData>", start);
      const next = ooxml.indexOf("<pkg:part ", at);
      if (start >= 0 && end > start && (next < 0 || start < next))
        found = parseWordXml(ooxml.slice(start + open.length, end));
      found ??= fromWhole(name);
    }
    cache.set(name, found);
    return found;
  };
  const entries = (owner: string) => {
    const slash = owner.lastIndexOf("/");
    const root = part(
      `${owner.slice(0, slash + 1)}_rels/${owner.slice(slash + 1)}.rels`,
    );
    return {
      folder: owner.slice(0, slash + 1),
      list: Array.from(root?.getElementsByTagNameNS(REL, "Relationship") ?? []),
    };
  };
  const relationships = (owner: string) => {
    const { folder, list } = entries(owner);
    return new Map(
      list.map((r) => {
        const target = r.getAttribute("Target") ?? "";
        if (r.getAttribute("TargetMode") === "External")
          return [r.getAttribute("Id") ?? "", target];
        const segments: string[] = [];
        for (const segment of (target.startsWith("/")
          ? target
          : folder + target
        ).split("/")) {
          if (segment === "..") segments.pop();
          else if (segment && segment !== ".") segments.push(segment);
        }
        return [r.getAttribute("Id") ?? "", `/${segments.join("/")}`];
      }),
    );
  };
  const external = (owner: string) =>
    new Set(
      entries(owner)
        .list.filter((r) => r.getAttribute("TargetMode") === "External")
        .map((r) => r.getAttribute("Id") ?? ""),
    );
  return { part, relationships, external };
}

const ROMAN: [number, string][] = [
  [1000, "m"],
  [900, "cm"],
  [500, "d"],
  [400, "cd"],
  [100, "c"],
  [90, "xc"],
  [50, "l"],
  [40, "xl"],
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
];
const CHICAGO = ["*", "†", "‡", "§"];

/**
 * `value` as Word shows it in the number format `format` (w:numFmt), for the formats Word documents
 * use for headings, lists and notes: decimal, lower and upper roman and letter, and the chicago
 * symbols. Undefined for any other format, which the caller does not guess.
 */
export function wordNumberText(
  value: number,
  format: string,
): string | undefined {
  if (!Number.isSafeInteger(value) || value < 0) return undefined;
  switch (format || "decimal") {
    case "decimal":
      return String(value);
    case "lowerRoman":
    case "upperRoman": {
      if (value < 1 || value > 3999) return String(value);
      let rest = value;
      let text = "";
      for (const [size, letters] of ROMAN)
        while (rest >= size) {
          text += letters;
          rest -= size;
        }
      return format === "upperRoman" ? text.toUpperCase() : text;
    }
    case "lowerLetter":
    case "upperLetter": {
      if (value < 1) return String(value);
      // Word repeats the letter past z: aa, bb, cc.
      const letter = String.fromCharCode(97 + ((value - 1) % 26)).repeat(
        Math.ceil(value / 26),
      );
      return format === "upperLetter" ? letter.toUpperCase() : letter;
    }
    case "chicago":
      return value < 1
        ? undefined
        : CHICAGO[(value - 1) % 4].repeat(Math.ceil(value / 4));
    default:
      return undefined;
  }
}
