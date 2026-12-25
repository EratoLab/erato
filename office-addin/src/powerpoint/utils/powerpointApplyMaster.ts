import { powerpointApprovalPreview } from "./powerpointApprovalPreview";
import { cardChangeCount } from "./powerpointCardItems";
import { POWERPOINT_CHANGE_ACTIONS } from "./powerpointChanges";
import { bytesToBase64, plainFileId } from "./powerpointGeneratedFile";
import { layoutKeepers, missingLayoutWarning } from "./powerpointKeepLayouts";
import { layoutRoles } from "./powerpointLayoutRoles";
import { fillKeys, placeholdersOf, readShapes } from "./powerpointLayouts";
import { powerpointLimit } from "./powerpointLimits";
import {
  readPptxLayouts,
  readPptxMasterThemes,
  readPptxSlideLayouts,
  readPptxSlideList,
} from "./powerpointPackage";
import { runPowerPoint } from "./powerpointRun";
import {
  CARRIER_TAG,
  TemplateFileError,
  buildTemplateFile,
} from "./powerpointTemplateFile";
import { rememberAppliedMaster } from "./powerpointTemplateTool";
import { bytesSource, openOfficeZip } from "../../utils/officeZipReader";

import type { PowerPointApprovalPreview } from "./powerpointApprovalPreview";
import type { CardItem } from "./powerpointCardItems";
import type { DeckState } from "./powerpointChangeValidation";
import type {
  PowerPointApplyResult,
  PowerPointSlideReport,
} from "./powerpointChangeWrite";
import type {
  PowerPointChange,
  PowerPointChangeIssue,
} from "./powerpointChanges";
import type { FileDownloader } from "./powerpointGeneratedFile";
import type { Size } from "./powerpointLayoutFrame";
import type { LayoutRole } from "./powerpointLayoutRoles";
import type { LayoutAnalysis } from "./powerpointLayouts";
import type { PptxLayoutTwin } from "./powerpointPackage";
import type { TemplateCopyLayout } from "./powerpointTemplateTool";

/**
 * apply_master: the presentation takes the slide master of a file of the chat, as its own step on
 * its own card. Measured on PowerPoint for Windows 16.0.20625 (2026-12-18):
 * - an insert that keeps source formatting brings the file's master in whole, every layout,
 *   picture and tag unchanged; inserting the same master again reuses it;
 * - master ids are renumbered by the import, so the new master is read from the slide that
 *   carried it in, never told by its id or name;
 * - a master no slide sits on goes with the last slide that did, preserve or not, so the carrier
 *   is deleted only once the deck's slides sit on the new master;
 * - an old master stays while unused; adding and deleting a slide on it makes PowerPoint drop it;
 * - the insert drops every layout's `preserve`, so a layout goes with the last slide deleted from
 *   it, the carrier's included; slides leave a layout by moving off it (2026-12-24,
 *   powerpointKeepLayouts);
 * - applyLayout across masters keeps text, notes and the hidden state, but brings back the
 *   placeholders a slide's user had deleted, empty;
 * - pageSetup applies width and height as two "ensure fit" steps: slide-level shapes with their
 *   own box shrink to s² and are centred, explicit font sizes too, and table cells get explicit
 *   sizes. The write puts each back at s of what it was (owner decision: resize and compensate);
 *   chart text, which Office.js cannot write, keeps its size.
 */

/** Slide sizes this close count as the same. */
const SAME_SIZE_PT = 0.5;
/** Aspect ratios this close count as the same. */
const SAME_ASPECT = 0.01;
/** A box within this many points of the expected one counts as it. */
const BOX_PT = 1.5;
const MAX_LISTED = 8;

export interface MasterFileLayout {
  sldLayoutId: string;
  name: string;
  role: LayoutRole | null;
  /** <p:sldLayout type>, "cust" where absent; null where not read. */
  type: string | null;
  /** Its place in the master's layout list, from 0. */
  index: number;
  /** The layout's part in the file, as slides built on the file name it. */
  part: string;
  /** Its text placeholders (body, content, subtitle). */
  texts: number;
  twin: PptxLayoutTwin;
}

/** What an apply_master needs from the file: its master's layouts and the carrier that brings it in. */
export interface MasterFile {
  fileId: string;
  name: string;
  masterName: string;
  slideSize: Size | null;
  layouts: MasterFileLayout[];
  /** One empty slide on the master's first layout, tagged as the carrier, as base64. */
  carrier: string;
  bytes: number;
}

export type MasterFileCheck =
  | { ok: true; file: MasterFile }
  | { ok: false; code: PowerPointChangeIssue["code"]; message: string };

export interface ApplyMasterSlide {
  slideId: string;
  /** The slide's layout before the change. */
  from: string;
  layout: MasterFileLayout;
  /** The new layout has fewer text placeholders: what the others hold stays where it is. */
  leavesText: boolean;
  /** Layouts that fit the slide as well; it took the master's first of them. */
  alternatives: MasterFileLayout[];
}

/** An accepted apply_master with what its write and its card need. */
export interface ApplyMasterDraft {
  op: "apply_master";
  index: number;
  file: MasterFile;
  slides: ApplyMasterSlide[];
  sizeBefore: Size;
  sizeAfter: Size;
  /** The deck's masters before the change; those no slide uses afterwards go. */
  mastersBefore: { id: string; name: string }[];
  /**
   * The masters the card says go, by id: the deck's, but the one the deck already holds as this
   * file's (an earlier, stopped apply_master in this chat, or its leftover slides' master).
   */
  oldMasters: { id: string; name: string }[];
  /** Pane carriers an earlier apply_master left behind, deleted first. */
  leftovers: string[];
  /** Carriers an earlier apply_master left that hold content now: they stay, as slides. */
  keptCarriers: string[];
}

const sameSize = (a: Size, b: Size) =>
  Math.abs(a.width - b.width) <= SAME_SIZE_PT &&
  Math.abs(a.height - b.height) <= SAME_SIZE_PT;
const aspectOf = (size: Size) => size.width / size.height;
/** Model-facing English counts, as the write's other results word them. */
const count = (n: number, one: string, other: string) =>
  `${n} ${n === 1 ? one : other}`;
const pt = (value: number) => `${Math.round(value * 10) / 10}`;
const sizeText = (size: Size) => `${pt(size.width)} × ${pt(size.height)} pt`;

