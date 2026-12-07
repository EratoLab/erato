import { rememberPowerPointChange } from "./powerpointAcceptedChanges";
import {
  powerpointApprovalPreview,
  powerpointIsMac,
} from "./powerpointApprovalPreview";
import {
  checkGeneratedFile,
  opLayouts,
  readDeckState,
  validatePowerPointChanges,
} from "./powerpointChangeValidation";
import {
  anchorSlideOf,
  createdSlidePlans,
  predictedUndoSteps,
} from "./powerpointChangeWrite";
import {
  parsePowerPointChanges,
  powerpointChangeActions,
  powerpointRecovery,
} from "./powerpointChanges";
import { noDeckFooters, readDeckFooters } from "./powerpointDeckFooters";
import { planDeckEvenOut } from "./powerpointEvenOut";
import { currentPowerPointPresentationName } from "./powerpointFacet";
import { POWERPOINT_FILE_LIMITS, withPresentationFile } from "./powerpointFile";
import { downloadChatFile, plainFileId } from "./powerpointGeneratedFile";
import { layoutAnalyses, layoutAnalysesForRequest } from "./powerpointLayouts";
import { powerpointEvenOut } from "./powerpointLimits";
import { layoutTwin, readPptxLayouts } from "./powerpointPackage";
import {
  GROW_TO_FIT,
  isShapeChange,
  readEditTargets,
} from "./powerpointShapeChanges";
import { jsonBytes } from "./powerpointShapeRead";
import { templateCopiesOf } from "./powerpointTemplateTool";
import { flagOut, flagWarning } from "./powerpointWriteGuard";

import type { CardNote } from "./powerpointApprovalPreview";
import type {
  DeckFileLayout,
  DeckState,
  DraftOp,
  FileCheck,
  ValidationWarning,
} from "./powerpointChangeValidation";
import type { CreatedSlidePlan } from "./powerpointChangeWrite";
import type {
  PowerPointChangeCode,
  PowerPointChangeIssue,
} from "./powerpointChanges";
import type { DeckFooters } from "./powerpointDeckFooters";
import type { EvenGroup } from "./powerpointEvenOut";
import type { FileDownloader } from "./powerpointGeneratedFile";
import type { LayoutAnalysis } from "./powerpointLayouts";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { EditTargets } from "./powerpointShapeChanges";
import type { PowerPointFlag } from "./powerpointWriteGuard";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
  ClientToolExecutor,
} from "@erato/frontend/library";

export const POWERPOINT_NOTHING_CHANGED_YET =
  "Nothing is changed until the user decides.";
/** The receipt's warnings stay well inside the 512 bytes the replayed receipt keeps. */
const MAX_WARNING_BYTES = 300;
const MAX_ANSWERS = 32;

/** The open presentation's URL; null for a deck never saved. */
export function currentPowerPointIdentity(): string | null {
  return globalThis.Office?.context?.document?.url || null;
}

export function powerpointModelWarning(
  warning: ValidationWarning,
  position: number,
): string {
  switch (warning.kind) {
    case "replace_losses":
      return `Slide ${position}: the old slide's speaker notes, comments, animations, transitions and hidden state may go with it.`;
    case "copy_losses":
      return `Slide ${position}: the copy may lack the slide's speaker notes and comments.`;
    case "layout_leaves_text":
      return `Slide ${position}: text in placeholders the new layout lacks stays where it is.`;
    case "mixed_format":
      return `Slide ${position}: the mixed formatting in the changed text of “${warning.shape}” becomes one style.`;
    case "link_removed":
      return `Slide ${position}: the link on the changed text of “${warning.shape}” is removed.`;
    case "line_break_goes":
      return `Slide ${position}: the line break in the rewritten paragraph of “${warning.shape}” goes.`;
    case "height_from_text":
      return `Slide ${position}: PowerPoint sets the height of “${warning.shape}” from its text, so the height is not written.`;
    case "format_stays":
      return `Slide ${position}: the moved paragraphs of “${warning.shape}” take the formatting of the places they move to.`;
    case "merge_joins_text":
      return `Slide ${position}: several of the cells merged in “${warning.shape}” hold text, which PowerPoint may not all keep.`;
    case "overlap":
      return `Slide ${position}: “${warning.shape}” will overlap “${warning.other}”.`;
    case "keep_out":
      return `Slide ${position}: “${warning.shape}” will reach into the layout's ${warning.zone} area.`;
  }
}

const reject = (
  issues: PowerPointChangeIssue[],
): ClientToolExecutionResult => ({
  ok: false,
  error:
    "The change was rejected and nothing was changed: fix what the errors name and send the whole call again.",
  validationErrors: issues,
  submissionFeedback: powerpointRecovery(issues),
});

const terminal = (code: PowerPointChangeCode, message: string) =>
  reject([{ path: "", code, message }]);

const MAX_REFUSED_TEXT = 300;
const clip = (text: string) =>
  text.length > MAX_REFUSED_TEXT
    ? `${text.slice(0, MAX_REFUSED_TEXT - 1)}…`
    : text;

