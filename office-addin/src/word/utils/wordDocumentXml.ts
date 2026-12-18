import {
  wordBodyRef,
  applyWordParagraphFormatting,
  applyWordRunFormatting,
  readWordParagraphFormatting,
  readWordRunFormatting,
  wordHeadingStyle,
  wordBuiltInParagraphStyle,
  wordListStyleRole,
  isDefaultTableStyle,
  MAX_DOCUMENT_BLOCKS,
  MAX_SOURCE_BYTES,
  wordPlanOutput,
  resolveWordImageAsset,
  compileWordField,
  compileWordBookmark,
  compileWordContentControl,
  applyWordNativeStructures,
  cloneWordMediaNode,
  isWordMediaElementActive,
  compileWordImage,
  compileWordDrawing,
  rebindWordMediaRelationships,
  reserveWordNativeIds,
  nativeBodyGroups,
  nativeDescription,
  nativeVisibleText,
  wordMainBody,
  missingWordRelationships,
  createNativeContentSignature,
  preservedWordStories,
  sameWordPreservedParts,
  wordSourceDetails,
  resolveWordSource,
  extractWordSections,
  extractWordStories,
  compileWordSections,
  compileWordStories,
  compileWordTableBlock,
  createWordXmlComparison,
  wordHousekeepingDifferences,
  wordHousekeepingTokens,
  wordParagraphStyleLooks,
  wordTableStyleLook,
  wordCommentAttribution,
  wordCommentAttributionChanged,
} from "@erato/frontend/word-review";

import { wordReadableSourceBlock } from "./wordAuthoringReadData";
import {
  wordFullDocumentDifferences,
  wordPackageGrew,
} from "./wordFullDocumentComparison";
import {
  isWordTrackingMode,
  wordTrackedWritingAvailable,
} from "./wordInPlaceSwitch";
import { WORD_REVISION_ELEMENTS } from "./wordRevisionViews";
import { wordTemplateTableStyle } from "./wordTemplateGuard";

import type {
  WordApplyAdjustment,
  WordVerifyTier,
} from "./wordFullDocumentComparison";
import type {
  WordAuthoringSnapshot,
  WordBodyReadHousekeeping,
  WordCrossReference,
  WordDocumentPlan,
  WordHousekeepingCounts,
  WordListStyleRole,
  WordPlanBlock,
  WordSourceBlock,
} from "@erato/frontend/word-review";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PKG = "http://schemas.microsoft.com/office/2006/xmlPackage";
const REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const xml = (node: Node) => new XMLSerializer().serializeToString(node);
const all = (node: Element | Document, local: string) =>
  Array.from(node.getElementsByTagNameNS(W, local)).filter(
    isWordMediaElementActive,
  );
const attr = (node: Element | undefined, name = "val") =>
  node?.getAttributeNS(W, name) ?? "";
const child = (node: Element, name: string) =>
  Array.from(node.children).find(
    (e) => e.namespaceURI === W && e.localName === name,
  );
const make = (doc: Document, name: string, value?: string) => {
  const e = doc.createElementNS(W, `w:${name}`);
  if (value !== undefined) e.setAttributeNS(W, "w:val", value);
  return e;
};
function parse(value: string): Document {
  if (value.length > 90 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(value))
    throw new Error("Unsupported document package");
  const doc = new DOMParser().parseFromString(value, "application/xml");
  if (doc.getElementsByTagName("parsererror").length || !wordMainBody(doc))
    throw new Error("Invalid document package");
  return doc;
}

/** Body.getOoxml is not stable between reads of an unchanged body on Word for the web, so body
 * reads are compared through WORD_HOUSEKEEPING's body-read entries; a complete package is not. */
const BODY_READ = { bodyRead: true } as const;

/** A Body.getOoxml read as a body capture records it, with what its housekeeping rules treat alike. */
export function wordBodyRead(value: string): {
  fingerprint: string;
  housekeeping: WordBodyReadHousekeeping;
} {
  const doc = parse(value);
  return {
    fingerprint: createWordXmlComparison(doc, BODY_READ).fingerprint(),
    housekeeping: wordHousekeepingTokens(doc),
  };
}

export function wordBodyFingerprint(value: string): string {
  return wordBodyRead(value).fingerprint;
}

function paragraphText(p: Element): string {
  let result = "";
  const visit = (e: Element) => {
    if (e.namespaceURI === W && e.localName === "t") {
      result += e.textContent ?? "";
      return;
    }
    if (e.namespaceURI === W && e.localName === "tab") {
      result += "\t";
      return;
    }
    if (e.namespaceURI === W && ["br", "cr"].includes(e.localName)) {
      result += "\n";
      return;
    }
    Array.from(e.children).forEach(visit);
  };
  visit(p);
  return result;
}

const isOn = (node: Element, name: string) =>
  ["1", "true", "on"].includes(attr(node, name));

/** The root of a main part by its exact name: a glossary has styles, numbering and settings of its
 * own, and Word for Mac often lists it first. A bare part outside a package is its own root. */
function mainPart(
  doc: Document,
  name: "styles" | "numbering" | "settings",
): Element | undefined {
  const parts = Array.from(doc.getElementsByTagNameNS(PKG, "part"));
  if (!parts.length) return all(doc, name)[0];
  const named = parts.find(
    (p) => p.getAttributeNS(PKG, "name") === `/word/${name}.xml`,
  );
  return named && all(named, name)[0];
}

/** A List Bullet or List Number style whose own numbering makes items of its kind at its level. */
interface WordListRole extends WordListStyleRole {
  styleId: string;
  numId: string;
  abstractId: string;
  /** The level's own start, where a new numbered list restarts. */
  start: string;
}

/** Word's List Bullet and List Number styles (by canonical name) whose numbering makes new list
 * items of their kind at their level, read as the capture reads list items: the w:numPr of the style
 * or what it is based on, at the style's level (w:ilvl, which the capture reads as the item's level),
 * and that level's format in the list definition it names. The first such style per kind and level;
 * a definition that only links a numbering style has no levels of its own and counts as none. */