/** Downloads the file once and reads its master's layouts and roles, and builds the carrier. */
export async function checkMasterFile(
  fileId: string,
  download: FileDownloader,
  signal?: AbortSignal,
): Promise<MasterFileCheck> {
  const maxKb = powerpointLimit("kb_per_master_file");
  const got = await download(plainFileId(fileId), maxKb * 1024, signal);
  if (!got.ok)
    return got.tooLarge
      ? {
          ok: false,
          code: "file_too_large",
          message: `The file is over powerpoint_limits.kb_per_master_file = ${maxKb} KB. Tell the user to open the master file as the presentation and ask again there.`,
        }
      : {
          ok: false,
          code: "file_not_found",
          message: `The file could not be downloaded (${got.reason}). Use the id of a PPTX or POTX file of this chat.`,
        };
  const notMaster = {
    ok: false as const,
    code: "file_not_pptx" as const,
    message:
      "The file is not a PowerPoint presentation or template (PPTX, POTX) with a slide master.",
  };
  try {
    const zip = await openOfficeZip(bytesSource(got.file.bytes));
    const masters = await readPptxMasterThemes(zip);
    if (masters.length === 0) return notMaster;
    const limits = {
      maxPictureBytes: maxKb * 1024,
      maxPicturesBytes: maxKb * 1024,
    };
    let chosen = masters[0];
    let build = await buildTemplateFile(zip, chosen.sldMasterId, limits, {
      carrier: true,
    });
    if (masters.length > 1) {
      // Several masters: the one the file's first slide is on; without slides, no guess.
      const [first] = await readPptxSlideList(zip);
      const [ref] = first
        ? await readPptxSlideLayouts(zip, [first.part]).catch(() => [])
        : [];
      let found = false;
      for (const master of masters) {
        const candidate =
          master === chosen
            ? build
            : await buildTemplateFile(zip, master.sldMasterId, limits, {
                carrier: true,
              });
        if (
          ref &&
          candidate.layouts.some((layout) => layout.part === ref.part)
        ) {
          chosen = master;
          build = candidate;
          found = true;
          break;
        }
      }
      if (!found)
        return {
          ok: false,
          code: "master_unclear",
          message: `The file holds ${masters.length} slide masters (${masters
            .map((master) => `"${master.theme?.name ?? master.sldMasterId}"`)
            .join(
              ", ",
            )}) and no slide that tells which one is meant. Ask the user which master to use, or for a file with that master alone.`,
        };
    }
    const read = await readPptxLayouts(
      zip,
      build.layouts.map((layout) => layout.sldLayoutId),
    );
    const roles = layoutRoles(
      build.layouts.map((layout) => ({
        type: read.layouts.get(layout.sldLayoutId)?.type ?? null,
        placeholders: layout.placeholders,
      })),
      read.slideSize,
    );
    return {
      ok: true,
      file: {
        fileId: plainFileId(fileId),
        name: got.file.name,
        masterName: chosen.theme?.name ?? "",
        slideSize: read.slideSize,
        layouts: build.layouts.map((layout, index) => ({
          sldLayoutId: layout.sldLayoutId,
          name: layout.name,
          role: roles[index] ?? null,
          type: read.layouts.get(layout.sldLayoutId)?.type ?? null,
          index,
          part: layout.part,
          twin: layout.twin,
          texts: textCount(layout.placeholders),
        })),
        carrier: bytesToBase64(build.bytes),
        bytes: build.bytes.length,
      },
    };
  } catch (error) {
    return error instanceof TemplateFileError
      ? {
          ok: false,
          code: "file_not_pptx",
          message: `The file's master cannot be used: ${error.message}.`,
        }
      : notMaster;
  }
}

/**
 * Roles of the deck's layouts, each master's layouts scored together in its own order (the first
 * leans to title, the last title-typed one to closing), as powerpoint_read_layouts scores them.
 */
export function deckLayoutRoles(
  analyses: ReadonlyMap<string, LayoutAnalysis>,
): Map<string, DeckLayoutRole> {
  const out = new Map<string, DeckLayoutRole>();
  const byMaster = new Map<string, LayoutAnalysis[]>();
  for (const analysis of analyses.values())
    byMaster.set(analysis.master.id, [
      ...(byMaster.get(analysis.master.id) ?? []),
      analysis,
    ]);
  for (const list of byMaster.values()) {
    const roles = layoutRoles(
      list.map((analysis) => ({
        type: analysis.twin?.type ?? null,
        placeholders: (analysis.placeholders ?? []).map(({ type, box }) => ({
          type,
          box,
        })),
      })),
      list.find((analysis) => analysis.slideSize)?.slideSize ?? null,
    );
    list.forEach((analysis, i) =>
      out.set(analysis.id, {
        role: roles[i] ?? null,
        type: analysis.twin?.type ?? null,
        texts: analysis.placeholders ? textCount(analysis.placeholders) : null,
      }),
    );
  }
  return out;
}

/** A deck layout's role and OOXML type, where known. */
export interface DeckLayoutRole {
  role: LayoutRole | null;
  type: string | null;
  /** Its text placeholders (body, content, subtitle); null where its shapes were not read. */
  texts: number | null;
}

/** Placeholder types a slide's text sits in, besides the title (Office.js wording). */
const TEXT_PLACEHOLDERS = new Set([
  "Body",
  "Content",
  "Object",
  "Subtitle",
  "VerticalBody",
  "VerticalObject",
]);
const textCount = (placeholders: readonly { type: string | null }[]) =>
  placeholders.filter(({ type }) => type && TEXT_PLACEHOLDERS.has(type)).length;

/** Roles that stand in for each other where the file has none of a slide's own. */
const NEAR_ROLES: Partial<Record<LayoutRole, LayoutRole[]>> = {
  bullets: ["content"],
  content: ["bullets"],
  agenda: ["content", "bullets"],
  two_column: ["content", "bullets"],
  picture: ["content"],
  closing: ["title"],
  section: ["title"],
};

const layoutLine = (layout: MasterFileLayout) =>
  `"${layout.name}" (id ${layout.sldLayoutId}${layout.role ? `, ${layout.role}` : ""})`;

/** The deck slide a listed id names; short ids ("256") are expanded before, as for every change. */
const slideNamed = (deck: DeckState, id: string) =>
  deck.slides.find((slide) => slide.id === id);

