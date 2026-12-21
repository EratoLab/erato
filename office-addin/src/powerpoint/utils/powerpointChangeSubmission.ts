import {
  checkForNewerBuild,
  inLocale,
  loadCatalog,
} from "@erato/frontend/library";

import { rememberPowerPointChange } from "./powerpointAcceptedChanges";
import {
  applyMasterPreview,
  applyMasterReceipt,
  carriersWithContent,
  checkMasterFile,
  deckLayoutRoles,
  planApplyMaster,
  predictedApplyMasterUndo,
  readCarrierSlides,
} from "./powerpointApplyMaster";
import {
  cardWarning,
  powerpointApprovalPreview,
  powerpointIsMac,
} from "./powerpointApprovalPreview";
import { boundedCardItems, powerpointCardItems } from "./powerpointCardItems";
import {
  chatLanguage,
  interfaceLanguage,
  withinTime,
} from "./powerpointCardLanguage";
import {
  checkGeneratedFile,
  opLayouts,
  placementsOf,
  readDeckState,
  validatePowerPointChanges,
} from "./powerpointChangeValidation";
import {
  anchorSlideOf,
  createdSlidePlans,
  predictedUndoSteps,
} from "./powerpointChangeWrite";
import {
  MAX_CHART_POINTS,
  MAX_POWERPOINT_ISSUES,
  parsePowerPointChanges,
  powerpointChangeActions,
  powerpointRecovery,
} from "./powerpointChanges";
import {
  footerPlan,
  noDeckFooters,
  readDeckFooters,
} from "./powerpointDeckFooters";
import { deckReadSlideIds } from "./powerpointDeckVersion";
import { planDeckEvenOut } from "./powerpointEvenOut";
import { currentPowerPointPresentationName } from "./powerpointFacet";
import { POWERPOINT_FILE_LIMITS, withPresentationFile } from "./powerpointFile";
import { notTheDecks } from "./powerpointFooterRule";
import { downloadChatFile, plainFileId } from "./powerpointGeneratedFile";
import { layoutAnalyses, layoutAnalysesForRequest } from "./powerpointLayouts";
import { powerpointEvenOut } from "./powerpointLimits";
import { layoutTwin, officeFileId, readPptxLayouts } from "./powerpointPackage";
import {
  checkRoundTrips,
  expandShortSlideIds,
  isRoundTripDraft,
  resolveReplacedSlides,
} from "./powerpointRoundTrip";
import {
  GROW_TO_FIT,
  isShapeChange,
  readEditTargets,
} from "./powerpointShapeChanges";
import { shapeLabelModelText } from "./powerpointShapeLabel";
import { jsonBytes } from "./powerpointShapeRead";
import { intendedOrder } from "./powerpointSlideOrder";
import { appliedMasterOf, templateCopiesOf } from "./powerpointTemplateTool";
import { flagOut, flagWarning } from "./powerpointWriteGuard";

import type { CardNote } from "./powerpointApprovalPreview";
import type {
  ChartNotWritten,
  DeckFileLayout,
  DeckState,
  DraftOp,
  FileCheck,
  RoundTripUnavailable,
  ValidationWarning,
} from "./powerpointChangeValidation";
import type { CreatedSlidePlan } from "./powerpointChangeWrite";
import type {
  PowerPointChange,
  PowerPointChangeCode,
  PowerPointChangeIssue,
} from "./powerpointChanges";
import type { DeckFooters } from "./powerpointDeckFooters";
import type { EvenGroup } from "./powerpointEvenOut";
import type { FileDownloader } from "./powerpointGeneratedFile";
import type { LayoutAnalysis } from "./powerpointLayouts";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { RoundTripSlideCheck } from "./powerpointRoundTrip";
import type { EditTargets } from "./powerpointShapeChanges";
import type { PowerPointFlag } from "./powerpointWriteGuard";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
  ClientToolExecutor,
} from "@erato/frontend/library";

export const POWERPOINT_NOTHING_CHANGED_YET =
  "Nothing is changed until the user decides.";
export const POWERPOINT_NOTHING_TO_APPLY_NOTE =
  "Nothing was staged and nothing will change: the pane cannot write any change of this call. Do not submit it again. Tell the user each change under flags with its proposed value, unless you already did, so they can make it in PowerPoint; the answer lists them under Check this.";
/** The receipt's warnings stay well inside the 512 bytes the replayed receipt keeps. */
const MAX_WARNING_BYTES = 300;
const MAX_ANSWERS = 32;
const MAX_QUOTED_FOOTER = 30;

/** The open presentation's URL; null for a deck never saved. */
export function currentPowerPointIdentity(): string | null {
  return globalThis.Office?.context?.document?.url || null;
}

