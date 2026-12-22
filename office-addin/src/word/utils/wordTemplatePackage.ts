import {
  PACKAGE_REL_NS,
  WORD_REL_NS,
  WORD_XML_NS,
  encodeWordXml,
  parseWordXml,
  readWordPackage,
  validateWordPackage,
  wordContentTypes,
  wordRelationshipOwner,
  wordRelationshipTarget,
  wordXmlText,
  writeWordPackage,
} from "./wordDocumentPackageCodec";

import type { WordDocumentParts } from "./wordDocumentPackageCodec";

/**
 * A Word template the user attached, applied to the open document (plan "apply template", v1):
 * the template's styles, theme, numbering, headers, footers and page setup, without its own body
 * text, for a blank document. Pure package work; the pane's tool runs the import.
 */

/** The template file itself; its sample body and pictures are dropped, so it may exceed the 4 MB
 * the import takes. */
export const MAX_WORD_TEMPLATE_BYTES = 10 * 1024 * 1024;

/** The package the import writes. The document that results is about as large, and the pane reads
 * whole documents only up to 4 MB, so later reads and writes need room (Phase 0 item 11). */
export const MAX_WORD_TEMPLATE_PACKAGE_BYTES = 2 * 1024 * 1024;

const W = WORD_XML_NS;
const R = WORD_REL_NS;
const CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const O = "urn:schemas-microsoft-com:office:office";
const DOC_MAIN =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const TEMPLATE_MAIN =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml";
const MAIN = "word/document.xml";

export type WordTemplateRefusalCode =
  | "template_unreadable"
  | "template_not_word"
  | "template_macros"
  | "template_too_large"
  | "template_unsafe"
  | "document_not_blank"
  | "document_too_large";

/** Why a template can't be applied; `message` names the way out. */
export class WordTemplateRefusal extends Error {
  constructor(
    readonly code: WordTemplateRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = "WordTemplateRefusal";
  }
}

/** What the template brings, for the card and the result; style names are as the template has
 * them. */
export interface WordTemplateSummary {
  /** Canonical names of the role styles whose definition differs from the document's. */
  changedStyles: string[];
  /** Styles the document doesn't define yet. */
  addedStyles: number;
  theme?: { name?: string; headings?: string; body?: string };
  headers: WordTemplateStoryKinds;
  footers: WordTemplateStoryKinds;
  page?: {
    widthCm: number;
    heightCm: number;
    landscape: boolean;
    marginsCm?: number[];
  };
}

export interface WordTemplateStoryKinds {
  default: boolean;
  first: boolean;
  even: boolean;
}

/** Style IDs for the roles the pane and the model write with, from the template. */
export interface WordTemplateRoleStyles {
  body?: string;
  title?: string;
  heading_1?: string;
  heading_2?: string;
  heading_3?: string;
  bullet?: string;
  number?: string;
  table?: string;
}

/** What the template has that the document doesn't get. */
export type WordTemplateLeftOut =
  | "body-text"
  | "building-blocks"
  | "embedded-fonts"
  | "linked-pictures"
  | "bound-fields"
  | "custom-xml"
  | "comments";

export interface WordTemplateBuild {
  /** The package to import, within Word's 4 MB. */
  bytes: Uint8Array;
  /** A hash of the template's styles, theme, numbering and header and footer parts. */
  hash: string;
  summary: WordTemplateSummary;
  roleStyles: WordTemplateRoleStyles;
  leftOut: WordTemplateLeftOut[];
}

// ---------------------------------------------------------------------------------------------
// Reading

/** The template's parts, or a refusal: not a Word file, macros, too large. */
export function readWordTemplate(bytes: Uint8Array): WordDocumentParts {
  if (bytes.length > MAX_WORD_TEMPLATE_BYTES)
    throw new WordTemplateRefusal(
      "template_too_large",
      `The template is larger than ${MAX_WORD_TEMPLATE_BYTES / 1024 / 1024} MB. Save it without sample pictures, or open a new document from it in Word.`,
    );
  let parts: WordDocumentParts;
  try {
    parts = readWordPackage(bytes, MAX_WORD_TEMPLATE_BYTES);
  } catch {
    throw new WordTemplateRefusal(
      "template_unreadable",
      "The file is not a Word document or template the pane can read (.docx or .dotx).",
    );
  }
  const types = wordContentTypes(parts);
  const main = types.get(MAIN) ?? "";
  if (
    /macroEnabled/i.test(main) ||
    [...types.values()].some((type) => /vbaProject|macroEnabled/i.test(type)) ||
    [...parts.keys()].some((path) =>
      /vbaProject\.bin$|vbaData\.xml$/i.test(path),
    )
  )
    throw new WordTemplateRefusal(
      "template_macros",
      "The template contains macros, which the pane never brings into a document. Use a .dotx or .docx without macros.",
    );
  if (main !== DOC_MAIN && main !== TEMPLATE_MAIN)
    throw new WordTemplateRefusal(
      "template_not_word",
      "The file is not a Word document or template (.docx or .dotx).",
    );
  if (!partOfType(parts, MAIN, "styles"))
    throw new WordTemplateRefusal(
      "template_not_word",
      "The file has no styles, so there is nothing to apply.",
    );
  return parts;
}

// ---------------------------------------------------------------------------------------------
// The open document

export type WordBlankIssue = "text" | "sections" | "headers" | "comments";

/** Why the open document is not blank, or undefined when it is: one section, no text, tables,
 * pictures, fields, notes or controls in the body, no header or footer content, no comments. */
export function wordDocumentBlankIssue(
  live: WordDocumentParts,
): WordBlankIssue | undefined {
  const doc = xml(live, MAIN);
  const body = child(doc.documentElement, "body");
  if (!body) return "text";
  const blocks = wChildren(body).filter((e) => e.localName !== "sectPr");
  for (const block of blocks) {
    if (block.localName !== "p") return "text";
    if (block.getElementsByTagNameNS(W, "sectPr").length) return "sections";
    if (!emptyStory(block)) return "text";
  }
  for (const path of storiesOf(live, MAIN, ["header", "footer"]))
    if (!emptyStory(xml(live, path).documentElement)) return "headers";
  for (const path of storiesOf(live, MAIN, ["comments"]))
    if (xml(live, path).getElementsByTagNameNS(W, "comment").length)
      return "comments";
  return undefined;
}