/**
 * Of layouts that fit a slide alike, the master's first: the order its author gave them, which
 * PowerPoint's Layout gallery shows. Not a guess: the card names each slide's layout before
 * anything is written, and the receipt names the others that fit.
 */
const firstInMaster = (layouts: readonly MasterFileLayout[]) =>
  layouts.reduce((first, layout) =>
    layout.index < first.index ? layout : first,
  );

/**
 * Checks an apply_master against the live deck and its file, and lays out where each slide goes:
 * the layout the call names for it, else the master's first layout of the slide's role. Refused
 * only where no layout of the master plays it.
 */
export function planApplyMaster({
  change,
  deck,
  file,
  roles,
  leftovers,
  keptCarriers = [],
  heldMasterIds = new Set(),
}: {
  change: Extract<PowerPointChange, { op: "apply_master" }>;
  deck: DeckState;
  file: MasterFile;
  roles: ReadonlyMap<string, DeckLayoutRole>;
  leftovers: readonly string[];
  /** Leftover carriers that hold content: planned as slides, and kept. */
  keptCarriers?: readonly string[];
  /** Masters known by id to be this file's already: an earlier apply_master's in this chat. */
  heldMasterIds?: ReadonlySet<string>;
}):
  | { ok: true; draft: ApplyMasterDraft }
  | { ok: false; issues: PowerPointChangeIssue[] } {
  const issues: PowerPointChangeIssue[] = [];
  const path = "/changes/0";
  const size = deck.slideSize;
  if (!size || !file.slideSize)
    return {
      ok: false,
      issues: [
        {
          path: `${path}/fileId`,
          code: "file_not_pptx",
          message: size
            ? "The file gives no slide size, so its master cannot be fitted to the presentation."
            : "This PowerPoint does not tell the presentation's slide size, so the master cannot be fitted.",
        },
      ],
    };
  if (Math.abs(aspectOf(size) / aspectOf(file.slideSize) - 1) > SAME_ASPECT)
    return {
      ok: false,
      issues: [
        {
          path: `${path}/fileId`,
          code: "aspect_differs",
          message: `The master's slides are ${sizeText(file.slideSize)}, the presentation's ${sizeText(size)}: another aspect ratio, which apply_master does not change. Tell the user to open the master file as the presentation and ask again there.`,
        },
      ],
    };
  const listed = change.slides ?? [];
  for (const [i, item] of listed.entries())
    if (!slideNamed(deck, item.slideId))
      issues.push({
        path: `${path}/slides/${i}/slideId`,
        code: "slide_not_found",
        message:
          "No slide of the presentation has this id: read the overview again.",
      });
  const carriers = new Set(leftovers);
  /** Where the new layout has fewer text placeholders than the slide's, as far as both were read. */
  const leaves = (layoutId: string, layout: MasterFileLayout) => {
    const own = roles.get(layoutId)?.texts;
    return own !== null && own !== undefined && layout.texts < own;
  };
  const slides: ApplyMasterSlide[] = [];
  for (const [position, slide] of deck.slides.entries()) {
    if (carriers.has(slide.id)) continue;
    const from = deck.layouts.get(slide.layoutId)?.name ?? "";
    const named = listed.find(
      (item) => slideNamed(deck, item.slideId) === slide,
    );
    if (named) {
      const byId = file.layouts.find(
        (layout) => layout.sldLayoutId === named.layout,
      );
      const byName = file.layouts.filter(
        (layout) => layout.name.toLowerCase() === named.layout.toLowerCase(),
      );
      const layout =
        byId ?? (byName.length > 0 ? firstInMaster(byName) : undefined);
      if (layout)
        slides.push({
          slideId: slide.id,
          from,
          layout,
          leavesText: leaves(slide.layoutId, layout),
          alternatives: byId ? [] : byName.filter((item) => item !== layout),
        });
      else
        issues.push({
          path: `${path}/slides/${listed.indexOf(named)}/layout`,
          code: "layout_unclear",
          message: `Slide ${position + 1}: the master "${file.masterName}" has no layout called "${named.layout}". Its layouts: ${file.layouts.slice(0, 20).map(layoutLine).join(", ")}.`,
        });
      continue;
    }
    const role = roles.get(slide.layoutId)?.role ?? null;
    const type = roles.get(slide.layoutId)?.type ?? null;
    // The OOXML type both masters keep ("title", "obj", "secHead", …) decides first; roles,
    // scored from each master's own geometry, only where the type is custom or absent. Ties go to
    // the layout of the same name, then to the master's first: a master with several covers is
    // the rule, and the model cannot name one before the pane has read the file.
    const typed =
      type && type !== "cust"
        ? file.layouts.filter((layout) => layout.type === type)
        : [];
    let candidates = typed;
    if (typed.length > 1 && role) {
      const sameRole = typed.filter((layout) => layout.role === role);
      if (sameRole.length >= 1) candidates = sameRole;
    }
    if (candidates.length === 0 && role) {
      candidates = file.layouts.filter((layout) => layout.role === role);
      for (const near of NEAR_ROLES[role] ?? []) {
        if (candidates.length > 0) break;
        candidates = file.layouts.filter((layout) => layout.role === near);
      }
    }
    if (candidates.length > 1) {
      const sameName = candidates.filter(
        (layout) => layout.name.toLowerCase() === from.toLowerCase(),
      );
      if (sameName.length === 1) candidates = sameName;
    }
    if (candidates.length > 0) {
      const layout = firstInMaster(candidates);
      slides.push({
        slideId: slide.id,
        from,
        layout,
        leavesText: leaves(slide.layoutId, layout),
        alternatives: candidates.filter((item) => item !== layout),
      });
      continue;
    }
    issues.push({
      path,
      code: "layout_unclear",
      message: `Slide ${position + 1} (id ${slide.id}, layout "${from}"${role ? `, ${role}` : ""}): no layout of the master "${file.masterName}" plays its part; its layouts: ${file.layouts.slice(0, 20).map(layoutLine).join(", ")}. Give slides with this slide's layout (by name or id); the other slides may stay as they are mapped.`,
    });
  }
  if (issues.length > 0) return { ok: false, issues: issues.slice(0, 16) };
  // The new master the deck holds already, by id: the master an earlier apply_master of this file
  // brought in, which its leftover slides still sit on. Names decide nothing: a blank deck's
  // "Office Theme" and a template's are two masters.
  const held = new Set([
    ...heldMasterIds,
    ...deck.slides
      .filter(
        (slide) => carriers.has(slide.id) || keptCarriers.includes(slide.id),
      )
      .map((slide) => slide.masterId),
  ]);
  return {
    ok: true,
    draft: {
      op: "apply_master",
      index: 0,
      file,
      slides,
      sizeBefore: size,
      sizeAfter: file.slideSize,
      mastersBefore: [...deck.masters].map(([id, name]) => ({ id, name })),
      oldMasters: [...deck.masters]
        .filter(([id]) => !held.has(id))
        .map(([id, name]) => ({ id, name })),
      leftovers: [...leftovers],
      keptCarriers: [...keptCarriers],
    },
  };
}