export function powerpointModelWarning(
  warning: ValidationWarning,
  position: number,
  /** apply_master works on this host: only then does a warning name it. */
  applyMaster = false,
): string {
  switch (warning.kind) {
    case "replace_losses":
      return `Slide ${position}: the old slide's speaker notes, comments, animations, transitions and hidden state may go with it.`;
    case "copy_losses":
      return `Slide ${position}: the copy may lack the slide's speaker notes and comments.`;
    case "layout_leaves_text":
      return `Slide ${position}: text in placeholders the new layout lacks stays where it is.`;
    case "other_design": {
      // Within a receipt line, names and all: the action at its end is what the model needs.
      const file = cutWarning(warning.file, MAX_DESIGN_NAME_BYTES);
      const deck = cutWarning(warning.deck, MAX_DESIGN_NAME_BYTES);
      return applyMaster
        ? `After slide ${position}: made on "${file}", these slides take the deck's master "${deck}"; for "${file}", call apply_master with its file first, alone.`
        : `After slide ${position}: made on "${file}", these slides take the deck's master "${deck}"; it cannot be changed from here (Design > Themes, or a separate file).`;
    }
    case "mixed_format":
      return `Slide ${position}: the mixed formatting in the changed text of ${shapeLabelModelText(warning.shape)} becomes one style.`;
    case "link_removed":
      return `Slide ${position}: the link on the changed text of ${shapeLabelModelText(warning.shape)} is removed.`;
    case "line_break_goes":
      return `Slide ${position}: the line break in the rewritten paragraph of ${shapeLabelModelText(warning.shape)} goes.`;
    case "height_from_text":
      return `Slide ${position}: PowerPoint sets the height of ${shapeLabelModelText(warning.shape)} from its text, so the height is not written.`;
    case "format_stays":
      return `Slide ${position}: the moved paragraphs of ${shapeLabelModelText(warning.shape)} take the formatting of the places they move to.`;
    case "merge_joins_text":
      return `Slide ${position}: several of the cells merged in ${shapeLabelModelText(warning.shape)} hold text, which PowerPoint may not all keep.`;
    case "overlap":
      return `Slide ${position}: ${shapeLabelModelText(warning.shape)} will overlap ${shapeLabelModelText(warning.other)}.`;
    case "keep_out":
      return `Slide ${position}: ${shapeLabelModelText(warning.shape)} will reach into the layout's ${warning.zone} area.`;
    case "copy_risk":
      return `Slide ${position}: comments on it may not come along to the updated copy; the export does not show them and the current file was not read.`;
    case "copy_links": {
      const { references } = warning;
      if (!references)
        return `Slide ${position}: links, zooms and custom shows elsewhere in the deck that lead to it will no longer reach it once its copy replaces it; the deck was not read to find them.`;
      const sources = [
        ...(references.slides.length > 0
          ? [`links or zooms on slides ${references.slides.join(", ")}`]
          : []),
        ...(references.shows.length > 0
          ? [
              `the custom shows ${references.shows.map((name) => `“${name}”`).join(", ")}`,
            ]
          : []),
      ];
      return `Slide ${position}: ${sources.join(" and ")} lead to it and will no longer reach it once its copy replaces it.`;
    }
    case "notes_format":
      return `Slide ${position}: the mixed formatting of the speaker notes becomes one style.`;
    case "round_trip_unavailable":
      return `Slide ${position}: ${ROUND_TRIP_UNAVAILABLE[warning.reason]}, so its notes, chart data or hidden state are flagged, not written.`;
    case "chart_not_written":
      return `Slide ${position}: the data of ${shapeLabelModelText(warning.shape)} is flagged, not written: ${CHART_REASONS[warning.reason]}.`;
  }
}

const ROUND_TRIP_UNAVAILABLE: Record<RoundTripUnavailable, string> = {
  export: "PowerPoint did not hand over the slide's export",
  comments:
    "it has comments, and the updated copy that would replace it keeps no comment thread",
  notes_unknown:
    "PowerPoint's export does not show whether it has speaker notes, which the updated copy that would replace it could lose",
  links_out:
    "it leads to other slides through a zoom, action button or link that a copy would lose",
};

const CHART_REASONS: Record<ChartNotWritten, string> = {
  linked: "it comes from a workbook outside the presentation",
  chart_type:
    "PowerPoint keeps it out of reach (waterfall, funnel, treemap, sunburst, histogram, box, map and PivotCharts)",
  formulas: "formulas in the chart's data sheet calculate it",
  layout: "its data sheet is laid out in a way the pane cannot write",
  sheet:
    "its chart data sheet differs from what the slide shows, so a write could not keep both",
  too_large: `it has more than ${MAX_CHART_POINTS} points, too large to edit safely`,
};

/** Slide ids in `changes` and `flags` that a round trip replaced, swapped for the copies' ids. */
function withCurrentIds<T extends object>(
  items: readonly T[],
  ids: ReadonlyMap<string, string>,
): T[] {
  return items.map((item) => {
    const out = { ...item } as Record<string, unknown>;
    for (const key of ["slideId", "afterSlideId"])
      if (typeof out[key] === "string" && ids.has(out[key]))
        out[key] = ids.get(out[key]);
    return out as T;
  });
}

function reject(issues: PowerPointChangeIssue[]): ClientToolExecutionResult {
  // A field or an operation this pane does not know comes from a newer server: a newer pane may
  // be there.
  if (
    issues.some(
      (issue) =>
        issue.code === "unknown_field" ||
        (issue.code === "invalid" && /\/op$/.test(issue.path)),
    )
  )
    void checkForNewerBuild();
  return {
    ok: false,
    error:
      "The change was rejected and nothing was changed: fix what the errors name and send the whole call again.",
    validationErrors: issues,
    submissionFeedback: powerpointRecovery(issues),
  };
}

const terminal = (code: PowerPointChangeCode, message: string) =>
  reject([{ path: "", code, message }]);