const CONTENT_ELEMENTS = new Set([
  "drawing",
  "pict",
  "object",
  "fldSimple",
  "fldChar",
  "instrText",
  "sdt",
  "tbl",
  "footnoteReference",
  "endnoteReference",
  "commentReference",
  "sym",
  "txbxContent",
]);

function emptyStory(root: Element): boolean {
  for (const element of Array.from(root.getElementsByTagNameNS(W, "*"))) {
    if (CONTENT_ELEMENTS.has(element.localName)) return false;
    if (element.localName === "t" && element.textContent?.trim()) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// Building the package (v1: blank document)

/**
 * The package Word imports for a blank document: the template's own package with its body
 * emptied, its main part a document, and the open document's settings, document properties and
 * task panes. Headers and footers are the effective ones of the template's last section, checked
 * against an allowlist; everything else the template carries is dropped and reported.
 */
export function buildWordTemplateForBlankDocument(
  live: WordDocumentParts,
  template: WordDocumentParts,
): WordTemplateBuild {
  const issue = wordDocumentBlankIssue(live);
  if (issue)
    throw new WordTemplateRefusal(
      "document_not_blank",
      issue === "sections"
        ? "A template can be applied only to a blank document with one section for now. Open a new blank document, apply the template there, then write."
        : "A template can be applied only to a blank document for now. Open a new blank document, apply the template there, then write; or open a new document from the template in Word.",
    );
  const leftOut = new Set<WordTemplateLeftOut>();
  const types = new Map(wordContentTypes(template));
  const out = new Map<string, Uint8Array>(template);
  out.delete("[Content_Types].xml");

  // Main part: a document, its body one empty paragraph and the effective last section.
  types.set(MAIN, DOC_MAIN);
  const doc = xml(template, MAIN);
  const body = child(doc.documentElement, "body")!;
  const sections = Array.from(body.getElementsByTagNameNS(W, "sectPr"));
  const last = wChildren(body).at(-1);
  const finalSection =
    last?.localName === "sectPr" ? last : doc.createElementNS(W, "w:sectPr");
  inheritStoryReferences(
    finalSection,
    sections.filter((s) => s !== finalSection),
  );
  const hadText = wChildren(body).some(
    (block) => block !== finalSection && !emptyStory(block),
  );
  if (hadText) leftOut.add("body-text");
  while (body.firstChild) body.firstChild.remove();
  body.append(doc.createElementNS(W, "w:p"), finalSection);
  out.set(MAIN, serialize(doc));

  // Relationships of the main part: structure and the stories the last section uses.
  const mainRels = `word/_rels/document.xml.rels`;
  const referenced = new Set(
    Array.from(finalSection.children)
      .filter(
        (e) =>
          e.namespaceURI === W &&
          /^(header|footer)Reference$/.test(e.localName),
      )
      .map((e) => e.getAttributeNS(R, "id") ?? ""),
  );
  const rels = xml(template, mainRels);
  for (const rel of relationships(rels)) {
    const type = relType(rel);
    if (type === "glossaryDocument") leftOut.add("building-blocks");
    if (type === "customXml") leftOut.add("custom-xml");
    if (type === "comments") leftOut.add("comments");
    const keep =
      KEPT_MAIN_RELATIONSHIPS.has(type) ||
      ((type === "header" || type === "footer") &&
        referenced.has(rel.getAttribute("Id") ?? ""));
    if (!keep) rel.remove();
  }
  out.set(mainRels, serialize(rels));

  // The open document's own settings, document properties and task panes.
  replaceWithLive(out, types, live, template);

  // Notes keep only their separators; the template's sample notes went with its body.
  for (const path of storiesOf(out, MAIN, ["footnotes", "endnotes"])) {
    const notes = xml(out, path);
    for (const note of Array.from(notes.documentElement.children))
      if (note.namespaceURI === W && !note.getAttributeNS(W, "type"))
        note.remove();
    out.set(path, serialize(notes));
  }

  // Embedded fonts are not imported (v1).
  for (const path of storiesOf(out, MAIN, ["fontTable"])) {
    const fonts = xml(out, path);
    const embeds = Array.from(fonts.getElementsByTagNameNS(W, "*")).filter(
      (e) => /^embed(Regular|Bold|Italic|BoldItalic)$/.test(e.localName),
    );
    if (embeds.length) leftOut.add("embedded-fonts");
    for (const embed of embeds) embed.remove();
    out.set(path, serialize(fonts));
    const fontRels = relsPath(path);
    if (out.has(fontRels)) {
      const fontRelations = xml(out, fontRels);
      for (const rel of relationships(fontRelations))
        if (relType(rel) === "font") rel.remove();
      out.set(fontRels, serialize(fontRelations));
    }
  }

  // Headers and footers: allowlisted content only.
  for (const path of storiesOf(out, MAIN, ["header", "footer"]))
    sanitizeStory(out, path, leftOut);

  prune(out, types);
  // What is left may link outside only by hyperlink.
  for (const path of out.keys())
    if (path.endsWith(".rels")) refuseExternalLinks(out, path);
  const parts = withContentTypes(out, types);
  validateWordPackage(parts);
  let bytes: Uint8Array | undefined;
  try {
    bytes = writeWordPackage(parts);
  } catch {
    bytes = undefined;
  }
  if (!bytes || bytes.length > MAX_WORD_TEMPLATE_PACKAGE_BYTES)
    throw new WordTemplateRefusal(
      "document_too_large",
      "With this template the document would be larger than 2 MB, which leaves the pane too little room to read and change it. Use a template with fewer or smaller pictures.",
    );
  return {
    bytes,
    hash: wordTemplateHash(template),
    summary: summarize(live, parts, finalSection),
    // The template's own settings: Word drops its default table style on import.
    roleStyles: wordTemplateRoleStyles(template),
    leftOut: [...leftOut],
  };
}

const KEPT_MAIN_RELATIONSHIPS = new Set([
  "styles",
  "stylesWithEffects",
  "settings",
  "webSettings",
  "fontTable",
  "theme",
  "numbering",
  "footnotes",
  "endnotes",
]);

/** For each header and footer kind the last section lacks, the latest earlier section's: Word's
 * "link to previous". */
function inheritStoryReferences(final: Element, earlier: Element[]) {
  for (const kind of ["headerReference", "footerReference"])
    for (const type of ["default", "first", "even"]) {
      const has = (section: Element) =>
        Array.from(section.children).find(
          (e) =>
            e.namespaceURI === W &&
            e.localName === kind &&
            (e.getAttributeNS(W, "type") || "default") === type,
        );
      if (has(final)) continue;
      const inherited = [...earlier].reverse().map(has).find(Boolean);
      if (inherited)
        final.insertBefore(inherited.cloneNode(true), final.firstChild);
    }
}

/** The open document's settings (with the template's layout settings), document properties and
 * task panes replace the template's. */
function replaceWithLive(
  out: Map<string, Uint8Array>,
  types: Map<string, string>,
  live: WordDocumentParts,
  template: WordDocumentParts,
) {
  const liveTypes = wordContentTypes(live);
  const copyTree = (path: string, seen = new Set<string>()) => {
    if (seen.has(path) || !live.has(path)) return;
    seen.add(path);
    out.set(path, live.get(path)!);
    types.set(path, liveTypes.get(path)!);
    const rels = relsPath(path);
    if (!live.has(rels)) {
      out.delete(rels);
      return;
    }
    out.set(rels, live.get(rels)!);
    types.set(rels, liveTypes.get(rels)!);
    for (const rel of relationships(xml(live, rels)))
      if (rel.getAttribute("TargetMode") !== "External")
        copyTree(
          wordRelationshipTarget(path, rel.getAttribute("Target") ?? ""),
          seen,
        );
  };
  // Package level: everything the open document's root relationships name, but its main part.
  out.set("_rels/.rels", live.get("_rels/.rels")!);
  types.set("_rels/.rels", liveTypes.get("_rels/.rels")!);
  for (const rel of relationships(xml(live, "_rels/.rels"))) {
    const target = wordRelationshipTarget("", rel.getAttribute("Target") ?? "");
    if (rel.getAttribute("TargetMode") !== "External" && target !== MAIN)
      copyTree(target);
  }
  // Settings: the open document's own, at the template's settings path.
  const templateSettings = partOfType(template, MAIN, "settings");
  const liveSettings = partOfType(live, MAIN, "settings");
  if (!templateSettings || !liveSettings) return;
  const settings = mergeTemplateSettings(
    xml(live, liveSettings),
    xml(template, templateSettings),
    xml(out, partOfType(out, MAIN, "styles")!),
  );
  // Note separators the settings list need the notes part; a template without one drops them.
  for (const [kind, notes] of [
    ["footnotePr", "footnotes"],
    ["endnotePr", "endnotes"],
  ])
    if (!partOfType(out, MAIN, notes))
      for (const props of wChildren(settings.documentElement).filter(
        (e) => e.localName === kind,
      ))
        for (const ref of wChildren(props).filter(
          (e) => e.localName === notes.slice(0, -1),
        ))
          ref.remove();
  out.set(templateSettings, serialize(settings));
  const liveSettingsRels = relsPath(liveSettings);
  out.delete(relsPath(templateSettings));
  if (live.has(liveSettingsRels)) {
    out.set(relsPath(templateSettings), live.get(liveSettingsRels)!);
    types.set(relsPath(templateSettings), liveTypes.get(liveSettingsRels)!);
    for (const rel of relationships(xml(live, liveSettingsRels)))
      if (rel.getAttribute("TargetMode") !== "External")
        copyTree(
          wordRelationshipTarget(
            liveSettings,
            rel.getAttribute("Target") ?? "",
          ),
        );
  }
}

/** Template settings Word keeps on import. Phase 0 item 15 (Word for Windows 16.0.20625) found
 * only evenAndOddHeaders sticks; defaultTabStop, defaultTableStyle, mirrorMargins,
 * themeFontLang, hyphenation and the compatibility mode stay the document's, so the package
 * neither sends nor promises them. */
export const WORD_TEMPLATE_SETTINGS = ["evenAndOddHeaders"] as const;

/** CT_Settings element order (ECMA-376 Part 1, 17.15.1.78). */
const SETTINGS_ORDER = [
  "writeProtection",
  "view",
  "zoom",
  "removePersonalInformation",
  "removeDateAndTime",
  "doNotDisplayPageBoundaries",
  "displayBackgroundShape",
  "printPostScriptOverText",
  "printFractionalCharacterWidth",
  "printFormsData",
  "embedTrueTypeFonts",
  "embedSystemFonts",
  "saveSubsetFonts",
  "saveFormsData",
  "mirrorMargins",
  "alignBordersAndEdges",
  "bordersDoNotSurroundHeader",
  "bordersDoNotSurroundFooter",
  "gutterAtTop",
  "hideSpellingErrors",
  "hideGrammaticalErrors",
  "activeWritingStyle",
  "proofState",
  "formsDesign",
  "attachedTemplate",
  "linkStyles",
  "stylePaneFormatFilter",
  "stylePaneSortMethod",
  "documentType",
  "mailMerge",
  "revisionView",
  "trackRevisions",
  "doNotTrackMoves",
  "doNotTrackFormatting",
  "documentProtection",
  "autoFormatOverride",
  "styleLockTheme",
  "styleLockQFSet",
  "defaultTabStop",
  "autoHyphenation",
  "consecutiveHyphenLimit",
  "hyphenationZone",
  "doNotHyphenateCaps",
  "showEnvelope",
  "summaryLength",
  "clickAndTypeStyle",
  "defaultTableStyle",
  "evenAndOddHeaders",
  "bookFoldRevPrinting",
  "bookFoldPrinting",
  "bookFoldPrintingSheets",
  "drawingGridHorizontalSpacing",
  "drawingGridVerticalSpacing",
  "displayHorizontalDrawingGridEvery",
  "displayVerticalDrawingGridEvery",
  "doNotUseMarginsForDrawingGridOrigin",
  "drawingGridHorizontalOrigin",
  "drawingGridVerticalOrigin",
  "doNotShadeFormData",
  "noPunctuationKerning",
  "characterSpacingControl",
  "printTwoOnOne",
  "strictFirstAndLastChars",
  "noLineBreaksAfter",
  "noLineBreaksBefore",
  "savePreviewPicture",
  "doNotValidateAgainstSchema",
  "saveInvalidXml",
  "ignoreMixedContent",
  "alwaysShowPlaceholderText",
  "doNotDemarcateInvalidXml",
  "saveXmlDataOnly",
  "useXSLTWhenSaving",
  "saveThroughXslt",
  "showXMLTags",
  "alwaysMergeEmptyNamespace",
  "updateFields",
  "hdrShapeDefaults",
  "footnotePr",
  "endnotePr",
  "compat",
  "docVars",
  "rsids",
  "mathPr",
  "attachedSchema",
  "themeFontLang",
  "clrSchemeMapping",
  "doNotIncludeSubdocsInStats",
  "doNotAutoCompressPictures",
  "forceUpgrade",
  "captions",
  "readModeInkLockDown",
  "smartTagType",
  "schemaLibrary",
  "shapeDefaults",
  "doNotEmbedSmartTags",
  "decimalSymbol",
  "listSeparator",
];

/** The open document's settings with the template's layout settings, in schema order. Style
 * references the template's styles don't define are dropped. */
export function mergeTemplateSettings(
  live: Document,
  template: Document,
  styles: Document,
): Document {
  const merged = live.cloneNode(true) as Document;
  const root = merged.documentElement;
  const rank = (e: Element) => {
    const index =
      e.namespaceURI === W ? SETTINGS_ORDER.indexOf(e.localName) : -1;
    return index < 0 ? SETTINGS_ORDER.length : index;
  };
  for (const name of WORD_TEMPLATE_SETTINGS) {
    for (const own of wChildren(root).filter((e) => e.localName === name))
      own.remove();
    const theirs = wChildren(template.documentElement).find(
      (e) => e.localName === name,
    );
    if (!theirs) continue;
    const copy = merged.importNode<Element>(theirs, true);
    const before = Array.from(root.children).find((e) => rank(e) > rank(copy));
    root.insertBefore(copy, before ?? null);
  }
  const styleIds = new Set(
    Array.from(styles.getElementsByTagNameNS(W, "style")).map(
      (s) => s.getAttributeNS(W, "styleId") ?? "",
    ),
  );
  for (const name of ["clickAndTypeStyle", "defaultTableStyle"])
    for (const ref of wChildren(root).filter((e) => e.localName === name))
      if (!styleIds.has(ref.getAttributeNS(W, "val") ?? "")) ref.remove();
  return merged;
}

/** Fields a template's header or footer may keep: they show page, section, style and document
 * facts and fetch nothing. */
const ALLOWED_FIELDS = new Set([
  "PAGE",
  "NUMPAGES",
  "SECTIONPAGES",
  "SECTION",
  "STYLEREF",
  "DATE",
  "TIME",
  "SAVEDATE",
  "CREATEDATE",
  "PRINTDATE",
  "FILENAME",
  "TITLE",
  "SUBJECT",
  "AUTHOR",
  "DOCPROPERTY",
]);

/** Elements that run or embed outside code, never brought in. */
const REFUSED_ELEMENTS = new Set(["object", "control", "altChunk", "subDoc"]);

/** Allowlisted header or footer: refuses fields outside the allowlist, embedded objects and
 * controls; drops pictures linked to outside files and VML source paths. */
function sanitizeStory(
  out: Map<string, Uint8Array>,
  path: string,
  leftOut: Set<WordTemplateLeftOut>,
) {
  const story = xml(out, path);
  const all = Array.from(story.getElementsByTagName("*"));
  const unsafe = (what: string) =>
    new WordTemplateRefusal(
      "template_unsafe",
      `The template's header or footer contains ${what}, which the pane does not bring into a document. Remove it from the template, or open a new document from the template in Word.`,
    );
  for (const element of all) {
    if (element.namespaceURI === W && REFUSED_ELEMENTS.has(element.localName))
      throw unsafe("an embedded object or control");
    const instruction =
      element.namespaceURI === W && element.localName === "fldSimple"
        ? element.getAttributeNS(W, "instr")
        : null;
    if (instruction !== null) {
      const name = instruction.trim().split(/\s+/)[0]?.toUpperCase() ?? "";
      if (
        /\\\\|https?:|file:/i.test(instruction) ||
        (name && !ALLOWED_FIELDS.has(name))
      )
        throw unsafe(`a ${name || "complex"} field`);
    }
    if (element.namespaceURI === W && element.localName === "dataBinding")
      leftOut.add("bound-fields");
  }
  // Complex field instructions can span runs; check them joined per field.
  let instruction = "";
  for (const element of all) {
    if (element.namespaceURI !== W) continue;
    if (element.localName === "fldChar") {
      const type = element.getAttributeNS(W, "fldCharType");
      if (type === "begin") instruction = "";
      else if (type === "separate" || type === "end") {
        const name = instruction.trim().split(/\s+/)[0]?.toUpperCase() ?? "";
        if (name && !ALLOWED_FIELDS.has(name)) throw unsafe(`a ${name} field`);
        if (/\\\\|https?:|file:/i.test(instruction))
          throw unsafe("a field that links outside");
        instruction = "";
      }
    } else if (element.localName === "instrText")
      instruction += element.textContent ?? "";
  }
  // Pictures and shapes linked to outside files go; their relationships with them.
  const rels = relsPath(path);
  const external = new Set<string>();
  if (out.has(rels))
    for (const rel of relationships(xml(out, rels)))
      if (
        rel.getAttribute("TargetMode") === "External" &&
        relType(rel) !== "hyperlink"
      )
        external.add(rel.getAttribute("Id") ?? "");
  for (const element of Array.from(story.getElementsByTagName("*"))) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.namespaceURI === O && attribute.localName === "href")
        element.removeAttributeNode(attribute);
      else if (
        attribute.namespaceURI === R &&
        external.has(attribute.value) &&
        element.isConnected
      ) {
        const run =
          ancestor(element, "r") ?? ancestor(element, "drawing") ?? element;
        run.remove();
        leftOut.add("linked-pictures");
      }
    }
  }
  if (story.getElementsByTagNameNS(A, "blip").length)
    for (const blip of Array.from(story.getElementsByTagNameNS(A, "blip")))
      if (blip.hasAttributeNS(R, "link") && !blip.hasAttributeNS(R, "embed")) {
        (ancestor(blip, "r") ?? blip).remove();
        leftOut.add("linked-pictures");
      }
  out.set(path, serialize(story));
  if (out.has(rels)) {
    const relations = xml(out, rels);
    for (const rel of relationships(relations))
      if (external.has(rel.getAttribute("Id") ?? "")) rel.remove();
    out.set(rels, serialize(relations));
  }
}