/** Writing syncs the change takes when nothing goes wrong; each is one PowerPoint undo step. */
export function predictedApplyMasterUndo(draft: ApplyMasterDraft): number {
  const resize = sameSize(draft.sizeBefore, draft.sizeAfter) ? 0 : 2;
  const leftovers = draft.leftovers.length > 0 ? 1 : 0;
  const layout = draft.slides.length > 0 ? 1 : 0;
  // An empty deck keeps a slide on the master: one added before the carrier goes.
  const keep = draft.slides.length === 0 ? 1 : 0;
  const oldMasters = draft.mastersBefore.length > 0 ? 2 : 0;
  return leftovers + resize + 1 + layout + keep + 1 + oldMasters;
}

/** The receipt's lines for the model: the size, and where each slide goes. */
export function applyMasterReceipt(
  draft: ApplyMasterDraft,
  positions: ReadonlyMap<string, number>,
): string[] {
  const lines: string[] = [];
  if (!sameSize(draft.sizeBefore, draft.sizeAfter))
    lines.push(
      `The slide size goes from ${sizeText(draft.sizeBefore)} to ${sizeText(draft.sizeAfter)}; the slides' own shapes, tables and texts are scaled with it, chart text excepted.`,
    );
  if (draft.slides.length > 0)
    lines.push(
      `Slides go on: ${draft.slides
        .slice(0, 20)
        .map(
          (slide) =>
            `${positions.get(slide.slideId) ?? 0} → "${slide.layout.name}"`,
        )
        .join(", ")}${draft.slides.length > 20 ? ", …" : ""}.`,
    );
  // Slides that had a choice, grouped by the layouts they had it between.
  const choices = new Map<string, ApplyMasterSlide[]>();
  for (const slide of draft.slides) {
    if (slide.alternatives.length === 0) continue;
    const key = [slide.layout, ...slide.alternatives]
      .map((layout) => layout.sldLayoutId)
      .join(" ");
    choices.set(key, [...(choices.get(key) ?? []), slide]);
  }
  for (const group of [...choices.values()].slice(0, MAX_LISTED)) {
    const first = group[0];
    const at = group
      .slice(0, 20)
      .map((slide) => positions.get(slide.slideId) ?? 0)
      .join(", ");
    const others = first.alternatives
      .slice(0, MAX_LISTED)
      .map((layout) => `"${layout.name}"`)
      .join(", ");
    lines.push(
      `${group.length === 1 ? "Slide" : "Slides"} ${at} ${group.length === 1 ? "goes" : "go"} on "${first.layout.name}", the master's first of the layouts that fit; ${others} ${first.alternatives.length === 1 ? "fits" : "fit"} as well. Where the content or the deployment's rules call for one of those, change_layout moves the slide once the master is in.`,
    );
  }
  const leaving = draft.slides.filter((slide) => slide.leavesText);
  if (leaving.length > 0)
    lines.push(
      `On ${count(leaving.length, "slide", "slides")} ${leaving
        .slice(0, 20)
        .map((slide) => positions.get(slide.slideId) ?? 0)
        .join(
          ", ",
        )} the new layout has fewer text placeholders than the slide uses: the text of the others stays where it is, outside the layout. Choose a layout with as many, or tell the user.`,
    );
  if (draft.leftovers.length > 0)
    lines.push(
      `${count(draft.leftovers.length, "empty slide", "empty slides")} an earlier apply_master left behind ${draft.leftovers.length === 1 ? "goes" : "go"} first.`,
    );
  return lines;
}

/**
 * The card, as for any change: the intent alone as its summary, and as items the master, the size,
 * each slide onto its layout and the old masters, with a warning where a layout leaves text. The
 * items are shown in the conversation's language when the card is drawn.
 */
export function applyMasterPreview({
  intent,
  items,
  draft,
  positions,
  undoSteps,
  presentationName,
  mac,
  language,
}: {
  intent: string;
  items: CardItem[];
  draft: ApplyMasterDraft;
  positions: ReadonlyMap<string, number>;
  undoSteps: number;
  presentationName: string;
  mac: boolean;
  language: string;
}): PowerPointApprovalPreview {
  return powerpointApprovalPreview({
    intent,
    items,
    warnings: draft.slides.flatMap((slide) =>
      slide.leavesText
        ? [
            {
              kind: "layout_leaves_text" as const,
              slide: positions.get(slide.slideId) ?? 0,
            },
          ]
        : [],
    ),
    undoSteps,
    actions: [POWERPOINT_CHANGE_ACTIONS.master],
    presentationName,
    mac,
    language,
  });
}

class StageFailed extends Error {
  constructor(
    readonly stage: string,
    readonly cause: unknown,
  ) {
    super(`apply_master failed at ${stage}`);
  }
}

interface ShapeBefore {
  id: string;
  type: string;
  box: [number, number, number, number];
  columns?: number[];
  rows?: number[];
  cells?: { row: number; column: number; size: number | null }[];
  kids?: { id: string; size: number | null }[];
  runs?: { start: number; length: number; size: number }[];
}

const P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";

/**
 * Explicit run sizes of a slide's top-level text shapes, by shape id, as offsets in the text
 * Office.js reads: paragraphs joined by one character, a line break one character.
 */