function wordListRoles(doc: Document): WordListRole[] {
  const styles = mainPart(doc, "styles");
  const definitions = mainPart(doc, "numbering");
  if (!styles || !definitions) return [];
  const paragraphStyles = all(styles, "style").filter(
    (s) => attr(s, "type") === "paragraph",
  );
  const byId = new Map(paragraphStyles.map((s) => [attr(s, "styleId"), s]));
  /** A style inherits its list and its level apart, each from the nearest style that sets it. */
  const numbering = (style: Element, property: "numId" | "ilvl"): string => {
    const visited = new Set<Element>();
    for (
      let current: Element | undefined = style;
      current && !visited.has(current);
      current = byId.get(attr(child(current, "basedOn")))
    ) {
      visited.add(current);
      const value = all(current, "numPr").flatMap((n) => all(n, property))[0];
      if (value) return attr(value);
    }
    return "";
  };
  const roles: WordListRole[] = [];
  for (const style of paragraphStyles) {
    const role = wordListStyleRole(attr(child(style, "name")));
    if (
      !role ||
      roles.some((r) => r.ordered === role.ordered && r.level === role.level)
    )
      continue;
    const numId = numbering(style, "numId");
    const level = numbering(style, "ilvl") || "0";
    if (!numId || numId === "0" || level !== String(role.level)) continue;
    const num = all(definitions, "num").find((n) => attr(n, "numId") === numId);
    const abstractId = num ? attr(all(num, "abstractNumId")[0]) : "";
    const abstract = all(definitions, "abstractNum").find(
      (n) => attr(n, "abstractNumId") === abstractId,
    );
    const definition = abstract
      ? all(abstract, "lvl").find((n) => attr(n, "ilvl") === level)
      : undefined;
    const format = definition ? attr(all(definition, "numFmt")[0]) : "";
    if (
      !definition ||
      !format ||
      (format === "bullet") === role.ordered ||
      (role.ordered && format === "none")
    )
      continue;
    roles.push({
      ...role,
      styleId: attr(style, "styleId"),
      numId,
      abstractId,
      start: attr(child(definition, "start")) || "1",
    });
  }
  return roles;
}

/** The table style new tables take: the one w:defaultTableStyle in the settings names, else the
 * table style marked default; never Normal Table, which is no style to give a table. */
function wordDefaultTableStyle(
  doc: Document,
  /** A template's table style the pane applied to this document, which Word does not keep as its
   * default (Phase 0 item 15). */
  preferred?: string,
): string | undefined {
  const styles = mainPart(doc, "styles");
  const tableStyles = styles
    ? all(styles, "style").filter((s) => attr(s, "type") === "table")
    : [];
  const usable = (style: Element | undefined) =>
    style &&
    !isDefaultTableStyle(attr(style, "styleId"), attr(child(style, "name")))
      ? attr(style, "styleId")
      : undefined;
  const settings = mainPart(doc, "settings");
  const named = settings ? attr(child(settings, "defaultTableStyle")) : "";
  return (
    (preferred
      ? usable(tableStyles.find((s) => attr(s, "styleId") === preferred))
      : undefined) ??
    (named
      ? usable(tableStyles.find((s) => attr(s, "styleId") === named))
      : undefined) ??
    tableStyles
      .filter((s) => isOn(s, "default"))
      .map(usable)
      .find((id) => id !== undefined)
  );
}

/** Role styles by canonical name; the default paragraph style and default table style are roles
 * as well. */
const ROLE_PARAGRAPH_STYLES = new Set([
  "Normal",
  "Title",
  "Heading1",
  "Heading2",
  "Heading3",
]);
const isRoleParagraphStyle = (name: string) => {
  const builtIn = wordBuiltInParagraphStyle(name);
  return (
    (builtIn !== undefined && ROLE_PARAGRAPH_STYLES.has(builtIn)) ||
    wordListStyleRole(name)?.level === 0
  );
};