/**
 * The receipt's lines for the model: the flags, then the checks' warnings, the footer lines of
 * created slides and the round trips' notes while they fit.
 */
function receiptWarnings(
  flags: readonly PowerPointFlag[],
  warnings: readonly ValidationWarning[],
  positions: ReadonlyMap<string, number>,
  footerLines: readonly string[],
  patchNotes: readonly string[],
  applyMaster = false,
): string[] {
  const flagged = flagWarning(flags);
  const whole = [
    ...(flagged ? [flagged] : []),
    ...warnings.map((warning) =>
      powerpointModelWarning(
        warning,
        positions.get(warning.slideId) ?? 0,
        applyMaster,
      ),
    ),
    ...footerLines,
    ...new Set(patchNotes),
  ];
  if (jsonBytes(whole) <= MAX_WARNING_BYTES) return whole;
  // Where they do not all fit, a line too long for its share is cut where it shows ("…"), never
  // dropped with the lines after it; a line that does not fit any more is counted, and the later
  // ones still get their turn.
  const texts = whole.map((text) => cutWarning(text, MAX_WARNING_LINE_BYTES));
  const fill = (budget: number) => {
    const lines: string[] = [];
    let left = 0;
    for (const text of texts)
      if (jsonBytes([...lines, text]) <= budget) lines.push(text);
      else left += 1;
    return { lines, left };
  };
  const all = fill(MAX_WARNING_BYTES);
  if (all.left === 0) return all.lines;
  const some = fill(
    MAX_WARNING_BYTES - jsonBytes([moreWarnings(texts.length)]),
  );
  return [...some.lines, moreWarnings(some.left)];
}

/** Each receipt line takes at most this much of MAX_WARNING_BYTES, so one long line leaves room. */
const MAX_WARNING_LINE_BYTES = 220;
/** A master's name in a receipt line. */
const MAX_DESIGN_NAME_BYTES = 34;

const moreWarnings = (count: number) =>
  `${count} more warning${count === 1 ? "" : "s"} left out.`;

/** `text` within `max` bytes as JSON, cut at a word with "…" where it is longer. */
export function cutWarning(text: string, max: number): string {
  if (jsonBytes(text) <= max) return text;
  let end = text.length;
  while (end > 0 && jsonBytes(`${text.slice(0, end).trimEnd()}…`) > max)
    end =
      text.lastIndexOf(" ", end - 1) > 0
        ? text.lastIndexOf(" ", end - 1)
        : end - 1;
  return `${text.slice(0, end).trimEnd()}…`;
}

/** Every deck layout as the presentation file has it; empty where the file is not read. */
async function readDeckFileLayouts(
  support: PowerPointReadSupport,
  deck: DeckState,
  deadline: number,
): Promise<Map<string, DeckFileLayout>> {
  if (!support.presentationFile) return new Map();
  const ids = new Map(
    [...deck.layouts.keys()].flatMap((id) => {
      const own = officeFileId(id);
      return own ? [[own, id] as const] : [];
    }),
  );
  try {
    const { layouts } = await withPresentationFile(deadline, (zip) =>
      readPptxLayouts(zip, [...ids.keys()]),
    );
    return new Map(
      [...layouts].flatMap(([own, layout]) => {
        const id = ids.get(own);
        return id
          ? [
              [
                id,
                {
                  part: layout.part,
                  sldLayoutId: own,
                  name: layout.name,
                  twin: layoutTwin(layout),
                },
              ] as const,
            ]
          : [];
      }),
    );
  } catch {
    return new Map();
  }
}

const NOT_THE_DECKS = {
  sample: "it is the layouts' own sample text",
  hidden: "only the deck's hidden slides carry it",
};

/**
 * Rule 1's exception on created slides: an add_slide's Footer fill, or an inserted slide's footer,
 * that is a sample text or one only hidden slides carry is not the deck's. The fill is dropped and
 * the slide follows the deck's footer (`footerPlan`); one line per text tells the model.
 */
function dropFootersNotTheDecks(
  ops: readonly DraftOp[],
  before: readonly string[],
  footers: DeckFooters,
): string[] {
  const dropped = new Map<string, "sample" | "hidden">();
  for (const op of ops) {
    if (op.op === "add_slide") {
      const { sources } = footers.masters.get(op.layout.masterId) ?? {};
      for (const fill of op.fill) {
        const why =
          fill.placeholder.type === "Footer" && notTheDecks(fill.text, sources);
        if (!why) continue;
        dropped.set(fill.text, why);
        fill.text = "";
        delete fill.fit;
      }
    } else if (op.op === "insert_slides" || op.op === "replace_slide")
      opLayouts(op).forEach((layout, k) => {
        const text = op.file.footers?.[k];
        const why =
          text &&
          notTheDecks(text, footers.masters.get(layout.masterId)?.sources);
        if (
          why &&
          footerPlan(footers, layout.masterId, anchorSlideOf(op, before), text)
        )
          dropped.set(text, why);
      });
  }
  return [...dropped].map(([text, why]) => {
    const line = text.replace(/\s+/g, " ").trim();
    const shown =
      line.length > MAX_QUOTED_FOOTER
        ? `${line.slice(0, MAX_QUOTED_FOOTER - 1)}…`
        : line;
    return `New slides: footer "${shown}" left out, as ${NOT_THE_DECKS[why]}; they follow the deck's footer. Give the deck's own footer line to change it.`;
  });
}