export function explicitRuns(
  slideXml: string,
): Map<string, { start: number; length: number; size: number }[]> {
  const doc = new DOMParser().parseFromString(slideXml, "application/xml");
  const out = new Map<
    string,
    { start: number; length: number; size: number }[]
  >();
  const tree = doc.getElementsByTagNameNS(P_NS, "spTree")[0];
  if (!tree) return out;
  for (const sp of Array.from(tree.children)) {
    if (sp.namespaceURI !== P_NS || sp.localName !== "sp") continue;
    const id = sp.getElementsByTagNameNS(P_NS, "cNvPr")[0]?.getAttribute("id");
    const body = sp.getElementsByTagNameNS(P_NS, "txBody")[0];
    if (!id || !body) continue;
    const runs: { start: number; length: number; size: number }[] = [];
    let at = 0;
    const paragraphs = Array.from(body.children).filter(
      (el) => el.namespaceURI === A_NS && el.localName === "p",
    );
    paragraphs.forEach((paragraph, i) => {
      if (i > 0) at += 1;
      for (const item of Array.from(paragraph.children)) {
        if (item.namespaceURI !== A_NS) continue;
        if (item.localName === "br") {
          at += 1;
          continue;
        }
        if (item.localName !== "r" && item.localName !== "fld") continue;
        const text = Array.from(item.getElementsByTagNameNS(A_NS, "t"))
          .map((el) => el.textContent ?? "")
          .join("");
        const size = item
          .getElementsByTagNameNS(A_NS, "rPr")[0]
          ?.getAttribute("sz");
        if (size && text.length > 0)
          runs.push({
            start: at,
            length: text.length,
            size: Number(size) / 100,
          });
        at += text.length;
      }
    });
    if (runs.length > 0) out.set(id, runs);
  }
  return out;
}

async function slideXmlOf(base64: string): Promise<string | null> {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const zip = await openOfficeZip(bytesSource(bytes));
  const part = zip
    .entries()
    .find((entry) => /^ppt\/slides\/slide\d+\.xml$/.test(entry.name));
  if (!part) return null;
  return new TextDecoder().decode(await zip.read(part.name, 16 * 1024 * 1024));
}

/** What the resize will move: each slide's top-level shapes with the sizes inside tables and groups. */
async function snapshotForResize(
  context: PowerPoint.RequestContext,
  slideIds: readonly string[],
): Promise<Map<string, ShapeBefore[]>> {
  const p = context.presentation;
  const collections = slideIds.map((id) =>
    p.slides
      .getItem(id)
      .shapes.load(
        "items/id,items/type,items/left,items/top,items/width,items/height",
      ),
  );
  await context.sync();
  const out = new Map<string, ShapeBefore[]>();
  const tables: { rec: ShapeBefore; table: PowerPoint.Table }[] = [];
  const groups: { rec: ShapeBefore; kids: PowerPoint.ShapeScopedCollection }[] =
    [];
  slideIds.forEach((id, i) => {
    const list = collections[i].items.map((shape) => {
      const rec: ShapeBefore = {
        id: shape.id,
        type: String(shape.type),
        box: [shape.left, shape.top, shape.width, shape.height],
      };
      if (rec.type === "Table") {
        const table = shape.getTable();
        table.load("rowCount,columnCount");
        table.columns.load("items/width");
        table.rows.load("items/height");
        tables.push({ rec, table });
      }
      if (rec.type === "Group")
        groups.push({ rec, kids: shape.group.shapes.load("items/id") });
      return rec;
    });
    out.set(id, list);
  });
  await context.sync();
  const cells: {
    rec: ShapeBefore;
    row: number;
    column: number;
    cell: PowerPoint.TableCell;
  }[] = [];
  for (const { rec, table } of tables) {
    rec.columns = table.columns.items.map((column) => column.width);
    rec.rows = table.rows.items.map((row) => row.height);
    for (let row = 0; row < table.rowCount; row++)
      for (let column = 0; column < table.columnCount; column++) {
        const cell = table.getCellOrNullObject(row, column);
        cell.font.load("size");
        cells.push({ rec, row, column, cell });
      }
  }
  const kids: { rec: ShapeBefore; id: string; frame: PowerPoint.TextFrame }[] =
    [];
  for (const { rec, kids: list } of groups)
    for (const kid of list.items) {
      const frame = kid.getTextFrameOrNullObject();
      frame.load("hasText");
      frame.textRange.font.load("size");
      kids.push({ rec, id: kid.id, frame });
    }
  await context.sync();
  for (const { rec, row, column, cell } of cells) {
    rec.cells ??= [];
    rec.cells.push({
      row,
      column,
      size: cell.isNullObject ? null : cell.font.size,
    });
  }
  for (const { rec, id, frame } of kids) {
    rec.kids ??= [];
    rec.kids.push({
      id,
      size: frame.isNullObject ? null : frame.textRange.font.size,
    });
  }
  // Explicit run sizes come from each slide's own export; a slide that does not export keeps them shrunk.
  const exports = slideIds.map((id) => p.slides.getItem(id).exportAsBase64());
  await context.sync().catch(() => undefined);
  for (const [i, id] of slideIds.entries()) {
    let base64: string | null = null;
    try {
      base64 = exports[i].value;
    } catch {
      base64 = null;
    }
    if (!base64) continue;
    const xml = await slideXmlOf(base64).catch(() => null);
    if (!xml) continue;
    const runs = explicitRuns(xml);
    for (const rec of out.get(id) ?? []) {
      const own = runs.get(rec.id);
      if (own) rec.runs = own;
    }
  }
  return out;
}

const near = (a: number, b: number) => Math.abs(a - b) <= BOX_PT;

/**
 * After the resize: shapes PowerPoint shrank to s² (their own box) go to s of the box they had;
 * tables, group children and explicit runs to s of their sizes. Everything is read first and only
 * then written, so the caller's one sync is the change's one undo step: a sync in between would
 * commit the writes queued before it as a step of its own.
 */