export function captureWordAuthoringSnapshot(
  ooxml: string,
  identity: string,
  tracking: string,
  fullDocument = false,
  purpose: "read" | "verify" = "read",
): WordAuthoringSnapshot {
  const base: WordAuthoringSnapshot = {
    token: globalThis.crypto.randomUUID(),
    identity,
    ooxml,
    fingerprint: "",
    blocks: [],
    styles: [],
    read: new Set(),
    revoked: false,
    used: false,
    ...(fullDocument ? { fullDocument: true } : {}),
  };
  try {
    const doc = parse(ooxml);
    // Same result as wordPackageFingerprint(ooxml), or wordBodyFingerprint for a body read, without
    // a second parse.
    if (!fullDocument) base.housekeeping = wordHousekeepingTokens(doc);
    const fingerprint = createWordXmlComparison(
      doc,
      fullDocument ? {} : BODY_READ,
    ).fingerprint();
    const body = wordMainBody(doc)!;
    const styleNodes = all(doc, "style");
    base.styles = styleNodes
      .filter((s) => ["paragraph", "table"].includes(attr(s, "type")))
      .map((s) => ({
        id: attr(s, "styleId"),
        name: attr(child(s, "name")),
        type: attr(s, "type"),
      }));
    const styles = new Map(styleNodes.map((s) => [attr(s, "styleId"), s]));
    const inheritedProperty = (
      styleId: string,
      property: string,
    ): Element | undefined => {
      const visited = new Set<string>();
      let current = styleId;
      while (current && !visited.has(current)) {
        visited.add(current);
        const style = styles.get(current);
        if (!style) return undefined;
        const value = all(style, property)[0];
        if (value) return value;
        current = attr(child(style, "basedOn"));
      }
      return undefined;
    };
    const inventory = nativeBodyGroups(body);
    // Unlocking native content requires a full original file; a body-only backup cannot restore it.
    base.issueDetails = inventory.issues.filter(
      (issue) => !fullDocument || issue !== "locked-content-control",
    );
    base.preservedStories = preservedWordStories(doc);
    base.stories = extractWordStories(doc);
    if (doc.getElementsByTagNameNS(PKG, "package").length)
      base.sections = extractWordSections(doc);
    if (missingWordRelationships(doc))
      base.issueDetails.push("missing-related-content");
    if (base.issueDetails.length) base.issue = "unsupported";
    const has = (nodes: Element[], names: string[]) =>
      nodes.some((n) =>
        names.some(
          (name) =>
            (n.namespaceURI === W && n.localName === name) ||
            all(n, name).length > 0,
        ),
      );
    base.blocks = inventory.groups.map((nodes, i) => {
      const p = nodes[0];
      const sectionBoundary = has(nodes, ["sectPr"]);
      const anchored = has(nodes, [
        "bookmarkStart",
        "bookmarkEnd",
        "commentRangeStart",
        "commentRangeEnd",
        "commentReference",
        "footnoteReference",
        "endnoteReference",
        ...WORD_REVISION_ELEMENTS,
      ]);
      const specialRun = nodes.some((n) =>
        all(n, "r").some((r) =>
          Array.from(r.children).some(
            (e) =>
              e.namespaceURI !== W ||
              ![
                "rPr",
                "t",
                "tab",
                "br",
                "cr",
                "lastRenderedPageBreak",
              ].includes(e.localName),
          ),
        ),
      );
      const foreign = nodes.some((n) =>
        Array.from(n.getElementsByTagName("*")).some(
          (e) => e.namespaceURI !== W,
        ),
      );
      const native =
        nodes.length !== 1 ||
        p.namespaceURI !== W ||
        p.localName !== "p" ||
        Array.from(p.children).some(
          (e) =>
            e.namespaceURI !== W ||
            !["pPr", "r", "proofErr", "hyperlink"].includes(e.localName),
        ) ||
        sectionBoundary ||
        anchored ||
        specialRun ||
        foreign ||
        has(nodes, [
          "drawing",
          "pict",
          "object",
          "sdt",
          "fldSimple",
          "fldChar",
          "vanish",
          "webHidden",
        ]);
      if (native) {
        const wrapper = body.cloneNode(false) as Element;
        nodes.forEach((n) => wrapper.append(cloneWordMediaNode(n)));
        return {
          ref: wordBodyRef(i),
          type: "native",
          protected: false,
          nativeKind: sectionBoundary
            ? "section-break"
            : nodes.length > 1 || anchored
              ? "anchored-content"
              : has(nodes, ["tbl"])
                ? "table"
                : has(nodes, ["drawing", "pict", "object"])
                  ? "image"
                  : has(nodes, ["sdt"])
                    ? "content-control"
                    : has(nodes, ["fldSimple", "fldChar"])
                      ? "field"
                      : "rich-content",
          ...(sectionBoundary ? { sectionBoundary: true } : {}),
          ...(nativeDescription(nodes)
            ? { description: nativeDescription(nodes) }
            : {}),
          text: nodes.map(nativeVisibleText).join("\n"),
          xml: xml(wrapper),
        } satisfies WordSourceBlock;
      }
      const pPr = child(p, "pPr");
      const styleRef = pPr ? attr(child(pPr, "pStyle")) : "";
      const headingLevel = Number(
        attr(all(p, "outlineLvl")[0]) ||
          attr(inheritedProperty(styleRef, "outlineLvl")) ||
          (/^Heading[1-9]$/i.test(styleRef)
            ? String(Number(styleRef.slice(-1)) - 1)
            : "NaN"),
      );
      const numberingProps =
        all(p, "numPr")[0] ?? inheritedProperty(styleRef, "numPr");
      const numId = numberingProps ? attr(all(numberingProps, "numId")[0]) : "";
      const listLevel = numberingProps
        ? Number(attr(all(numberingProps, "ilvl")[0]) || "0")
        : 0;
      const numbering = all(doc, "num").find((n) => attr(n, "numId") === numId);
      const abstractId = numbering
        ? attr(all(numbering, "abstractNumId")[0])
        : "";
      const definition = all(doc, "abstractNum").find(
        (n) => attr(n, "abstractNumId") === abstractId,
      );
      const levelDefinition = definition
        ? all(definition, "lvl").find(
            (n) => attr(n, "ilvl") === String(listLevel),
          )
        : undefined;
      const format = levelDefinition
        ? attr(all(levelDefinition, "numFmt")[0])
        : "";
      const isList = !!numId && numId !== "0";
      const runs = all(p, "r").map((r) => ({
        text: paragraphText(r),
        ...readWordRunFormatting(child(r, "rPr")),
        ...(all(r, "b").some((e) => !["0", "false", "off"].includes(attr(e)))
          ? { bold: true }
          : {}),
        ...(all(r, "i").some((e) => !["0", "false", "off"].includes(attr(e)))
          ? { italic: true }
          : {}),
        ...(all(r, "u").some((e) => attr(e) !== "none")
          ? { underline: true }
          : {}),
      }));
      const directFormat = readWordParagraphFormatting(pPr);

      return {
        ref: wordBodyRef(i),
        text: paragraphText(p),
        type: isList
          ? "list-item"
          : headingLevel >= 0 && headingLevel < 9
            ? "heading"
            : "paragraph",
        ...(isList
          ? {
              level: listLevel,
              ...(headingLevel >= 0 && headingLevel < 9
                ? { outlineLevel: headingLevel + 1 }
                : {}),
            }
          : Number.isFinite(headingLevel) && headingLevel < 9
            ? { level: headingLevel + 1 }
            : {}),
        ...(styleRef ? { styleRef } : {}),
        ...(isList
          ? { list: `existing-${numId}`, ordered: format !== "bullet" }
          : {}),
        ...(runs.some((r) => Object.keys(r).some((k) => k !== "text"))
          ? { runs }
          : {}),
        ...(Object.keys(directFormat).length ? { format: directFormat } : {}),
        protected: false,
        xml: xml(p),
      } satisfies WordSourceBlock;
    });
    for (const block of base.blocks)
      Object.assign(block, wordSourceDetails(block.xml, block.ref));
    const bodyParagraphs = all(body, "p");
    for (const section of base.sections ?? []) {
      if (section.afterParagraph === undefined) continue;
      const paragraph = bodyParagraphs[section.afterParagraph - 1];
      const group = inventory.groups.findIndex((nodes) =>
        nodes.some((node) => node === paragraph || node.contains(paragraph)),
      );
      if (group >= 0) section.afterBlock = base.blocks[group].ref;
    }
    if (purpose === "read") {
      const looks = wordParagraphStyleLooks(doc);
      const used = new Set(base.blocks.map((block) => block.styleRef));
      const fallback = styleNodes.find(
        (s) =>
          attr(s, "type") === "paragraph" &&
          ["1", "true", "on"].includes(attr(s, "default")),
      );
      const firstRowLook = (styleId: string) => {
        const visited = new Set<Element>();
        let style = styles.get(styleId);
        while (style && !visited.has(style)) {
          visited.add(style);
          if (
            all(style, "tblStylePr").some((p) => attr(p, "type") === "firstRow")
          )
            return true;
          style = styles.get(attr(child(style, "basedOn")));
        }
        return false;
      };
      const listRoles = wordListRoles(doc);
      const defaultTable = wordDefaultTableStyle(
        doc,
        wordTemplateTableStyle(identity),
      );
      for (const style of base.styles) {
        if (style.type === "table") {
          if (firstRowLook(style.id)) style.firstRowLook = true;
          if (style.id !== defaultTable) continue;
          style.defaultTable = true;
          style.role = true;
          const look = wordTableStyleLook(doc, style.id);
          if (look) style.look = look;
          continue;
        }
        if (style.type !== "paragraph") continue;
        const look = looks.get(style.id);
        if (look) style.look = look;
        if (fallback && style.id === attr(fallback, "styleId"))
          style.default = true;
        if (style.default || used.has(style.id)) style.inUse = true;
        if (style.default || isRoleParagraphStyle(style.name))
          style.role = true;
        const listRole = listRoles.find((role) => role.styleId === style.id);
        if (listRole)
          style.listRole = { ordered: listRole.ordered, level: listRole.level };
      }
    }
    if (
      purpose === "read" &&
      (base.blocks.length > MAX_DOCUMENT_BLOCKS ||
        new TextEncoder().encode(
          JSON.stringify(base.blocks.map(wordReadableSourceBlock)),
        ).length > MAX_SOURCE_BYTES)
    )
      base.completeReadIssue = "too-large";
    base.trackingMode = tracking;
    // Under Track Changes only the in-place writer can apply a plan, as revisions; it needs the
    // complete document, and a re-read for verification must never pass while revisions are pending.
    if (
      tracking !== "Off" &&
      !(
        purpose === "read" &&
        fullDocument &&
        isWordTrackingMode(tracking) &&
        wordTrackedWritingAvailable()
      )
    )
      base.issue = "tracking";
    base.fingerprint = fingerprint;
  } catch {
    base.issue = "unavailable";
  }
  return base;
}