/** The slides a round trip replaces with an updated copy. */
function copiesNote(
  ops: readonly DraftOp[],
  positions: ReadonlyMap<string, number>,
): CardNote[] {
  const slides = [
    ...new Set(
      ops.flatMap((op) =>
        isRoundTripDraft(op) ? [positions.get(op.slideId) ?? 0] : [],
      ),
    ),
  ].sort((a, b) => a - b);
  return slides.length > 0 ? [{ kind: "copies", slides }] : [];
}

/** What the card says about created slides beyond their phrases: footers and the tidy-up. */
function cardNotes(plans: readonly CreatedSlidePlan[]): CardNote[] {
  const notes: CardNote[] = [];
  const written = plans.flatMap(({ footer }) =>
    footer && "write" in footer ? [footer] : [],
  );
  if (written.some((footer) => !footer.titleSlide)) notes.push("footer");
  else if (written.length > 0) notes.push("titleFooter");
  else if (plans.some(({ footer }) => footer && "leaveOff" in footer))
    notes.push("noFooter");
  if (plans.some(({ leftOff }) => leftOff)) notes.push("tidy");
  return notes;
}

/**
 * What the card says about fitting text: placeholders of new slides that get a larger box or a
 * smaller size, and per role the size the evening-out gives and the deck's slides it touches. A
 * group of one new slide alone says nothing beyond the fit, nor does a new text's own size.
 */
function fitNotes(
  ops: readonly DraftOp[],
  evenOut: readonly EvenGroup[],
  positions: ReadonlyMap<string, number>,
): CardNote[] {
  const fitted = ops.reduce(
    (n, op) =>
      op.op === "add_slide"
        ? n +
          op.fill.filter(
            ({ fit }) => fit?.kind === "grown" || fit?.kind === "shrunk",
          ).length
        : n,
    0,
  );
  const notes: CardNote[] =
    fitted > 0 ? [{ kind: "fitted", count: fitted }] : [];
  const writes = (member: EvenGroup["members"][number]) =>
    !member.outlier && (member.writeSize !== null || member.writeBox !== null);
  for (const role of ["title", "subline"] as const) {
    const groups = evenOut.filter(
      (group) =>
        group.role === role &&
        (group.deck || group.members.length > 1) &&
        group.members.some(writes),
    );
    if (groups.length === 0) continue;
    const deckSlides = (
      pick: (member: EvenGroup["members"][number]) => boolean,
    ) =>
      [
        ...new Set(
          groups.flatMap((group) =>
            group.members.flatMap((member) =>
              !member.sample.created && pick(member)
                ? [positions.get(member.sample.slide) ?? 0]
                : [],
            ),
          ),
        ),
      ].sort((a, b) => a - b);
    notes.push({
      kind: "evened",
      role,
      sizes: [...new Set(groups.map((group) => group.size))].sort(
        (a, b) => b - a,
      ),
      deck: groups.some((group) => group.deck),
      smaller: groups.some(
        (group) => group.deck && group.size < (group.deckSize ?? group.start),
      ),
      slides: deckSlides((member) => member.writeSize !== null),
      grown: deckSlides((member) => member.writeBox !== null),
    });
  }
  return notes;
}

/**
 * The live footers of the masters slides are created on, told apart from hidden slides and sample
 * texts by the file; where the file says the slides' footer holds a field, that one is kept, as
 * plain text would replace the field.
 */
async function readCreatedFooters(
  ops: readonly DraftOp[],
  before: readonly string[],
  analyses: ReadonlyMap<string, LayoutAnalysis>,
): Promise<DeckFooters> {
  const created = ops.flatMap((op) =>
    op.op === "add_slide" ||
    op.op === "insert_slides" ||
    op.op === "replace_slide"
      ? [op]
      : [],
  );
  const read = new Map(
    [...analyses.values()].flatMap((analysis) =>
      analysis.masterFooter
        ? [[analysis.master.id, analysis.masterFooter] as const]
        : [],
    ),
  );
  const footers = await readDeckFooters(
    new Set(created.flatMap((op) => opLayouts(op).map((l) => l.masterId))),
    new Set(created.flatMap((op) => anchorSlideOf(op, before) ?? [])),
    read.size > 0
      ? {
          hidden: new Set([...read.values()].flatMap(({ hidden }) => hidden)),
          masters: read,
        }
      : null,
  );
  for (const [id, file] of read) {
    const master = footers.masters.get(id);
    if (master && file.decision.kind === "keep" && file.decision.field) {
      master.decision = file.decision;
      master.footer = file.footer;
    }
  }
  return footers;
}

export { chatLanguage } from "./powerpointCardLanguage";

export interface PowerPointSubmissionDeps {
  support: PowerPointReadSupport;
  readEnabled: () => boolean;
  download?: FileDownloader;
  presentationName?: () => string;
  identity?: () => string | null;
  mac?: () => boolean;
  /**
   * Whether the pane declared notes_chart_write to the package (powerpointRoundTripOffered): the
   * one switch for notes, chart data and the hidden state. Without it they stay flags.
   */
  roundTripOffered?: () => boolean;
}

/**
 * The executor of `powerpoint_submit_changes`: checks every operation against the live deck,
 * stages the change by call id and returns a receipt with the card's preview. It never writes.
 */