async function queueCompensation(
  context: PowerPoint.RequestContext,
  before: ReadonlyMap<string, ShapeBefore[]>,
  s: number,
): Promise<{ charts: number; restored: number }> {
  const p = context.presentation;
  const ids = [...before.keys()];
  const live = ids.map((id) =>
    p.slides
      .getItem(id)
      .shapes.load("items/id,items/left,items/top,items/width,items/height"),
  );
  await context.sync();
  // Reads: the shapes, then the tables' rows and columns and the groups' children.
  const found: { rec: ShapeBefore; shape: PowerPoint.Shape }[] = [];
  const tables: { rec: ShapeBefore; table: PowerPoint.Table }[] = [];
  const groups: { rec: ShapeBefore; kids: PowerPoint.ShapeScopedCollection }[] =
    [];
  ids.forEach((id, i) => {
    for (const rec of before.get(id) ?? []) {
      const shape = live[i].items.find((item) => item.id === rec.id);
      if (!shape) continue;
      found.push({ rec, shape });
      if (rec.columns) {
        const table = shape.getTable();
        table.columns.load("items");
        table.rows.load("items");
        tables.push({ rec, table });
      }
      if (rec.kids)
        groups.push({ rec, kids: shape.group.shapes.load("items/id") });
    }
  });
  if (tables.length > 0 || groups.length > 0) await context.sync();
  // Writes, all queued for the caller's sync.
  let charts = 0;
  let restored = 0;
  for (const { rec, shape } of found) {
    const [left, top, width, height] = rec.box;
    const along =
      width >= height ? [shape.width, width] : [shape.height, height];
    const own =
      along[1] > BOX_PT &&
      near(along[0], along[1] * s * s) &&
      !near(along[0], along[1] * s);
    if (own) {
      shape.left = left * s;
      shape.top = top * s;
      shape.width = width * s;
      shape.height = height * s;
      restored += 1;
      if (rec.type === "Chart") charts += 1;
    }
    for (const run of rec.runs ?? [])
      shape.textFrame.textRange.getSubstring(run.start, run.length).font.size =
        run.size * s;
  }
  for (const { rec, table } of tables) {
    table.columns.items.forEach((column, k) => {
      const width = rec.columns?.[k];
      if (width) column.width = width * s;
    });
    table.rows.items.forEach((row, k) => {
      const height = rec.rows?.[k];
      if (height) row.height = height * s;
    });
    for (const cell of rec.cells ?? [])
      if (cell.size)
        table.getCellOrNullObject(cell.row, cell.column).font.size =
          cell.size * s;
  }
  for (const { rec, kids } of groups)
    for (const kid of rec.kids ?? []) {
      if (!kid.size) continue;
      const shape = kids.items.find((item) => item.id === kid.id);
      if (shape)
        shape.getTextFrameOrNullObject().textRange.font.size = kid.size * s;
    }
  return { charts, restored };
}

/** The slides that carry the pane's carrier tag: leftovers of an apply_master that stopped. */
export async function readCarrierSlides(): Promise<string[]> {
  return runPowerPoint(async (context) => {
    const slides = context.presentation.slides.load("items/id");
    await context.sync();
    const tags = slides.items.map((slide) => {
      const tag = slide.tags.getItemOrNullObject(CARRIER_TAG);
      tag.load("value");
      return tag;
    });
    await context.sync();
    return slides.items.flatMap((slide, i) =>
      tags[i].isNullObject ? [] : [slide.id],
    );
  });
}

/**
 * The carriers that hold content now: a shape that is not a placeholder, or a placeholder with
 * text or anything else in it. An empty one is the pane's own; one the user filled is a slide.
 */
export async function carriersWithContent(
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  return runPowerPoint(async (context) => {
    const lists = ids.map((id) =>
      context.presentation.slides
        .getItem(id)
        .shapes.load("items/id,items/type"),
    );
    await context.sync();
    const checks = lists.map((list) =>
      list.items.map((shape) => {
        if (String(shape.type) !== "Placeholder") return null;
        const format = shape.placeholderFormat.load("containedType");
        const frame = shape.getTextFrameOrNullObject().load("hasText");
        return { format, frame };
      }),
    );
    await context.sync();
    return new Set(
      ids.filter((_, i) =>
        checks[i].some(
          (check) =>
            check === null ||
            (!check.frame.isNullObject && check.frame.hasText) ||
            (check.format.containedType !== null &&
              String(check.format.containedType) !== "TextBox"),
        ),
      ),
    );
  });
}

/**
 * Writes an accepted apply_master in its measured order, one sync per stage: leftovers, size and
 * its compensation, the carrier's insert, the slides onto the new master's layouts, the
 * placeholders that came back, the carrier, the old masters.
 */