/** A call whose every change is a flag stages nothing: the flags come back for the model to name. */
function nothingWritable(
  flags: readonly PowerPointFlag[],
): ClientToolExecutionResult {
  return {
    ok: false,
    error:
      "Nothing in this change can be written from the pane, so nothing was staged: give the user each change below to make by hand.",
    validationErrors: flags.map((flag) => {
      const where = [
        ...(flag.position !== null ? [`slide ${flag.position}`] : []),
        flag.target.replace(/_/g, " "),
        ...(flag.shape ? [`“${clip(flag.shape)}”`] : []),
      ].join(", ");
      const change = `${flag.old !== null ? `“${clip(flag.old)}” → ` : ""}“${clip(flag.proposed)}”`;
      return {
        path: flag.path,
        code: "not_writable",
        message: `${where}: ${change}${flag.reason ? ` (${clip(flag.reason)})` : ""}`,
      };
    }),
  };
}

/** The number before "#" in an Office.js layout id is its sldLayoutId in the file. */
const fileLayoutId = (id: string) => /^(\d+)(?:#|$)/.exec(id)?.[1];

/** Every deck layout as the presentation file has it; empty where the file is not read. */
async function readDeckFileLayouts(
  support: PowerPointReadSupport,
  deck: DeckState,
  deadline: number,
): Promise<Map<string, DeckFileLayout>> {
  if (!support.presentationFile) return new Map();
  const ids = new Map(
    [...deck.layouts.keys()].flatMap((id) => {
      const own = fileLayoutId(id);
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

/** What the card says about created slides beyond their phrases: footers and the tidy-up. */
function cardNotes(plans: readonly CreatedSlidePlan[]): CardNote[] {
  const notes: CardNote[] = [];
  if (plans.some(({ footer }) => footer && "write" in footer))
    notes.push("footer");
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
 * The live footers of the masters slides are created on, where the file says the slides' footer
 * holds a field: that one is kept, as plain text would replace the field.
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
  const footers = await readDeckFooters(
    new Set(created.flatMap((op) => opLayouts(op).map((l) => l.masterId))),
    new Set(created.flatMap((op) => anchorSlideOf(op, before) ?? [])),
  );
  for (const analysis of analyses.values()) {
    const master = footers.masters.get(analysis.master.id);
    if (
      master &&
      analysis.masterFooter?.kind === "keep" &&
      analysis.masterFooter.field
    )
      master.decision = analysis.masterFooter;
  }
  return footers;
}

export interface PowerPointSubmissionDeps {
  support: PowerPointReadSupport;
  readEnabled: () => boolean;
  download?: FileDownloader;
  presentationName?: () => string;
  identity?: () => string | null;
  mac?: () => boolean;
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
}: PowerPointSubmissionDeps): ClientToolExecutor {
  const answers = new Map<
    string,
    { input: string; answer: Promise<ClientToolExecutionResult> }
  >();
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
    const { changes, intent, flags: flagInputs } = parsed;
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
      deck = await readDeckState(titled);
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
        flagInputs.flatMap(({ slideId, shapeId }) =>
          slideId && shapeId ? [{ slideId, shapeId }] : [],
        ),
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

    const keepsOwnLayouts = changes.some(
      (change) =>
        change.op === "insert_slides" && change.applyLayoutId === null,
    );
    const validated = validatePowerPointChanges({
      changes,
      flags: flagInputs,
      deck,
      analyses,
      files,
      targets,
      templates: keepsOwnLayouts ? templateCopiesOf(context.chatId) : [],
      deckFile: keepsOwnLayouts
        ? await readDeckFileLayouts(support, deck, deadline)
        : new Map(),
    });
    if (!validated.ok) return reject(validated.issues);
    const { ops, warnings, editedSlides, flags } = validated;
    if (ops.length === 0) return nothingWritable(flags);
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
    const before = deck.slides.map((slide) => slide.id);
    let footers = noDeckFooters();
    try {
      footers = await readCreatedFooters(ops, before, analyses);
    } catch {
      // Created slides keep their footers as PowerPoint made them.
    }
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
    const positions = new Map(before.map((id, i) => [id, i + 1]));
    const flagged = flagWarning(flags);
    const modelWarnings: string[] = flagged ? [flagged] : [];
    for (const warning of warnings) {
      const text = powerpointModelWarning(
        warning,
        positions.get(warning.slideId) ?? 0,
      );
      if (jsonBytes([...modelWarnings, text]) > MAX_WARNING_BYTES) break;
      modelWarnings.push(text);
    }
    const { preview, shown } = powerpointApprovalPreview({
      intent,
      ops,
      deck,
      warnings,
      undoSteps,
      flags: flags.length,
      actions: powerpointChangeActions(changes),
      presentationName: presentationName(),
      mac: mac(),
      notes: [
        ...cardNotes(createdSlidePlans(ops, before, analyses, footers)),
        ...fitNotes(ops, evenOut, positions),
      ],
    });
    // Only an overlap the card named counts as approved knowingly.
    for (const op of ops)
      if (op.op === "place_shape")
        op.announced = shown.flatMap((warning) =>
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
      titles: new Map(
        deck.slides.flatMap((slide) =>
          titled.has(slide.id) ? [[slide.id, slide.title] as const] : [],
        ),
      ),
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