/** Kept parts other than headers and footers may reach outside only by hyperlink. */
function refuseExternalLinks(out: Map<string, Uint8Array>, path: string) {
  for (const rel of relationships(xml(out, path)))
    if (
      rel.getAttribute("TargetMode") === "External" &&
      !["hyperlink", "attachedTemplate"].includes(relType(rel))
    )
      throw new WordTemplateRefusal(
        "template_unsafe",
        "The template links to outside files from its styles, numbering or theme, which the pane does not bring into a document.",
      );
}

/** Drop every part no relationship reaches from the package root. */
function prune(out: Map<string, Uint8Array>, types: Map<string, string>) {
  const reached = new Set<string>(["_rels/.rels"]);
  const visit = (owner: string) => {
    const rels = relsPath(owner);
    if (!out.has(rels)) return;
    reached.add(rels);
    for (const rel of relationships(xml(out, rels))) {
      if (rel.getAttribute("TargetMode") === "External") continue;
      const target = wordRelationshipTarget(
        owner,
        rel.getAttribute("Target") ?? "",
      );
      if (reached.has(target) || !out.has(target)) continue;
      reached.add(target);
      visit(target);
    }
  };
  for (const rel of relationships(xml(out, "_rels/.rels"))) {
    if (rel.getAttribute("TargetMode") === "External") continue;
    const target = wordRelationshipTarget("", rel.getAttribute("Target") ?? "");
    if (!out.has(target)) continue;
    reached.add(target);
    visit(target);
  }
  for (const path of [...out.keys()])
    if (!reached.has(path)) {
      out.delete(path);
      types.delete(path);
    }
}