export async function writeApplyMaster(
  draft: { before: string[]; chatId: string | null; items?: CardItem[] },
  op: ApplyMasterDraft,
  { signal, beforeWrite }: { signal?: AbortSignal; beforeWrite: () => void },
): Promise<PowerPointApplyResult> {
  let committed = 0;
  let stage = "check";
  const warnings: string[] = [];
  try {
    return await runPowerPoint(
      async (context): Promise<PowerPointApplyResult> => {
        const p = context.presentation;
        const sync = async (name: string) => {
          stage = name;
          try {
            await context.sync();
          } catch (error) {
            throw new StageFailed(name, error);
          }
          committed += 1;
        };
        // Nothing is written unless the deck is as checked.
        const slides = p.slides.load("items/id");
        const setup = p.pageSetup.load("slideWidth,slideHeight");
        await context.sync();
        const live = slides.items.map((slide) => slide.id);
        const size = { width: setup.slideWidth, height: setup.slideHeight };
        if (
          live.join(" ") !== draft.before.join(" ") ||
          !sameSize(size, op.sizeBefore)
        )
          return {
            status: "stale",
            reason: "deck_changed",
            left_out: [
              "the presentation changed since the check: read it again",
            ],
          };
        if (signal?.aborted) return { status: "failed", reason: "stopped" };
        beforeWrite();

        // A leftover that is the last on its layout goes onto a kept slide's layout first, as every
        // slide the pane deletes does (powerpointKeepLayouts).
        if (op.leftovers.length > 0) {
          const onLayouts = p.slides.load(
            "items/id,items/layout/id,items/slideMaster/id",
          );
          await context.sync();
          const keepers = layoutKeepers(
            onLayouts.items.map((slide) => ({
              id: slide.id,
              layoutId: slide.layout.id,
              masterId: slide.slideMaster.id,
            })),
            new Set(op.leftovers),
          );
          for (const id of op.leftovers) {
            const slide = p.slides.getItem(id);
            const keeper = keepers.get(id);
            if (keeper)
              slide.applyLayout(
                p.slideMasters
                  .getItem(keeper.masterId)
                  .layouts.getItem(keeper.layoutId),
              );
            slide.delete();
          }
          await sync("leftovers");
        }
        const kept = live.filter((id) => !op.leftovers.includes(id));

        // Size, then everything PowerPoint shrank twice back to one scale.
        let charts = 0;
        if (!sameSize(op.sizeBefore, op.sizeAfter)) {
          const before =
            kept.length > 0
              ? await snapshotForResize(context, kept)
              : new Map();
          setup.slideWidth = op.sizeAfter.width;
          setup.slideHeight = op.sizeAfter.height;
          await sync("size");
          const s = op.sizeAfter.width / op.sizeBefore.width;
          if (before.size > 0) {
            const done = await queueCompensation(context, before, s);
            charts = done.charts;
            await sync("scale");
          }
        }

        // The carrier brings the master in; the master is read from it.
        p.insertSlidesFromBase64(op.file.carrier, {
          formatting: "KeepSourceFormatting",
        });
        await sync("import");
        const after = p.slides.load(
          "items/id,items/slideMaster/id,items/slideMaster/name",
        );
        await context.sync();
        const carrier = after.items.find((slide) => !kept.includes(slide.id));
        if (!carrier)
          throw new StageFailed(
            "import",
            new Error("the carrier slide did not arrive"),
          );
        const masterId = carrier.slideMaster.id;
        const masterName = carrier.slideMaster.name;
        const liveLayouts = p.slideMasters
          .getItem(masterId)
          .layouts.load("items/id,items/name");
        await context.sync();
        // The import keeps the master's layout order; the name confirms each.
        const target = (layout: MasterFileLayout) => {
          const at = liveLayouts.items[layout.index];
          if (at && at.name === layout.name) return at;
          const named = liveLayouts.items.filter(
            (item) => item.name === layout.name,
          );
          return named.length === 1 ? named[0] : undefined;
        };

        // From here on the deck holds the master: slides built on the file map through it.
        if (draft.chatId) {
          const layouts = new Map<string, TemplateCopyLayout>();
          for (const layout of op.file.layouts) {
            const live = target(layout);
            if (live)
              layouts.set(layout.part, {
                sldLayoutId: layout.sldLayoutId,
                name: layout.name,
                liveId: live.id,
                twin: layout.twin,
              });
          }
          rememberAppliedMaster({
            chatId: draft.chatId,
            hash: `applied:${op.file.fileId}`,
            fileId: op.file.fileId,
            master: { id: masterId, name: masterName },
            layouts,
            result: {},
          });
        }

        // Every slide onto its layout, with the shapes it had, to find what comes back empty.
        const shapesBefore = kept.map((id) =>
          p.slides.getItem(id).shapes.load("items/id"),
        );
        await context.sync();
        // Ids now: a collection read later may already list the shapes the layouts add.
        const had = new Map(
          kept.map((id, i) => [
            id,
            new Set(shapesBefore[i].items.map((shape) => shape.id)),
          ]),
        );
        const missed: string[] = [];
        for (const slide of op.slides) {
          const layout = target(slide.layout);
          if (!layout) {
            missed.push(slide.slideId);
            continue;
          }
          p.slides.getItem(slide.slideId).applyLayout(layout);
        }
        if (op.slides.length > missed.length) await sync("layout");
        const shapesAfter = kept.map((id) =>
          p.slides.getItem(id).shapes.load("items/id,items/type,items/name"),
        );
        const onLayouts = p.slides.load(
          "items/id,items/layout/id,items/slideMaster/id",
        );
        await context.sync();
        const frames = kept.flatMap((id, i) =>
          shapesAfter[i].items
            .filter(
              (shape) =>
                !had.get(id)?.has(shape.id) &&
                String(shape.type) === "Placeholder",
            )
            .map((shape) => {
              const frame = shape.getTextFrameOrNullObject();
              frame.load("hasText");
              return { shape, frame };
            }),
        );
        await context.sync().catch(() => undefined);
        let removed = 0;
        for (const { shape, frame } of frames)
          if (frame.isNullObject || !frame.hasText) {
            shape.delete();
            removed += 1;
          }
        // The deletes ride on the carrier's sync below: one undo step fewer, as the card counts.

        // An empty deck keeps one slide on the master, else the carrier would take it along.
        if (kept.length === 0) {
          const first = liveLayouts.items[0];
          if (first) {
            p.slides.add({ slideMasterId: masterId, layoutId: first.id });
            await sync("keep");
          }
        }
        // The carrier sits on the master's first layout, which PowerPoint would take along with
        // it where no slide went there: it goes onto a slide's layout first (powerpointKeepLayouts).
        const keeper = layoutKeepers(
          onLayouts.items.map((slide) => ({
            id: slide.id,
            layoutId: slide.layout.id,
            masterId: slide.slideMaster.id,
          })),
          new Set([carrier.id]),
        ).get(carrier.id);
        if (keeper)
          carrier.applyLayout(
            p.slideMasters
              .getItem(keeper.masterId)
              .layouts.getItem(keeper.layoutId),
          );
        carrier.delete();
        await sync("carrier");

        // Old masters no slide uses: a slide added on each and deleted takes it along.
        const masters = p.slideMasters.load("items/id,items/name");
        const onSlides = p.slides.load("items/id,items/slideMaster/id");
        await context.sync();
        const used = new Set(
          onSlides.items.map((slide) => slide.slideMaster.id),
        );
        const unused = masters.items.filter(
          (master) => master.id !== masterId && !used.has(master.id),
        );
        const known = new Set(onSlides.items.map((slide) => slide.id));
        if (unused.length > 0) {
          const firstLayouts = unused.map((master) =>
            master.layouts.load("items/id"),
          );
          await context.sync();
          unused.forEach((master, i) => {
            const layout = firstLayouts[i].items[0];
            if (layout)
              p.slides.add({ slideMasterId: master.id, layoutId: layout.id });
          });
          await sync("old_masters_add");
          const added = p.slides.load("items/id");
          await context.sync();
          for (const slide of added.items)
            if (!known.has(slide.id)) slide.delete();
          await sync("old_masters_delete");
        }

        // What the deck is now.
        const finalSlides = p.slides.load(
          "items/id,items/layout/name,items/slideMaster/id",
        );
        const finalMasters = p.slideMasters.load("items/id,items/name");
        const finalLayouts = p.slideMasters
          .getItem(masterId)
          .layouts.load("items/id,items/name");
        const finalSize = p.pageSetup.load("slideWidth,slideHeight");
        await context.sync();
        // The keys add_slide fills the new layouts by, so slides on them need no guess and no
        // second read. Writing needs the full tier, which reports placeholder types. A read that
        // fails leaves them out: the master is in by now.
        const layoutKeys = await readShapes(
          context,
          finalLayouts.items.map((layout) => layout.shapes),
          true,
          false,
        ).then(
          (lists) =>
            lists.map((list) => (list ? fillKeys(placeholdersOf(list)) : null)),
          () => finalLayouts.items.map(() => null),
        );
        const reports: PowerPointSlideReport[] = finalSlides.items.map(
          (slide, i) => ({
            id: slide.id,
            position: i + 1,
            change: "layout",
            layout: slide.layout.name,
          }),
        );
        const offMaster = finalSlides.items.filter(
          (slide) => slide.slideMaster.id !== masterId,
        );
        if (missed.length > 0)
          warnings.push(
            `${count(missed.length, "slide was", "slides were")} not moved: the new master lacks the layout planned for it.`,
          );
        if (charts > 0)
          warnings.push(
            `${count(charts, "chart keeps its", "charts keep their")} text size, which Office.js cannot scale, so the text is relatively larger now. Tell the user to check it.`,
          );
        if (removed > 0)
          warnings.push(
            `${count(removed, "empty placeholder", "empty placeholders")} the new layouts brought back ${removed === 1 ? "was" : "were"} removed.`,
          );
        // The master as the file has it, every layout included: one a write lost cannot be used.
        warnings.push(
          ...missingLayoutWarning(
            masterName,
            op.file.layouts.map((layout) => layout.name),
            finalLayouts.items.map((layout) => layout.name),
          ),
        );
        const remaining = finalMasters.items.filter(
          (master) => master.id !== masterId,
        );
        if (remaining.length > 0)
          warnings.push(
            `The master${remaining.length > 1 ? "s" : ""} ${remaining.map((master) => `"${master.name}"`).join(", ")} stayed in the presentation.`,
          );
        // The card's items as the deck is now: a slide still off the new master, the size or an
        // old master that stayed is not made. Slides are numbered as they are now.
        const finalIds = finalSlides.items.map((slide) => slide.id);
        const notOn = new Set([
          ...missed,
          ...offMaster.map((slide) => slide.id),
        ]);
        const sizeNow = {
          width: finalSize.slideWidth,
          height: finalSize.slideHeight,
        };
        // An old master stayed where one by its id is still there; the new master is not one.
        const stayed = op.oldMasters.filter(
          (old) =>
            old.id !== masterId &&
            finalMasters.items.some((master) => master.id === old.id),
        );
        const oldStayed = stayed.length > 0;
        const sizeTaken = sameSize(sizeNow, op.sizeAfter);
        const items = draft.items ?? [];
        const notMadeItems = items.flatMap((item, index) => {
          const slideId =
            item.slide === null ? undefined : draft.before[item.slide - 1];
          const notMade =
            (item.kind === "layout" &&
              slideId !== undefined &&
              notOn.has(slideId)) ||
            (item.kind === "slide_size" && !sizeTaken) ||
            (item.kind === "remove_masters" && oldStayed);
          return notMade ? [index] : [];
        });
        const positions: Record<string, number | null> = {};
        draft.before.forEach((id, i) => {
          const at = finalIds.indexOf(id) + 1;
          if (at !== i + 1) positions[String(i + 1)] = at > 0 ? at : null;
        });
        const counts =
          items.length > 0
            ? {
                changes_made: cardChangeCount(
                  items.filter((_, index) => !notMadeItems.includes(index)),
                ),
                changes_left_out: cardChangeCount(
                  items.filter((_, index) => notMadeItems.includes(index)),
                ),
                ...(notMadeItems.length > 0
                  ? { not_made_items: notMadeItems }
                  : {}),
              }
            : {};
        // Applied only where every part the card lists is: a slide still off the new master, the
        // size not taken or an old master that stayed leaves it partly applied.
        const verified =
          missed.length === 0 &&
          offMaster.length === 0 &&
          sizeTaken &&
          !oldStayed;
        return {
          status: verified ? "applied" : "partial",
          ...counts,
          positions,
          verified,
          changed: [
            `master "${masterName}" applied to ${count(reports.length, "slide", "slides")}`,
          ],
          left_out: [
            ...offMaster.map(
              (slide) =>
                `slide ${finalSlides.items.indexOf(slide) + 1}: still on another master`,
            ),
            ...(sizeTaken
              ? []
              : [
                  `slide size: still ${sizeText(sizeNow)}, not ${sizeText(op.sizeAfter)}`,
                ]),
            ...stayed.map(
              (old) => `master "${old.name}": still in the presentation`,
            ),
          ],
          warnings,
          undo_steps: committed,
          needs_follow_up: !verified,
          reason: verified ? null : "not_verified",
          slides: reports.slice(0, powerpointLimit("changes_per_call")),
          master: {
            id: masterId,
            name: masterName,
            layouts: finalLayouts.items.map((layout, i) => ({
              id: layout.id,
              name: layout.name,
              ...(layoutKeys[i] ? { fillKeys: layoutKeys[i] } : {}),
            })),
          },
          slideSize: {
            before: op.sizeBefore,
            after: {
              width: finalSize.slideWidth,
              height: finalSize.slideHeight,
            },
          },
          mastersRemoved: op.mastersBefore
            .filter(
              (old) =>
                !finalMasters.items.some(
                  (master) => master.id === old.id || master.name === old.name,
                ),
            )
            .map((old) => old.name),
        };
      },
    );
  } catch (error) {
    const at = error instanceof StageFailed ? error.stage : stage;
    // A stage that failed after others wrote leaves the deck unknown: not a partial apply with a
    // firm count of undo steps, but one that is not confirmed.
    if (committed === 0)
      return {
        status: "failed",
        verified: false,
        undo_steps: 0,
        needs_follow_up: true,
        reason: `host_error:${at}`,
        left_out: [
          `apply_master stopped at ${at}: read the presentation before anything else`,
        ],
        warnings,
      };
    return {
      status: "unconfirmed",
      verified: false,
      needs_follow_up: true,
      reason: `host_error:${at}`,
      left_out: [
        `apply_master stopped at ${at} after ${count(committed, "write", "writes")} went through; how many Undo steps take it back is not certain: read the presentation before anything else`,
      ],
      warnings,
    };
  }
}