function ensurePart(doc: Document, name: "styles" | "numbering"): Element {
  const existing = mainPart(doc, name);
  if (existing) return existing;
  const pkg = doc.getElementsByTagNameNS(PKG, "package")[0];
  if (!pkg)
    throw new Error("A Word package is required for new structural styles");
  const part = doc.createElementNS(PKG, "pkg:part");
  part.setAttributeNS(PKG, "pkg:name", `/word/${name}.xml`);
  part.setAttributeNS(
    PKG,
    "pkg:contentType",
    `application/vnd.openxmlformats-officedocument.wordprocessingml.${name}+xml`,
  );
  const data = doc.createElementNS(PKG, "pkg:xmlData");
  const root = make(doc, name);
  data.append(root);
  part.append(data);
  pkg.append(part);
  let relPart = Array.from(doc.getElementsByTagNameNS(PKG, "part")).find(
    (e) => e.getAttributeNS(PKG, "name") === "/word/_rels/document.xml.rels",
  );
  if (!relPart) {
    relPart = doc.createElementNS(PKG, "pkg:part");
    relPart.setAttributeNS(PKG, "pkg:name", "/word/_rels/document.xml.rels");
    relPart.setAttributeNS(
      PKG,
      "pkg:contentType",
      "application/vnd.openxmlformats-package.relationships+xml",
    );
    const relData = doc.createElementNS(PKG, "pkg:xmlData");
    relData.append(doc.createElementNS(REL, "Relationships"));
    relPart.append(relData);
    pkg.append(relPart);
  }
  const relRoot = relPart.getElementsByTagNameNS(REL, "Relationships")[0];
  const relationship = doc.createElementNS(REL, "Relationship");
  relationship.setAttribute(
    "Id",
    `erato-${name}-${globalThis.crypto.randomUUID()}`,
  );
  relationship.setAttribute("Type", `${OFFICE_REL}${name}`);
  relationship.setAttribute("Target", `${name}.xml`);
  relRoot.append(relationship);
  return root;
}

function ensureHeading(doc: Document, level: number): string {
  const styles = ensurePart(doc, "styles");
  const styleDefinitions = all(styles, "style");
  const existing = wordHeadingStyle(
    styleDefinitions
      .filter((s) => attr(s, "type") === "paragraph")
      .map((s) => ({ id: attr(s, "styleId"), name: attr(child(s, "name")) })),
    level,
  );
  if (existing) return existing.id;
  const existingIds = new Set(
    styleDefinitions.map((style) => attr(style, "styleId").toLowerCase()),
  );
  const allocateId = (preferred: string): string => {
    let result = preferred;
    for (let suffix = 2; existingIds.has(result.toLowerCase()); suffix++)
      result = `${preferred}_${suffix}`;
    existingIds.add(result.toLowerCase());
    return result;
  };
  // All style types share one ID namespace.
  const headingId = allocateId(`Heading${level}`);
  const characterId = allocateId(`${headingId}Char`);
  const defaultStyleId = (type: string, conventional: string) => {
    const typed = styleDefinitions.filter(
      (style) => attr(style, "type") === type,
    );
    const style =
      typed.find((candidate) =>
        ["1", "true", "on"].includes(attr(candidate, "default")),
      ) ??
      typed.find(
        (candidate) =>
          attr(candidate, "styleId").toLowerCase() ===
          conventional.toLowerCase(),
      );
    return style ? attr(style, "styleId") : undefined;
  };
  const paragraphBase = defaultStyleId("paragraph", "Normal");
  const characterBase = defaultStyleId("character", "DefaultParagraphFont");
  const style = make(doc, "style");
  style.setAttributeNS(W, "w:type", "paragraph");
  style.setAttributeNS(W, "w:styleId", headingId);
  style.append(
    make(doc, "name", `heading ${level}`),
    ...(paragraphBase
      ? [make(doc, "basedOn", paragraphBase), make(doc, "next", paragraphBase)]
      : []),
    make(doc, "link", characterId),
    make(doc, "qFormat"),
  );
  const props = make(doc, "pPr");
  props.append(
    make(doc, "keepNext"),
    make(doc, "outlineLvl", String(level - 1)),
  );
  const runs = make(doc, "rPr");
  runs.append(
    make(doc, "b"),
    make(doc, "sz", String(Math.max(22, 36 - level * 2))),
  );
  style.append(props, runs);
  // Linked heading styles require both the paragraph and character definitions.
  const character = make(doc, "style");
  character.setAttributeNS(W, "w:type", "character");
  character.setAttributeNS(W, "w:customStyle", "1");
  character.setAttributeNS(W, "w:styleId", characterId);
  character.append(
    make(doc, "name", `Heading ${level} Char`),
    ...(characterBase ? [make(doc, "basedOn", characterBase)] : []),
    make(doc, "link", headingId),
    runs.cloneNode(true),
  );
  styles.append(style, character);
  for (const latent of all(styles, "lsdException"))
    if (attr(latent, "name").toLowerCase() === `heading ${level}`)
      latent.setAttributeNS(W, "w:uiPriority", "0");
  return headingId;
}

function listLevel(doc: Document, level: number, ordered: boolean): Element {
  const lvl = make(doc, "lvl");
  lvl.setAttributeNS(W, "w:ilvl", String(level));
  lvl.append(
    make(doc, "start", "1"),
    make(doc, "numFmt", ordered ? "decimal" : "bullet"),
    make(doc, "lvlText", ordered ? `%${level + 1}.` : "•"),
    make(doc, "lvlJc", "left"),
  );
  const props = make(doc, "pPr");
  const ind = make(doc, "ind");
  ind.setAttributeNS(W, "w:left", String((level + 1) * 720));
  ind.setAttributeNS(W, "w:hanging", "360");
  props.append(ind);
  lvl.append(props);
  return lvl;
}