function withContentTypes(
  out: Map<string, Uint8Array>,
  types: Map<string, string>,
): Map<string, Uint8Array> {
  const doc = document.implementation.createDocument(CT_NS, "Types");
  for (const path of [...out.keys()].sort()) {
    const type = types.get(path);
    if (!type) throw new Error(`Missing content type: ${path}`);
    const override = doc.createElementNS(CT_NS, "Override");
    override.setAttribute("PartName", `/${path}`);
    override.setAttribute("ContentType", type);
    doc.documentElement.append(override);
  }
  return new Map([["[Content_Types].xml", serialize(doc)], ...out]);
}

// ---------------------------------------------------------------------------------------------
// What the template brings

/** The roles' style IDs in a package, by canonical style name. */
export function wordTemplateRoleStyles(
  parts: WordDocumentParts,
): WordTemplateRoleStyles {
  const stylesPath = partOfType(parts, MAIN, "styles");
  if (!stylesPath) return {};
  const byName = styleIdsByName(xml(parts, stylesPath));
  const roles: WordTemplateRoleStyles = {};
  const set = (role: keyof WordTemplateRoleStyles, name: string) => {
    const id = byName.get(name);
    if (id) roles[role] = id;
  };
  set("body", "normal");
  set("title", "title");
  set("heading_1", "heading 1");
  set("heading_2", "heading 2");
  set("heading_3", "heading 3");
  set("bullet", "list bullet");
  set("number", "list number");
  const settingsPath = partOfType(parts, MAIN, "settings");
  const table =
    settingsPath &&
    wChildren(xml(parts, settingsPath).documentElement)
      .find((e) => e.localName === "defaultTableStyle")
      ?.getAttributeNS(W, "val");
  if (table && [...byName.values()].includes(table)) roles.table = table;
  return roles;
}