export function createPowerPointSubmissionExecutor({
  support,
  readEnabled,
  download = downloadChatFile,
  presentationName = currentPowerPointPresentationName,
  identity = currentPowerPointIdentity,
  mac = powerpointIsMac,
  roundTripOffered = () => true,
}: PowerPointSubmissionDeps): ClientToolExecutor {
  const answers = new Map<
    string,
    { input: string; answer: Promise<ClientToolExecutionResult> }
  >();
  /** apply_master: checked against its file and the live deck, staged on a card of its own. */
  const submitApplyMaster = async (
    named: Extract<PowerPointChange, { op: "apply_master" }>,
    intent: string,
    context: ClientToolCallContext,
    chat: { language: string; catalog: Promise<boolean> },
  ): Promise<ClientToolExecutionResult> => {
    let change = named;
    let deck: DeckState;
    let leftovers: string[] = [];
    let kept = new Set<string>();
    try {
      deck = await readDeckState(new Set());
      leftovers = await readCarrierSlides().catch(() => []);
      // A carrier the user filled is a slide now: it stays and is planned as one.
      kept = await carriersWithContent(leftovers).catch(
        () => new Set(leftovers),
      );
      leftovers = leftovers.filter((id) => !kept.has(id));
      // The deck read's short ids ("256") name the slide it showed, as for every change.
      const short = expandShortSlideIds(
        (change.slides ?? []).map((slide) => slide.slideId),
        deck.slides.map((slide) => slide.id),
        deckReadSlideIds(identity()),
      );
      const renamed = (ids: ReadonlyMap<string, string>) => {
        if (ids.size > 0 && change.slides)
          change = {
            ...change,
            slides: change.slides.map((slide) => ({
              ...slide,
              slideId: ids.get(slide.slideId) ?? slide.slideId,
            })),
          };
      };
      renamed(short);
      // An id read before a round trip replaced its slide names the copy now, as for every change.
      const present = new Set(deck.slides.map((slide) => slide.id));
      const gone = (change.slides ?? [])
        .map((slide) => slide.slideId)
        .filter((id) => !present.has(id));
      if (gone.length > 0) renamed(await resolveReplacedSlides(gone));
    } catch {
      return terminal(
        "presentation_unreadable",
        "PowerPoint did not hand over the presentation, so nothing could be checked. Tell the user to try again.",
      );
    }
    const checked = await checkMasterFile(
      change.fileId,
      download,
      context.signal,
    );
    if (context.signal?.aborted) return { ok: false, error: "Stopped." };
    if (!checked.ok)
      return reject([
        {
          path: "/changes/0/fileId",
          code: checked.code,
          message: checked.message,
        },
      ]);
    const deadline = Date.now() + POWERPOINT_FILE_LIMITS.fileDeadlineMs;
    let analyses = new Map<string, LayoutAnalysis>();
    try {
      analyses = await layoutAnalyses(
        support,
        // Every layout of the masters the slides use, so roles are scored in each master's order.
        [...deck.layouts.values()]
          .filter((layout) =>
            deck.slides.some((slide) => slide.masterId === layout.masterId),
          )
          .map((layout) => layout.id),
        deadline,
        layoutAnalysesForRequest(context.messageId),
      );
    } catch {
      // Without the deck's layouts read, no slide has a role: the call names each slide's layout.
    }
    // An earlier apply_master of this file in this chat brought its master in: that one is new.
    const applied = appliedMasterOf(context.chatId);
    const planned = planApplyMaster({
      change,
      deck,
      file: checked.file,
      roles: deckLayoutRoles(analyses),
      leftovers,
      keptCarriers: [...kept],
      heldMasterIds: new Set(
        applied &&
        applied.fileId === checked.file.fileId &&
        deck.masters.has(applied.master.id)
          ? [applied.master.id]
          : [],
      ),
    });
    if (!planned.ok) return reject(planned.issues);
    const { draft } = planned;
    const before = deck.slides.map((slide) => slide.id);
    const positions = new Map(before.map((id, i) => [id, i + 1]));
    const undoSteps = predictedApplyMasterUndo(draft);
    // The card's items, like any change's: the master, the size, each slide's layout, the old ones.
    const items = boundedCardItems(
      powerpointCardItems({
        ops: [draft],
        before,
        after: before,
        titles: new Map(),
      }),
    );
    const language = (await chat.catalog) ? chat.language : interfaceLanguage();
    rememberPowerPointChange({
      callId: context.toolCallId,
      chatId: context.chatId,
      messageId: context.messageId,
      identity: identity(),
      intent,
      ops: [draft],
      before,
      slideIds: before,
      analyses: new Map(),
      editedSlides: new Map(),
      undoSteps,
      fileBytes: draft.file.bytes,
      footers: noDeckFooters(),
      flags: [],
      titles: new Map(),
      items,
    });
    return {
      ok: true,
      result: {
        draft_id: context.toolCallId,
        status: "awaiting_user",
        changes: 1,
        undo_steps: undoSteps,
        warnings: applyMasterReceipt(draft, positions),
        note: POWERPOINT_NOTHING_CHANGED_YET,
        approval_preview: applyMasterPreview({
          intent,
          items,
          language,
          draft,
          positions,
          undoSteps,
          presentationName: presentationName(),
          mac: mac(),
        }),
      },
    };
  };
  const submit = async (
    input: unknown,
    context: ClientToolCallContext,
  ): Promise<ClientToolExecutionResult> => {
    if (!support.writes)
      return terminal(
        "host_cannot_write",
        "This PowerPoint cannot be changed from the pane. Give the change to the user as text.",
      );
    if (!readEnabled())
      return terminal(
        "inclusion_off",
        "The user turned off the presentation for this chat. Nothing was changed; say what you would change.",
      );
    const parsed = parsePowerPointChanges(input);
    if (!parsed.ok) return reject(parsed.issues);
    const { intent } = parsed;
    // The change's own text on the card follows the conversation; buttons and headings stay in
    // the interface's language. Its catalog loads while the deck is read.
    let language = chatLanguage(parsed.language);
    // At most CATALOG_TIMEOUT_MS from here: past it, the change's text is in the interface's.
    const catalog = withinTime(
      loadCatalog(language).catch(() => false),
      false,
    );
    let { changes, flags: flagInputs } = parsed;
    // apply_master was measured on Windows only: elsewhere the master stays as it is.
    if (
      !support.applyMaster &&
      changes.some((change) => change.op === "apply_master")
    )
      return reject([
        {
          path: `/changes/${changes.findIndex((change) => change.op === "apply_master")}`,
          code: "invalid",
          message:
            "This PowerPoint cannot apply a master from the pane (only PowerPoint for Windows can): leave apply_master out, and tell the user how to apply the file's master by hand (Design > Themes > Browse for Themes).",
        },
      ]);
    if (changes.length === 1 && changes[0].op === "apply_master")
      return submitApplyMaster(changes[0], intent, context, {
        language,
        catalog,
      });
    // The card names these by title; moved and deleted ones also let the result find agenda lines.
    const titled = new Set(
      changes.flatMap((change) =>
        change.op === "delete_slide" ||
        change.op === "replace_slide" ||
        change.op === "move_slide" ||
        change.op === "duplicate_slide"
          ? [change.slideId]
          : [],
      ),
    );
    let deck: DeckState;
    try {
      // An id read before a round trip replaced its slide names the copy now.
      let named = [...changes, ...flagInputs].flatMap((item) =>
        (["slideId", "afterSlideId"] as const).flatMap((key) => {
          const value = (item as Record<string, unknown>)[key];
          return typeof value === "string" ? [value] : [];
        }),
      );
      deck = await readDeckState(titled);
      // The deck read's short ids ("256") name the slide it showed, else the one whose id starts
      // "256#"; drafts, cards and results carry the full id.
      const short = expandShortSlideIds(
        named,
        deck.slides.map((slide) => slide.id),
        deckReadSlideIds(identity()),
      );
      if (short.size > 0) {
        changes = withCurrentIds(changes, short);
        flagInputs = withCurrentIds(flagInputs, short);
        named = named.map((id) => short.get(id) ?? id);
        let retitle = false;
        for (const [from, to] of short)
          if (titled.has(from)) {
            titled.add(to);
            retitle = true;
          }
        if (retitle) deck = await readDeckState(titled);
      }
      const present = new Set(deck.slides.map((slide) => slide.id));
      const gone = named.filter(
        (id) => id !== "start" && id !== "end" && !present.has(id),
      );
      if (gone.length > 0) {
        const current = await resolveReplacedSlides(gone);
        if (current.size > 0) {
          changes = withCurrentIds(changes, current);
          flagInputs = withCurrentIds(flagInputs, current);
          for (const [from, to] of current)
            if (titled.has(from)) titled.add(to);
          deck = await readDeckState(titled);
        }
      }
    } catch {
      return terminal(
        "presentation_unreadable",
        "PowerPoint did not hand over the presentation, so nothing could be checked. Tell the user to try again.",
      );
    }
    let targets: EditTargets;
    try {
      targets = await readEditTargets(
        changes,
        new Set(deck.slides.map((slide) => slide.id)),
        [
          ...flagInputs.flatMap(({ slideId, shapeId }) =>
            slideId && shapeId ? [{ slideId, shapeId }] : [],
          ),
          // A chart's slide is read too, so the card numbers alike charts by their place.
          ...changes.flatMap((change) =>
            change.op === "set_chart_data"
              ? [{ slideId: change.slideId, shapeId: change.shapeId }]
              : [],
          ),
        ],
      );
    } catch {
      return terminal(
        "presentation_unreadable",
        "PowerPoint did not hand over the slides' shapes, so nothing could be checked. Tell the user to try again.",
      );
    }
    if (context.signal?.aborted) return { ok: false, error: "Stopped." };

    const deadline = Date.now() + POWERPOINT_FILE_LIMITS.fileDeadlineMs;
    // Keep-out zones matter only where a box moves or grows with its text.
    const boxMoves = (slideId: string, shapeId: string, op: string) =>
      op === "place_shape" ||
      targets.slides.get(slideId)?.shapes.find((shape) => shape.id === shapeId)
        ?.autoSize === GROW_TO_FIT;
    const zoneLayouts = changes.flatMap((change) =>
      isShapeChange(change) &&
      boxMoves(change.slideId, change.shapeId, change.op)
        ? deck.slides
            .filter((slide) => slide.id === change.slideId)
            .map((slide) => slide.layoutId)
        : [],
    );
    const layoutIds = changes.flatMap((change) => {
      switch (change.op) {
        case "add_slide":
        case "change_layout":
          return [change.layoutId];
        case "insert_slides":
          return change.applyLayoutId === null ? [] : [change.applyLayoutId];
        case "replace_slide":
          return [
            change.applyLayoutId ??
              deck.slides.find((slide) => slide.id === change.slideId)
                ?.layoutId ??
              "",
          ];
        default:
          return [];
      }
    });
    layoutIds.push(...zoneLayouts);
    let analyses = new Map<string, LayoutAnalysis>();
    try {
      analyses = await layoutAnalyses(
        support,
        layoutIds.filter((id) => deck.layouts.has(id)),
        deadline,
        layoutAnalysesForRequest(context.messageId),
      );
    } catch {
      // add_slide fills are refused without the placeholders; the checks after the write go without frames.
    }

    const files = new Map<string, FileCheck>();
    for (const change of changes) {
      if (change.op !== "insert_slides" && change.op !== "replace_slide")
        continue;
      const fileId = plainFileId(change.fileId);
      if (!files.has(fileId))
        files.set(
          fileId,
          await checkGeneratedFile(fileId, download, context.signal),
        );
    }
    if (context.signal?.aborted) return { ok: false, error: "Stopped." };

    let roundTrips = new Map<string, RoundTripSlideCheck>();
    if (support.roundTrip)
      try {
        roundTrips = await checkRoundTrips(
          changes,
          new Set(deck.slides.map((slide) => slide.id)),
          deadline,
          {
            fileIsCurrent: support.fileIsCurrent,
            presentationFile: support.presentationFile,
          },
        );
      } catch {
        // Every slide without its dry run turns its changes into flags.
      }
    if (context.signal?.aborted) return { ok: false, error: "Stopped." };

    const keepsOwnLayouts = changes.some(
      (change) =>
        change.op === "insert_slides" && change.applyLayoutId === null,
    );
    const deckFile = keepsOwnLayouts
      ? await readDeckFileLayouts(support, deck, deadline)
      : new Map<string, DeckFileLayout>();
    if (!(await catalog)) language = interfaceLanguage();
    // Flags made of operations quote what they would have written in the conversation's language.
    const validated = inLocale(language, () =>
      validatePowerPointChanges({
        changes,
        flags: flagInputs,
        deck,
        analyses,
        files,
        targets,
        templates: keepsOwnLayouts ? templateCopiesOf(context.chatId) : [],
        applied: appliedMasterOf(context.chatId),
        deckFile,
        roundTrips,
        roundTrip: {
          // The same switch as the reads' and the declared token's.
          supported: support.writes && support.roundTrip && roundTripOffered(),
          exportKeepsNotes: support.exportKeepsNotes,
        },
        applyMaster: support.writes && support.applyMaster,
      }),
    );
    if (!validated.ok) return reject(validated.issues);
    // Once the user gave the deck a master in this chat, new slides go on it, not on another one.
    const appliedMaster = appliedMasterOf(context.chatId)?.master;
    const appliedId =
      appliedMaster &&
      (deck.masters.has(appliedMaster.id)
        ? appliedMaster.id
        : [...deck.masters].find(
            ([, name]) => name === appliedMaster.name,
          )?.[0]);
    if (appliedMaster && appliedId) {
      const offMaster = validated.ops.filter((op) =>
        opLayouts(op).some((layout) => layout.masterId !== appliedId),
      );
      if (offMaster.length > 0)
        return reject(
          offMaster.slice(0, MAX_POWERPOINT_ISSUES).map((op) => ({
            path: `/changes/${op.index}`,
            code: "other_master" as const,
            message: `The user gave this presentation the master "${appliedMaster.name}" in this chat, and this puts slides on another master's layout. Use a layout of "${appliedMaster.name}" (powerpoint_read_layouts lists them), or ask the user before using another master.`,
          })),
        );
    }
    const { ops, warnings, editedSlides, flags } = validated;
    const before = deck.slides.map((slide) => slide.id);
    const positions = new Map(before.map((id, i) => [id, i + 1]));
    // A call whose every change is a flag writes nothing: accepted with nothing to apply, so the
    // server runs no apply and shows no card, and no correction attempt is used. The answer lists
    // the flags from this receipt.
    if (ops.length === 0)
      return {
        ok: true,
        result: {
          nothing_to_apply: true,
          flags: flags.map(flagOut),
          warnings: receiptWarnings(flags, warnings, positions, [], []),
          note: POWERPOINT_NOTHING_TO_APPLY_NOTE,
          // The flags under the answer are shown in the conversation's language.
          language,
        },
      };
    if (!support.exportKeepsNotes)
      for (const op of ops)
        if (op.op === "duplicate_slide")
          warnings.push({ kind: "copy_losses", slideId: op.slideId });
    // The layouts slides keep from their file are known only now; their analyses serve the checks.
    const mapped = [...new Set(ops.flatMap(opLayouts).map(({ id }) => id))];
    if (mapped.some((id) => !analyses.has(id)))
      try {
        analyses = await layoutAnalyses(
          support,
          [...new Set([...analyses.keys(), ...mapped])],
          deadline,
          layoutAnalysesForRequest(context.messageId),
        );
      } catch {
        // The checks after the write go without frames for those layouts.
      }
    let footers = noDeckFooters();
    try {
      footers = await readCreatedFooters(ops, before, analyses);
    } catch {
      // Created slides keep their footers as PowerPoint made them.
    }
    const footerLines = dropFootersNotTheDecks(ops, before, footers);
    let evenOut: EvenGroup[] = [];
    if (powerpointEvenOut())
      try {
        const planned = await planDeckEvenOut({
          support,
          ops,
          deck,
          analyses,
          deadline,
          cache: layoutAnalysesForRequest(context.messageId),
        });
        evenOut = planned.groups;
        analyses = planned.analyses;
      } catch {
        // The change goes without evening-out; its own slides keep their plan-time fit.
      }
    const undoSteps = predictedUndoSteps(
      ops,
      before,
      analyses,
      footers,
      evenOut,
    );
    const patchNotes = [...roundTrips].flatMap(([slideId, check]) =>
      ops.some((op) => isRoundTripDraft(op) && op.slideId === slideId)
        ? [...check.tries.values()].flatMap((tried) =>
            tried.ok
              ? tried.warnings.map(
                  (text) => `Slide ${positions.get(slideId) ?? 0}: ${text}`,
                )
              : [],
          )
        : [],
    );
    const modelWarnings = receiptWarnings(
      flags,
      warnings,
      positions,
      footerLines,
      patchNotes,
      support.writes && support.applyMaster,
    );
    const titles = new Map(
      deck.slides.flatMap((slide) =>
        titled.has(slide.id) ? [[slide.id, slide.title] as const] : [],
      ),
    );
    const after = intendedOrder(before, placementsOf(ops));
    const items = boundedCardItems(
      powerpointCardItems({
        ops,
        before,
        after,
        titles,
        masters: deck.masters,
        shapesOn: (slideId) => {
          const read = targets.slides.get(slideId);
          return read ? [...read.shapes, ...read.children] : null;
        },
        chartTitleOf: (slideId, shapeId) =>
          roundTrips.get(slideId)?.facts?.chartTitles.get(shapeId),
      }),
    );
    const preview = powerpointApprovalPreview({
      intent,
      items,
      warnings: warnings.map((warning) =>
        cardWarning(warning, positions.get(warning.slideId) ?? 0),
      ),
      undoSteps,
      actions: powerpointChangeActions(changes),
      presentationName: presentationName(),
      mac: mac(),
      notes: [
        ...copiesNote(ops, positions),
        ...cardNotes(createdSlidePlans(ops, before, analyses, footers)),
        ...fitNotes(ops, evenOut, positions),
      ],
      language,
    });
    // The card names every warning, so each overlap it names counts as approved knowingly.
    for (const op of ops)
      if (op.op === "place_shape")
        op.announced = warnings.flatMap((warning) =>
          "key" in warning &&
          warning.slideId === op.slideId &&
          warning.key.startsWith(`${op.shape.id}|`)
            ? [warning.key]
            : [],
        );
    const used = new Set([
      ...ops.flatMap(opLayouts).map(({ id }) => id),
      ...[...editedSlides.values()].map((slide) => slide.layoutId),
      ...evenOut.flatMap((group) =>
        group.members.map((member) => member.sample.layoutId),
      ),
    ]);
    rememberPowerPointChange({
      callId: context.toolCallId,
      chatId: context.chatId,
      messageId: context.messageId,
      identity: identity(),
      intent,
      ops,
      before,
      slideIds: [
        ...new Set(
          changes.flatMap((change) => [
            ...("slideId" in change ? [change.slideId] : []),
            ...("afterSlideId" in change &&
            change.afterSlideId !== null &&
            change.afterSlideId !== "start" &&
            change.afterSlideId !== "end"
              ? [change.afterSlideId]
              : []),
          ]),
        ),
      ],
      analyses: new Map([...analyses].filter(([id]) => used.has(id))),
      editedSlides,
      undoSteps,
      fileBytes: ops.reduce(
        (sum, op) => sum + ("file" in op ? op.file.bytes : 0),
        0,
      ),
      footers,
      evenOut,
      flags,
      titles,
      items,
    });
    return {
      ok: true,
      result: {
        draft_id: context.toolCallId,
        status: "awaiting_user",
        changes: ops.length,
        undo_steps: undoSteps,
        warnings: modelWarnings,
        ...(flags.length > 0 ? { flags: flags.map(flagOut) } : {}),
        note: POWERPOINT_NOTHING_CHANGED_YET,
        approval_preview: preview,
      },
    };
  };
  return (input, context) => {
    if (!context)
      return Promise.resolve({
        ok: false,
        error: "No request to check this change for.",
      });
    let serialized: string;
    try {
      serialized = JSON.stringify(input) ?? "";
    } catch {
      return Promise.resolve({ ok: false, error: "Expected JSON arguments." });
    }
    // A redelivered call gets its first answer, so its files are downloaded once.
    const earlier = answers.get(context.toolCallId);
    if (earlier && earlier.input === serialized) return earlier.answer;
    const answer = submit(input, context).catch(() =>
      terminal(
        "presentation_unreadable",
        "PowerPoint failed while the change was checked. Nothing was changed; tell the user to try again.",
      ),
    );
    answers.set(context.toolCallId, { input: serialized, answer });
    while (answers.size > MAX_ANSWERS)
      answers.delete(answers.keys().next().value!);
    return answer;
  };
}