/** The definition a new list gets where the document has no list style for it: its levels all take
 * the first item's type until an item of a level sets its own. */
interface GenericList {
  numId: string;
  abstractId: string;
  abstract: Element;
  levels: Set<number>;
}

function newList(doc: Document, level: number, ordered: boolean): GenericList {
  const numbering = ensurePart(doc, "numbering");
  const next = (name: string, attribute: string) =>
    String(
      Math.max(
        0,
        ...all(numbering, name).map((n) => Number(attr(n, attribute)) || 0),
      ) + 1,
    );
  const abstractId = next("abstractNum", "abstractNumId");
  const numId = next("num", "numId");
  const abstract = make(doc, "abstractNum");
  abstract.setAttributeNS(W, "w:abstractNumId", abstractId);
  abstract.append(make(doc, "multiLevelType", "multilevel"));
  for (let k = 0; k < 9; k++) abstract.append(listLevel(doc, k, ordered));
  const num = make(doc, "num");
  num.setAttributeNS(W, "w:numId", numId);
  num.append(make(doc, "abstractNumId", abstractId));
  const firstNum = all(numbering, "num")[0];
  numbering.insertBefore(abstract, firstNum ?? null);
  numbering.append(num);
  return { numId, abstractId, abstract, levels: new Set([level]) };
}

function setListLevel(
  doc: Document,
  list: GenericList,
  level: number,
  ordered: boolean,
) {
  if (list.levels.has(level)) return;
  list.levels.add(level);
  const old = all(list.abstract, "lvl").find(
    (lvl) => attr(lvl, "ilvl") === String(level),
  );
  old?.replaceWith(listLevel(doc, level, ordered));
}

/** A new instance of a list definition whose `level` starts again: Word counts on across instances
 * of one definition unless one says where it starts. The instance it is made from keeps its own
 * level formats. */
function restartedList(
  doc: Document,
  abstractId: string,
  level: number,
  start: string,
  from?: string,
): string {
  const numbering = ensurePart(doc, "numbering");
  const nums = all(numbering, "num");
  const numId = String(
    Math.max(0, ...nums.map((n) => Number(attr(n, "numId")) || 0)) + 1,
  );
  const num = make(doc, "num");
  num.setAttributeNS(W, "w:numId", numId);
  num.append(make(doc, "abstractNumId", abstractId));
  const base = from ? nums.find((n) => attr(n, "numId") === from) : undefined;
  const overrides = (parent: Element) =>
    Array.from(parent.children).filter(
      (e) => e.namespaceURI === W && e.localName === "lvlOverride",
    );
  for (const override of base ? overrides(base) : []) {
    const copy = override.cloneNode(true) as Element;
    for (const old of Array.from(copy.children))
      if (old.namespaceURI === W && old.localName === "startOverride")
        old.remove();
    if (copy.children.length) num.append(copy);
  }
  let restart = overrides(num).find((o) => attr(o, "ilvl") === String(level));
  if (!restart) {
    restart = make(doc, "lvlOverride");
    restart.setAttributeNS(W, "w:ilvl", String(level));
    num.append(restart);
  }
  restart.insertBefore(make(doc, "startOverride", start), restart.firstChild);
  numbering.insertBefore(num, child(numbering, "numIdMacAtCleanup") ?? null);
  return numId;
}

/** A list the plan starts. Each of its levels takes, at its first item, the document's List Bullet
 * or List Number style for that kind and level (wordListRoles) where the item names no other style,
 * else the generic definition, as a document without those styles always does. */
interface NewList {
  generic?: GenericList;
  levels: Map<number, WordListRole | "generic">;
  /** The instance (w:numId) this list's numbered items take per definition (w:abstractNumId). */
  instances: Map<string, string>;
  last?: { level: number; abstractId: string };
}

/** A new list item's paragraph style (when its level takes a list style) and numbering. Bullets
 * number with the style's own list; numbers with an instance of its definition that starts at the
 * list's first item, and again for a sublist under each item of a level of another definition, as
 * one definition's sublevels restart under their parent by themselves. */
function newListItem(
  doc: Document,
  list: NewList,
  block: WordPlanBlock,
  roles: () => readonly WordListRole[],
  roleStyles: () => ReadonlySet<string>,
): { styleId?: string; level: number; numId: string } {
  const level = block.level ?? 0;
  const ordered = !!block.ordered;
  const named = !block.styleRef || roleStyles().has(block.styleRef);
  let source = list.levels.get(level);
  if (!source) {
    source =
      (named &&
        roles().find((r) => r.ordered === ordered && r.level === level)) ||
      "generic";
    list.levels.set(level, source);
  }
  if (source === "generic") {
    if (!list.generic) list.generic = newList(doc, level, ordered);
    else setListLevel(doc, list.generic, level, ordered);
  }
  const abstractId =
    source === "generic" ? list.generic!.abstractId : source.abstractId;
  const last = list.last;
  list.last = { level, abstractId };
  const styleId = source !== "generic" && named ? source.styleId : undefined;
  if (source !== "generic" && !ordered)
    return { styleId, level, numId: source.numId };
  const current = list.instances.get(abstractId);
  const sublist =
    ordered && !!last && last.level < level && last.abstractId !== abstractId;
  let numId: string;
  if (current && !sublist) numId = current;
  else if (source === "generic" && !current) numId = list.generic!.numId;
  else
    numId =
      source === "generic"
        ? restartedList(doc, abstractId, level, "1")
        : restartedList(doc, abstractId, level, source.start, source.numId);
  list.instances.set(abstractId, numId);
  return { styleId, level, numId };
}