const ROLE_NAMES = [
  "normal",
  "title",
  "heading 1",
  "heading 2",
  "heading 3",
  "list bullet",
  "list number",
  "header",
  "footer",
];

function summarize(
  live: WordDocumentParts,
  parts: WordDocumentParts,
  section: Element,
): WordTemplateSummary {
  const liveStylesPath = partOfType(live, MAIN, "styles");
  const liveStyles = liveStylesPath
    ? stylesByName(xml(live, liveStylesPath))
    : new Map();
  const theirs = stylesByName(xml(parts, partOfType(parts, MAIN, "styles")!));
  const canonical = (e: Element) => normalizedStyle(e);
  const changedStyles = ROLE_NAMES.filter((name) => {
    const template = theirs.get(name);
    if (!template) return false;
    const own = liveStyles.get(name);
    return !own || canonical(own) !== canonical(template);
  });
  const addedStyles = [...theirs.keys()].filter(
    (name) => !liveStyles.has(name),
  ).length;
  const kinds = (kind: string): WordTemplateStoryKinds => {
    const types = new Set(
      Array.from(section.children)
        .filter((e) => e.namespaceURI === W && e.localName === kind)
        .map((e) => e.getAttributeNS(W, "type") || "default"),
    );
    return {
      default: types.has("default"),
      first: types.has("first"),
      even: types.has("even"),
    };
  };
  const themePath = partOfType(parts, MAIN, "theme");
  let theme: WordTemplateSummary["theme"];
  if (themePath) {
    const doc = xml(parts, themePath);
    const font = (kind: string) =>
      doc
        .getElementsByTagNameNS(A, kind)[0]
        ?.getElementsByTagNameNS(A, "latin")[0]
        ?.getAttribute("typeface") || undefined;
    theme = {
      name: doc.documentElement.getAttribute("name") || undefined,
      headings: font("majorFont"),
      body: font("minorFont"),
    };
  }
  const size = child(section, "pgSz");
  const margins = child(section, "pgMar");
  const cm = (twips: string | null | undefined) =>
    Math.round((Number(twips) / 1440) * 2.54 * 10) / 10;
  const page =
    size?.getAttributeNS(W, "w") && size.getAttributeNS(W, "h")
      ? {
          widthCm: cm(size.getAttributeNS(W, "w")),
          heightCm: cm(size.getAttributeNS(W, "h")),
          landscape: size.getAttributeNS(W, "orient") === "landscape",
          ...(margins
            ? {
                marginsCm: ["top", "right", "bottom", "left"].map((side) =>
                  cm(margins.getAttributeNS(W, side)),
                ),
              }
            : {}),
        }
      : undefined;
  return {
    changedStyles,
    addedStyles,
    ...(theme ? { theme } : {}),
    headers: kinds("headerReference"),
    footers: kinds("footerReference"),
    ...(page ? { page } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Checking an import by role

/**
 * What differs, for the user, between the package the pane imported and the document Word holds
 * afterwards; empty when the template arrived. Word rewrites a template import throughout
 * (relationship ids, numbering ids, fontTable, settings, theme colour hints, linked character
 * styles, Phase 0 item 14), so this compares by role: each template style's paragraph formatting
 * and numbering exactly, its run, table and conditional formatting as a subset (Word adds the
 * run defaults it keeps), the theme's fonts and colours, the last section's page setup and its
 * headers and footers by kind (text, pictures, fields), odd and even pages, and a blank body.
 */
export function verifyWordTemplateImport(
  expected: WordDocumentParts,
  actual: WordDocumentParts,
): string[] {
  const issues: string[] = [];
  const stylesOf = (parts: WordDocumentParts) => {
    const path = partOfType(parts, MAIN, "styles");
    return path ? stylesByName(xml(parts, path)) : new Map<string, Element>();
  };
  const expectedStyles = stylesOf(expected);
  const actualStyles = stylesOf(actual);
  const nameOfId = (styles: Map<string, Element>, id: string | null) => {
    for (const [name, style] of styles)
      if (style.getAttributeNS(W, "styleId") === id) return name;
    return id ?? "";
  };
  for (const [name, style] of expectedStyles) {
    const label = child(style, "name")?.getAttributeNS(W, "val") ?? name;
    const own = actualStyles.get(name);
    if (!own) {
      issues.push(`style ${label}: missing`);
      continue;
    }
    const basedOn = (map: Map<string, Element>, e: Element) =>
      nameOfId(map, child(e, "basedOn")?.getAttributeNS(W, "val") ?? null);
    if (basedOn(expectedStyles, style) !== basedOn(actualStyles, own))
      issues.push(`style ${label}: based on another style`);
    if (!sameParagraphFormat(expected, style, actual, own))
      issues.push(`style ${label}: paragraph formatting`);
    for (const part of ["rPr", "tblPr", "trPr", "tcPr"])
      if (!contains(child(own, part), child(style, part)))
        issues.push(
          `style ${label}: ${part === "rPr" ? "font" : "table"} formatting`,
        );
    for (const conditional of wChildren(style).filter(
      (e) => e.localName === "tblStylePr",
    )) {
      const type = conditional.getAttributeNS(W, "type");
      const mine = wChildren(own).find(
        (e) =>
          e.localName === "tblStylePr" && e.getAttributeNS(W, "type") === type,
      );
      if (!contains(mine, conditional))
        issues.push(`style ${label}: table ${type ?? ""} formatting`);
    }
  }
  const theme = (parts: WordDocumentParts) => {
    const path = partOfType(parts, MAIN, "theme");
    if (!path) return undefined;
    const doc = xml(parts, path);
    const colours = doc.getElementsByTagNameNS(A, "clrScheme")[0];
    const fonts = (kind: string) =>
      doc
        .getElementsByTagNameNS(A, kind)[0]
        ?.getElementsByTagNameNS(A, "latin")[0]
        ?.getAttribute("typeface") ?? "";
    return {
      colours: colours ? canonical(colours, ["lastClr"]) : "",
      fonts: `${fonts("majorFont")}|${fonts("minorFont")}`,
    };
  };
  const theirTheme = theme(expected);
  const myTheme = theme(actual);
  if (theirTheme && theirTheme.colours !== myTheme?.colours)
    issues.push("theme colours");
  if (theirTheme && theirTheme.fonts !== myTheme?.fonts)
    issues.push("theme fonts");
  const lastSection = (parts: WordDocumentParts) => {
    const body = child(xml(parts, MAIN).documentElement, "body");
    const last = body && wChildren(body).at(-1);
    return last?.localName === "sectPr" ? last : undefined;
  };
  const theirSection = lastSection(expected);
  const mySection = lastSection(actual);
  const samePage = ["pgSz", "pgMar", "cols", "titlePg", "pgBorders"].every(
    (name) => {
      const theirs = theirSection && child(theirSection, name);
      const mine = mySection && child(mySection, name);
      return !theirs || (!!mine && subsumes(mine, theirs));
    },
  );
  if (!samePage) issues.push("page setup");
  for (const kind of ["header", "footer"])
    for (const type of ["default", "first", "even"]) {
      const theirs = storySignature(expected, theirSection, kind, type);
      const mine = storySignature(actual, mySection, kind, type);
      if (theirs !== mine)
        issues.push(
          `${kind} (${type === "default" ? "all pages" : type === "first" ? "first page" : "even pages"})`,
        );
    }
  const oddEven = (parts: WordDocumentParts) => {
    const path = partOfType(parts, MAIN, "settings");
    return (
      !!path && !!child(xml(parts, path).documentElement, "evenAndOddHeaders")
    );
  };
  if (oddEven(expected) && !oddEven(actual))
    issues.push("different odd and even pages");
  const body = child(xml(actual, MAIN).documentElement, "body");
  if (
    !body ||
    wChildren(body).some(
      (block) => block.localName !== "sectPr" && !emptyStory(block),
    )
  )
    issues.push("the document's text");
  return issues;
}

/** An element as attributes and children, order-independent, without the attributes named. */
function canonical(element: Element, ignore: string[] = []): string {
  const attributes = Array.from(element.attributes)
    .filter(
      (a) =>
        !ignore.includes(a.localName) &&
        a.prefix !== "xmlns" &&
        a.name !== "xmlns",
    )
    .map((a) => `${a.localName}=${a.value}`)
    .sort()
    .join(",");
  const children = Array.from(element.children)
    .map((c) => canonical(c, ignore))
    .sort()
    .join("");
  const text = element.children.length
    ? ""
    : (element.textContent ?? "").trim();
  return `<${element.localName} ${attributes}>${text}${children}</>`;
}

/** Every child of `expected` is in `actual`, with at least its attributes; `actual` may have more
 * (Word adds the run defaults it keeps, and attributes such as eastAsia fonts). */
function contains(
  actual: Element | undefined,
  expected: Element | undefined,
): boolean {
  if (!expected) return true;
  if (!actual) return !wChildren(expected).length;
  // Repeated children (tab stops) match any of their kind, not only the first.
  return wChildren(expected).every((e) =>
    wChildren(actual).some(
      (m) => m.localName === e.localName && subsumes(m, e),
    ),
  );
}

/** `actual` has every attribute of `expected` with its value, and every child, recursively. */
function subsumes(actual: Element, expected: Element): boolean {
  if (actual.localName !== expected.localName) return false;
  for (const attribute of Array.from(expected.attributes)) {
    if (attribute.prefix === "xmlns" || attribute.name === "xmlns") continue;
    const value = attribute.namespaceURI
      ? actual.getAttributeNS(attribute.namespaceURI, attribute.localName)
      : actual.getAttribute(attribute.name);
    if (value !== attribute.value) return false;
  }
  return contains(actual, expected) || !wChildren(expected).length;
}

/** The same paragraph properties, nothing added (Word's indent 0 on numbered styles is a fault);
 * numbering compares by the level it resolves to, as Word renumbers its ids. */
function sameParagraphFormat(
  expectedParts: WordDocumentParts,
  expected: Element,
  actualParts: WordDocumentParts,
  actual: Element,
): boolean {
  const props = (style: Element) => {
    const pPr = child(style, "pPr");
    return pPr
      ? wChildren(pPr).filter(
          (e) => e.localName !== "numPr" && e.localName !== "rPr",
        )
      : [];
  };
  const theirLevel = numberingLevel(expectedParts, expected);
  const myLevel = numberingLevel(actualParts, actual);
  // Word drops a numbered style's own indent when it equals its level's: the look is the same.
  const levelProps = theirLevel && child(theirLevel, "pPr");
  const levelIndent = levelProps && child(levelProps, "ind");
  const redundant = (e: Element) =>
    e.localName === "ind" &&
    !!levelIndent &&
    subsumes(levelIndent, e) &&
    subsumes(e, levelIndent);
  const theirs = props(expected);
  const mine = props(actual);
  // Nothing added: Word's indent 0 on numbered styles shows as an added w:ind.
  if (
    mine.some((own) => !theirs.some((e) => e.localName === own.localName)) ||
    !theirs.every((e) => {
      const own = mine.find((m) => m.localName === e.localName);
      return own ? subsumes(own, e) : redundant(e);
    })
  )
    return false;
  if (!theirLevel || !myLevel) return theirLevel === myLevel;
  return ["numFmt", "lvlText", "start", "pPr"].every((name) => {
    const e = child(theirLevel, name);
    const own = child(myLevel, name);
    return !e || (!!own && subsumes(own, e));
  });
}

/** The numbering level a style's numPr resolves to, or undefined without one. */
function numberingLevel(
  parts: WordDocumentParts,
  style: Element,
): Element | undefined {
  const pPr = child(style, "pPr");
  const numPr = pPr && child(pPr, "numPr");
  if (!numPr) return undefined;
  const numId = child(numPr, "numId")?.getAttributeNS(W, "val");
  const ilvl = child(numPr, "ilvl")?.getAttributeNS(W, "val") ?? "0";
  const path = partOfType(parts, MAIN, "numbering");
  if (!numId || numId === "0" || !path) return undefined;
  const numbering = xml(parts, path).documentElement;
  const num = wChildren(numbering).find(
    (e) => e.localName === "num" && e.getAttributeNS(W, "numId") === numId,
  );
  const abstractId =
    num && child(num, "abstractNumId")?.getAttributeNS(W, "val");
  const abstract = wChildren(numbering).find(
    (e) =>
      e.localName === "abstractNum" &&
      e.getAttributeNS(W, "abstractNumId") === abstractId,
  );
  const lvl =
    (num &&
      wChildren(num)
        .filter((e) => e.localName === "lvlOverride")
        .find((e) => e.getAttributeNS(W, "ilvl") === ilvl)
        ?.getElementsByTagNameNS(W, "lvl")[0]) ??
    (abstract &&
      wChildren(abstract).find(
        (e) => e.localName === "lvl" && e.getAttributeNS(W, "ilvl") === ilvl,
      ));
  return lvl;
}

/** A header or footer as the user sees it: its text, pictures and field names. */
function storySignature(
  parts: WordDocumentParts,
  section: Element | undefined,
  kind: string,
  type: string,
): string {
  const reference = section
    ? wChildren(section).find(
        (e) =>
          e.localName === `${kind}Reference` &&
          (e.getAttributeNS(W, "type") || "default") === type,
      )
    : undefined;
  if (!reference) return "";
  const id = reference.getAttributeNS(R, "id");
  const rel = relationships(xml(parts, relsPath(MAIN))).find(
    (r) => r.getAttribute("Id") === id,
  );
  const path =
    rel && wordRelationshipTarget(MAIN, rel.getAttribute("Target") ?? "");
  if (!path || !parts.has(path)) return "missing";
  const story = xml(parts, path);
  // Field results are Word's to update (a page number), so only the text around them counts.
  let text = "";
  const open: boolean[] = [];
  for (const e of Array.from(story.getElementsByTagNameNS(W, "*"))) {
    if (e.localName === "fldChar") {
      const kind = e.getAttributeNS(W, "fldCharType");
      if (kind === "begin") open.push(false);
      else if (kind === "separate" && open.length) open[open.length - 1] = true;
      else if (kind === "end") open.pop();
    } else if (
      e.localName === "t" &&
      !open.some(Boolean) &&
      !ancestor(e, "fldSimple")
    )
      text += e.textContent ?? "";
  }
  text = text.replace(/\s+/g, " ").trim();
  const pictures =
    story.getElementsByTagNameNS(W, "drawing").length +
    story.getElementsByTagNameNS(W, "pict").length;
  const fields = [
    Array.from(story.getElementsByTagNameNS(W, "instrText"))
      .map((e) => e.textContent ?? "")
      .join(""),
    ...Array.from(story.getElementsByTagNameNS(W, "fldSimple")).map(
      (e) => e.getAttributeNS(W, "instr") ?? "",
    ),
  ]
    .join(" ")
    .split(/\s+/)
    .filter((word) => ALLOWED_FIELDS.has(word.toUpperCase()))
    .map((word) => word.toUpperCase())
    .sort()
    .join(" ");
  return `${text}|${pictures}|${fields}`;
}

/** The canonical, locale-independent style name Word goes by: the w:name before any alias. */
export function wordCanonicalStyleName(style: Element): string {
  return (
    child(style, "name")
      ?.getAttributeNS(W, "val")
      ?.split(",", 1)[0]
      .trim()
      .toLowerCase() ?? ""
  );
}

function stylesByName(styles: Document): Map<string, Element> {
  const map = new Map<string, Element>();
  for (const style of Array.from(styles.getElementsByTagNameNS(W, "style"))) {
    const name = wordCanonicalStyleName(style);
    if (name && !map.has(name)) map.set(name, style);
  }
  return map;
}

function styleIdsByName(styles: Document): Map<string, string> {
  return new Map(
    [...stylesByName(styles)].map(([name, style]) => [
      name,
      style.getAttributeNS(W, "styleId") ?? "",
    ]),
  );
}

/** A style's definition without its ID and Word's bookkeeping, for comparing two documents. */
function normalizedStyle(style: Element): string {
  const copy = style.cloneNode(true) as Element;
  copy.removeAttributeNS(W, "styleId");
  for (const e of Array.from(copy.getElementsByTagNameNS(W, "*")))
    if (
      [
        "rsid",
        "uiPriority",
        "unhideWhenUsed",
        "semiHidden",
        "qFormat",
      ].includes(e.localName)
    )
      e.remove();
  return new XMLSerializer().serializeToString(copy).replace(/\s+/g, " ");
}

/** A hash of what the template applies, to know a template already applied in this pane. */
export function wordTemplateHash(template: WordDocumentParts): string {
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57;
  const paths = ["styles", "theme", "numbering"]
    .map((type) => partOfType(template, MAIN, type))
    .concat(storiesOf(template, MAIN, ["header", "footer"]))
    .filter((p): p is string => !!p)
    .sort();
  for (const path of paths)
    for (const byte of template.get(path) ?? []) {
      h1 = Math.imul(h1 ^ byte, 2654435761);
      h2 = Math.imul(h2 ^ byte, 1597334677);
    }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// ---------------------------------------------------------------------------------------------
// Helpers

function xml(parts: WordDocumentParts, path: string): Document {
  const bytes = parts.get(path);
  if (!bytes) throw new Error(`Missing part: ${path}`);
  return parseWordXml(wordXmlText(bytes));
}

function serialize(doc: Document): Uint8Array {
  return encodeWordXml(new XMLSerializer().serializeToString(doc));
}

function relsPath(path: string): string {
  const slash = path.lastIndexOf("/");
  return `${path.slice(0, slash + 1)}_rels/${path.slice(slash + 1)}.rels`;
}

function relationships(rels: Document): Element[] {
  return Array.from(rels.documentElement.children).filter(
    (e) => e.namespaceURI === PACKAGE_REL_NS && e.localName === "Relationship",
  );
}

/** The last segment of a relationship type: "styles", "header", "glossaryDocument". */
function relType(rel: Element): string {
  return (rel.getAttribute("Type") ?? "").split("/").pop() ?? "";
}

function partOfType(
  parts: WordDocumentParts,
  owner: string,
  type: string,
): string | undefined {
  return storiesOf(parts, owner, [type])[0];
}

function storiesOf(
  parts: WordDocumentParts,
  owner: string,
  kinds: string[],
): string[] {
  const rels = relsPath(owner);
  if (!parts.has(rels)) return [];
  return relationships(xml(parts, rels))
    .filter(
      (rel) =>
        rel.getAttribute("TargetMode") !== "External" &&
        kinds.includes(relType(rel)),
    )
    .map((rel) =>
      wordRelationshipTarget(owner, rel.getAttribute("Target") ?? ""),
    )
    .filter((path) => parts.has(path));
}

function wChildren(element: Element): Element[] {
  return Array.from(element.children).filter((e) => e.namespaceURI === W);
}

function child(element: Element, name: string): Element | undefined {
  return wChildren(element).find((e) => e.localName === name);
}

function ancestor(element: Element, name: string): Element | undefined {
  for (let e = element.parentElement; e; e = e.parentElement)
    if (e.namespaceURI === W && e.localName === name) return e;
  return undefined;
}

// Re-exported for the tool and its tests.
export { wordRelationshipOwner };