export function compileWordDocumentPlan(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): string {
  const doc = parse(snapshot.ooxml);
  const body = wordMainBody(doc)!;
  const section = child(body, "sectPr")?.cloneNode(true);
  const originalSections = extractWordSections(doc);
  const attribution = wordCommentAttribution(doc);
  // Captured list names refer to numbering instances, including their restart
  // overrides. Reusing the instance continues kept items in that same list.
  const lists = new Map<string, string | NewList>(
    snapshot.blocks
      .filter((b) => b.type === "list-item" && b.list)
      .map((b) => [b.list!, b.list!.slice("existing-".length)]),
  );
  // The document's list styles, read before the plan adds any list of its own.
  let roles: WordListRole[] | undefined;
  const listRoles = () => (roles ??= wordListRoles(doc));
  let roleStyles: Set<string> | undefined;
  const listRoleStyles = () =>
    (roleStyles ??= new Set(
      all(mainPart(doc, "styles") ?? doc, "style")
        .filter(
          (s) =>
            attr(s, "type") === "paragraph" &&
            wordListStyleRole(attr(child(s, "name"))) !== undefined,
        )
        .map((s) => attr(s, "styleId")),
    ));
  const outputBlocks = new Map<string, Element>();
  const anchorBlocks = new Map<string, Element[]>();
  const output = wordPlanOutput(plan, snapshot);
  const unwrap = (fragment: Element): Element[] =>
    fragment.namespaceURI === W &&
    ["body", "hdr", "ftr", "footnote", "endnote", "comment"].includes(
      fragment.localName,
    )
      ? Array.from(fragment.children)
      : [fragment];
  const resolve = (ref: string) => {
    const source = resolveWordSource(snapshot, ref);
    if (!source) throw new Error("Unknown structured content reference");
    return source;
  };
  const compileBlocks = (
    blocks: WordPlanBlock[],
    owner = "/word/document.xml",
  ): Element[] => {
    const nodes: Element[] = [];
    for (const b of blocks) {
      let made: Element[];
      if (b.type === "table") {
        const source = b.sourceRef ? resolve(b.sourceRef) : undefined;
        const fragment = source
          ? new DOMParser().parseFromString(source.xml, "application/xml")
              .documentElement
          : undefined;
        const tables = fragment
          ? [
              fragment,
              ...Array.from(fragment.getElementsByTagNameNS(W, "tbl")),
            ].filter(
              (e, i, all) =>
                e.namespaceURI === W &&
                e.localName === "tbl" &&
                all.indexOf(e) === i,
            )
          : [];
        const table = compileWordTableBlock(
          doc,
          b,
          (childBlocks) => compileBlocks(childBlocks, owner),
          tables[source?.index ?? 0],
        );
        if (source && source.part !== owner)
          rebindWordMediaRelationships(doc, table, source.part, owner);
        made = [table];
      } else if (b.type === "image" || b.type === "drawing") {
        const spec = b.type === "image" ? b.image : b.drawing;
        const source = spec.sourceRef ? resolve(spec.sourceRef) : undefined;
        const options = {
          sourceXml: source?.xml,
          sourcePart: source?.part,
          storyPart: owner,
        };
        made = [
          b.type === "image"
            ? compileWordImage(
                doc,
                {
                  ...resolveWordImageAsset(b.image, snapshot.assets),
                  ...(source?.index !== undefined
                    ? { sourceIndex: source.index }
                    : {}),
                },
                options,
              )
            : compileWordDrawing(
                doc,
                {
                  ...b.drawing,
                  ...(source?.index !== undefined
                    ? { sourceIndex: source.index }
                    : {}),
                },
                options,
              ),
        ];
      } else if (b.type === "field") made = [compileWordField(doc, b.field)];
      else if (b.type === "bookmark")
        made = compileWordBookmark(doc, b.bookmark, (childBlocks) =>
          compileBlocks(childBlocks, owner),
        );
      else if (b.type === "content-control")
        made = [
          compileWordContentControl(doc, b.control, (childBlocks) =>
            compileBlocks(childBlocks, owner),
          ),
        ];
      else if (b.type === "native-edit") {
        const source = resolve(b.sourceRef);
        const sourceRoot = new DOMParser().parseFromString(
          source.xml,
          "application/xml",
        ).documentElement;
        const fragment = doc.importNode(sourceRoot, true);
        if (source.part !== owner)
          rebindWordMediaRelationships(doc, fragment, source.part, owner);
        const edits = b.edits.map((edit) =>
          edit.kind === "image" && edit.image
            ? {
                ...edit,
                image: resolveWordImageAsset(edit.image, snapshot.assets),
              }
            : edit,
        );
        made = unwrap(
          applyWordNativeStructures(doc, fragment, edits, {
            compileBlocks: (childBlocks) => compileBlocks(childBlocks, owner),
            sourcePart: owner,
            storyPart: owner,
            resolveMediaSource: (ref) => {
              const found = resolve(ref);
              return {
                sourceXml: found.xml,
                sourcePart: found.part,
                sourceIndex: found.index,
              };
            },
          }),
        );
      } else {
        const p = make(doc, "p"),
          props = make(doc, "pPr");
        if (b.type === "heading")
          props.append(
            make(doc, "pStyle", ensureHeading(doc, b.level ?? 1)),
            make(doc, "outlineLvl", String((b.level ?? 1) - 1)),
          );
        else {
          let numbering:
            | { styleId?: string; level: number; numId: string }
            | undefined;
          if (b.type === "list-item" && b.list) {
            if (b.list.startsWith("existing-") && !lists.has(b.list))
              throw new Error("Unknown captured list");
            let list = lists.get(b.list);
            if (list === undefined)
              lists.set(
                b.list,
                (list = { levels: new Map(), instances: new Map() }),
              );
            numbering =
              typeof list === "string"
                ? { level: b.level ?? 0, numId: list }
                : newListItem(doc, list, b, listRoles, listRoleStyles);
          }
          props.append(
            make(doc, "pStyle", numbering?.styleId ?? b.styleRef ?? "Normal"),
          );
          if (numbering) {
            const num = make(doc, "numPr");
            num.append(
              make(doc, "ilvl", String(numbering.level)),
              make(doc, "numId", numbering.numId),
            );
            props.append(num);
          }
        }
        if (b.format) applyWordParagraphFormatting(props, b.format);
        p.append(props);
        for (const { field, ...run } of b.runs ?? [{ text: b.text }]) {
          const r = make(doc, "r"),
            rp = make(doc, "rPr");
          applyWordRunFormatting(rp, { ...b.format?.font, ...run });
          if (rp.children.length) r.append(rp);
          run.text.split("\t").forEach((piece, i) => {
            if (i) r.append(make(doc, "tab"));
            const t = make(doc, "t");
            t.setAttributeNS(
              "http://www.w3.org/XML/1998/namespace",
              "xml:space",
              "preserve",
            );
            t.textContent = piece;
            r.append(t);
          });
          if (field) p.append(...crossReferenceRuns(doc, field, r, rp));
          else p.append(r);
        }
        made = [p];
      }
      // Adjacent tables are merged by Word unless separated by a paragraph.
      if (nodes.at(-1)?.localName === "tbl" && made[0]?.localName === "tbl")
        nodes.push(make(doc, "p"));
      nodes.push(...made);
      if (made.length) {
        outputBlocks.set(b.id, made.at(-1)!);
        anchorBlocks.set(b.id, made);
      }
    }
    return nodes;
  };
  reserveWordNativeIds(doc);
  body.replaceChildren();
  for (const entry of output) {
    let nodes: Element[];
    if (entry.kind === "keep") {
      const source = entry.block as WordSourceBlock;
      const fragment = new DOMParser().parseFromString(
        source.xml,
        "application/xml",
      ).documentElement;
      nodes = unwrap(fragment).map((n) => doc.importNode(n, true));
      if (nodes.length) {
        outputBlocks.set(source.ref, nodes.at(-1)!);
        anchorBlocks.set(source.ref, nodes);
      }
    } else nodes = compileBlocks([entry.block as WordPlanBlock]);
    if (
      body.lastElementChild?.localName === "tbl" &&
      nodes[0]?.localName === "tbl"
    )
      body.append(make(doc, "p"));
    body.append(...nodes);
  }
  // Word cannot end a document with a table and adds this paragraph on import. A body write keeps
  // Word's own final paragraph instead, so only the full-document compile carries it.
  if (snapshot.fullDocument && body.lastElementChild?.localName === "tbl")
    body.append(make(doc, "p"));
  if (section) body.append(section);
  compileWordStories(
    doc,
    plan.stories ?? [],
    compileBlocks,
    anchorBlocks,
    snapshot.stories,
  );
  if (plan.sections)
    compileWordSections(doc, plan.sections, outputBlocks, originalSections);
  if (wordCommentAttributionChanged(attribution, wordCommentAttribution(doc)))
    throw new Error("comment-attribution-changed");

  return xml(doc);
}

/** Copy the compiled visible draft, including retained cells and native edits.
 * Model summaries are not the final text for these structured block types. */
export function wordPlanDraftText(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): string {
  const doc = parse(compileWordDocumentPlan(plan, snapshot));
  return nativeVisibleText(wordMainBody(doc)!);
}

export type WordWriteVerification =
  | {
      ok: true;
      tier: WordVerifyTier;
      adjustments: WordApplyAdjustment[];
      /** Differences WORD_HOUSEKEEPING hid, by rule; absent when none. */
      housekeeping?: WordHousekeepingCounts;
    }
  | { ok: false; reason: "output-mismatch" | "package-growth" };

interface WordComparison {
  ok: boolean;
  adjustments: WordApplyAdjustment[];
  housekeeping?: WordHousekeepingCounts;
}

const hidden = (
  counts: WordHousekeepingCounts | undefined,
): { housekeeping?: WordHousekeepingCounts } =>
  counts && Object.keys(counts).length ? { housekeeping: counts } : {};

/** The only check for compiling and submitting a plan; write verification extends it. */
export function verifyWordPlanOutput(
  plan: WordDocumentPlan,
  before: WordAuthoringSnapshot,
  after: WordAuthoringSnapshot,
): boolean {
  return comparePlanOutput(plan, before, after, "strict").ok;
}

/** After an import or body write: strict first, then the content tier for Word's own bookkeeping.
 * Duplicated customXml or custom properties fail whatever the comparison says. */
export function verifyWordPlanWrite(
  plan: WordDocumentPlan,
  before: WordAuthoringSnapshot,
  after: WordAuthoringSnapshot,
): WordWriteVerification {
  if (wordPackageGrew(before.ooxml, after.ooxml))
    return { ok: false, reason: "package-growth" };
  let expected: WordAuthoringSnapshot | undefined;
  const compiled = () =>
    (expected ??= captureWordAuthoringSnapshot(
      compileWordDocumentPlan(plan, before),
      before.identity,
      "Off",
      before.fullDocument,
      "verify",
    ));
  const strict = comparePlanOutput(plan, before, after, "strict", compiled);
  if (strict.ok)
    return {
      ok: true,
      tier: "strict",
      adjustments: [],
      ...hidden(strict.housekeeping),
    };
  const content = comparePlanOutput(plan, before, after, "content", compiled);
  return content.ok
    ? {
        ok: true,
        tier: "content",
        adjustments: content.adjustments,
        ...hidden(content.housekeeping),
      }
    : { ok: false, reason: "output-mismatch" };
}

/** Restoring the saved original is an import too; it gets the same tiers and growth guard.
 * `replaced` is the complete package the restore wrote over. */
export function verifyWordRestore(
  original: WordAuthoringSnapshot,
  restored: WordAuthoringSnapshot,
  replaced?: string,
): WordWriteVerification {
  if (wordPackageGrew(original.ooxml, restored.ooxml))
    return { ok: false, reason: "package-growth" };
  const strict = compareSnapshots(
    original,
    restored,
    "strict",
    false,
    replaced,
  );
  if (strict.ok)
    return {
      ok: true,
      tier: "strict",
      adjustments: [],
      ...hidden(strict.housekeeping),
    };
  const content = compareSnapshots(
    original,
    restored,
    "content",
    true,
    replaced,
  );
  return content.ok
    ? {
        ok: true,
        tier: "content",
        adjustments: content.adjustments,
        ...hidden(content.housekeeping),
      }
    : { ok: false, reason: "output-mismatch" };
}

/** Word's spacing drift is only acceptable where the plan itself left the first paragraph's format alone. */
function firstParagraphFormatKept(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): boolean {
  const first = wordPlanOutput(plan, snapshot)[0];
  const source = snapshot.blocks[0];
  if (!first || !source) return false;
  if (first.kind === "keep")
    return (first.block as WordSourceBlock).ref === source.ref;
  const block = first.block as WordPlanBlock;
  const stable = (value: unknown): string =>
    JSON.stringify(value, (_key, v: unknown) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
              a.localeCompare(b),
            ),
          )
        : v,
    ) ?? "";
  return (
    first.kind === "replace" &&
    first.source[0] === source.ref &&
    source.type !== "native" &&
    ["paragraph", "heading", "list-item"].includes(block.type) &&
    stable("format" in block ? block.format : undefined) ===
      stable(source.format)
  );
}

function comparePlanOutput(
  plan: WordDocumentPlan,
  before: WordAuthoringSnapshot,
  after: WordAuthoringSnapshot,
  tier: WordVerifyTier,
  compiled: () => WordAuthoringSnapshot = () =>
    captureWordAuthoringSnapshot(
      compileWordDocumentPlan(plan, before),
      before.identity,
      "Off",
      before.fullDocument,
      "verify",
    ),
): WordComparison {
  const touchedNative =
    plan.entries.some(
      (e) =>
        e.kind === "replace" &&
        e.source.some(
          (ref) => before.blocks.find((b) => b.ref === ref)?.type === "native",
        ),
    ) ||
    plan.deleted.some((e) =>
      e.source.some(
        (ref) => before.blocks.find((b) => b.ref === ref)?.type === "native",
      ),
    );
  const richerBlocks = plan.entries.some(
    (e) =>
      e.kind !== "keep" &&
      e.blocks.some(
        (b) =>
          !["paragraph", "heading", "list-item"].includes(b.type) ||
          ("format" in b && b.format) ||
          b.runs?.some((r) =>
            Object.keys(r).some(
              (k) => !["text", "bold", "italic", "underline"].includes(k),
            ),
          ),
      ),
  );
  if (
    before.fullDocument ||
    plan.stories ||
    plan.sections ||
    touchedNative ||
    richerBlocks
  )
    return compareSnapshots(
      compiled(),
      after,
      tier,
      tier === "content" && firstParagraphFormatKept(plan, before),
      before.fullDocument ? before.ooxml : undefined,
    );
  const expected = wordPlanOutput(plan, before);
  const beforeNative = createNativeContentSignature(before.ooxml, BODY_READ);
  const afterNative = createNativeContentSignature(after.ooxml, BODY_READ);
  const actualBlocks = verifiedBodyBlocks(
    expected.map((e) => e.block),
    after.blocks,
    afterNative,
  );
  const ok =
    !after.issue &&
    sameWordPreservedParts(
      before.ooxml,
      after.ooxml,
      tier,
      undefined,
      BODY_READ,
    ) &&
    expected.length === actualBlocks.length &&
    expected.every((e, i) => {
      const actual = actualBlocks[i];
      return (
        (e.kind !== "keep" ||
          beforeNative((e.block as WordSourceBlock).xml) ===
            afterNative(actual.xml)) &&
        (!("runs" in e.block) ||
          !e.block.runs ||
          runSignature(e.block) === runSignature(actual)) &&
        e.block.text === actual.text &&
        e.block.type === actual.type &&
        (e.block.type !== "heading" || e.block.level === actual.level) &&
        (e.block.type !== "list-item" ||
          ((e.block.level ?? 0) === (actual.level ?? 0) &&
            e.block.ordered === actual.ordered &&
            (!e.block.list?.startsWith("existing-") ||
              e.block.list === actual.list))) &&
        (!e.block.styleRef || e.block.styleRef === actual.styleRef)
      );
    });
  // A body write has no import side effects; list definition identity is all the content tier relaxes.
  return {
    ok,
    adjustments: ok && tier === "content" ? ["numbering-identity"] : [],
    ...hidden(
      wordHousekeepingDifferences(before.housekeeping, after.housekeeping),
    ),
  };
}

export function sameWordBodyContent(
  a: WordAuthoringSnapshot,
  b: WordAuthoringSnapshot,
): boolean {
  return compareSnapshots(a, b, "strict").ok;
}

/** `replaced`: the complete package the write that produced `b` wrote over. */
function compareSnapshots(
  a: WordAuthoringSnapshot,
  b: WordAuthoringSnapshot,
  tier: WordVerifyTier,
  allowFirstParagraphSpacing = false,
  replaced?: string,
): WordComparison {
  if (a.fullDocument && b.fullDocument) {
    const failed = { ok: false, adjustments: [] };
    if (a.issue || b.issue) return failed;
    try {
      const { parts, adjustments, housekeeping } = wordFullDocumentDifferences(
        a.ooxml,
        b.ooxml,
        false,
        tier,
        allowFirstParagraphSpacing,
        replaced,
      );
      return {
        ok: !parts.length,
        adjustments: parts.length ? [] : adjustments,
        ...hidden(housekeeping),
      };
    } catch {
      return failed;
    }
  }
  const beforeNative = createNativeContentSignature(a.ooxml, BODY_READ);
  const afterNative = createNativeContentSignature(b.ooxml, BODY_READ);
  const actualBlocks = verifiedBodyBlocks(a.blocks, b.blocks, afterNative);
  const ok =
    !a.issue &&
    !b.issue &&
    sameWordPreservedParts(a.ooxml, b.ooxml, tier, undefined, BODY_READ) &&
    a.blocks.length === actualBlocks.length &&
    a.blocks.every(
      (block, i) =>
        beforeNative(block.xml) === afterNative(actualBlocks[i].xml),
    );
  return {
    ok,
    adjustments: ok && tier === "content" ? ["numbering-identity"] : [],
    ...hidden(wordHousekeepingDifferences(a.housekeeping, b.housekeeping)),
  };
}

/** Ignore Word’s empty terminal paragraph only during write verification.
 * Snapshot identity must still observe it. */
function verifiedBodyBlocks(
  expected: readonly { type: string; text: string }[],
  actual: WordSourceBlock[],
  signature: (fragment: string) => string,
): WordSourceBlock[] {
  const last = expected[expected.length - 1];
  return actual.length === expected.length + 1 &&
    (!last || last.type !== "paragraph" || last.text !== "") &&
    signature(actual[actual.length - 1].xml) ===
      signature(`<w:p xmlns:w="${W}"/>`)
    ? actual.slice(0, -1)
    : actual;
}

function runSignature(block: {
  text: string;
  runs?: {
    text: string;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
  }[];
}): string {
  const merged: { text: string; marks: string }[] = [];
  for (const run of block.runs ?? [{ text: block.text }]) {
    const marks = JSON.stringify([!!run.bold, !!run.italic, !!run.underline]);
    const previous = merged[merged.length - 1];
    if (previous?.marks === marks) previous.text += run.text;
    else merged.push({ text: run.text, marks });
  }
  return JSON.stringify(merged.filter((r) => r.text));
}

/** A cross-reference as Word writes one: begin, instruction, separator, the result run, end. The
 * result is a placeholder Word replaces when the field is updated after the write. */
function crossReferenceRuns(
  doc: Document,
  field: WordCrossReference,
  result: Element,
  properties: Element,
): Element[] {
  const run = (child: Element) => {
    const r = make(doc, "r");
    if (properties.children.length) r.append(properties.cloneNode(true));
    r.append(child);
    return r;
  };
  const marker = (type: string) => {
    const mark = make(doc, "fldChar");
    mark.setAttributeNS(W, "w:fldCharType", type);
    return run(mark);
  };
  const code = make(doc, "instrText");
  code.setAttributeNS(
    "http://www.w3.org/XML/1998/namespace",
    "xml:space",
    "preserve",
  );
  code.textContent = ` ${field.instruction.trim()} `;
  return [
    marker("begin"),
    run(code),
    marker("separate"),
    result,
    marker("end"),
  ];
}
