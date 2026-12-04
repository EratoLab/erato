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
import { predictedUndoSteps } from "./powerpointChangeWrite";
import {
  parsePowerPointChanges,
  powerpointChangeActions,
  powerpointRecovery,
} from "./powerpointChanges";
import { LEFT_OFF_WHEN_EMPTY, readDeckFooters } from "./powerpointDeckFooters";
import { currentPowerPointPresentationName } from "./powerpointFacet";
import { POWERPOINT_FILE_LIMITS, withPresentationFile } from "./powerpointFile";
import { downloadChatFile, plainFileId } from "./powerpointGeneratedFile";
import { layoutAnalyses, layoutAnalysesForRequest } from "./powerpointLayouts";
import { layoutTwin, readPptxLayouts } from "./powerpointPackage";
import {
  GROW_TO_FIT,
  isShapeChange,
  readEditTargets,
} from "./powerpointShapeChanges";
import { jsonBytes } from "./powerpointShapeRead";
import { templateCopiesOf } from "./powerpointTemplateTool";

import type { CardNote } from "./powerpointApprovalPreview";
import type {
  DeckState,
  DraftOp,
  FileCheck,
  ValidationWarning,
} from "./powerpointChangeValidation";
import type {
  PowerPointChangeCode,
  PowerPointChangeIssue,
} from "./powerpointChanges";
import type { DeckFooters } from "./powerpointDeckFooters";
import type { FileDownloader } from "./powerpointGeneratedFile";
import type { LayoutAnalysis } from "./powerpointLayouts";
import type { PptxLayoutTwin } from "./powerpointPackage";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { EditTargets } from "./powerpointShapeChanges";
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

/** The number before "#" in an Office.js layout id is its sldLayoutId in the file. */
const fileLayoutId = (id: string) => /^(\d+)(?:#|$)/.exec(id)?.[1];

/** Every deck layout's twin from the presentation file; empty where the file is not read. */
async function readLayoutTwins(
  support: PowerPointReadSupport,
  deck: DeckState,
  deadline: number,
): Promise<Map<string, PptxLayoutTwin>> {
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
        return id ? [[id, layoutTwin(layout)] as const] : [];
      }),
    );
  } catch {
    return new Map();
  }
}

/** What the card says about created slides beyond their phrases: footers and the tidy-up. */
function cardNotes(
  ops: readonly DraftOp[],
  analyses: ReadonlyMap<string, LayoutAnalysis>,
  footers: ReadonlyMap<string, DeckFooters>,
): CardNote[] {
  const created = ops.flatMap((op) =>
    op.op === "add_slide" ||
    op.op === "insert_slides" ||
    op.op === "replace_slide"
      ? opLayouts(op).map((layout) => ({ op, layout }))
      : [],
  );
  if (created.length === 0) return [];
  const notes: CardNote[] = [];
  const declared = created.some(
    ({ layout }) => !!footers.get(layout.masterId)?.declared,
  );
  const showsFooter = created.some(({ layout }) =>
    analyses.get(layout.id)?.shownFooters.includes("Footer"),
  );
  if (declared) notes.push("footer");
  else if (showsFooter && footers.size > 0) notes.push("noFooter");
  const tidy = created.some(({ op, layout }) => {
    if (op.op !== "add_slide") return !("twinned" in op && op.twinned);
    if (op.fill.length === 0) return false;
    const filled = new Set(op.fill.map((fill) => fill.placeholder));
    return (analyses.get(layout.id)?.placeholders ?? []).some(
      (placeholder) =>
        !filled.has(placeholder) &&
        !!placeholder.type &&
        LEFT_OFF_WHEN_EMPTY.has(placeholder.type),
    );
  });
  if (tidy) notes.push("tidy");
  return notes;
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
    const { changes, intent } = parsed;
    const titled = new Set(
      changes.flatMap((change) =>
        change.op === "delete_slide" || change.op === "replace_slide"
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
      deck,
      analyses,
      files,
      targets,
      templates: keepsOwnLayouts ? templateCopiesOf(context.chatId) : [],
      layoutTwins: keepsOwnLayouts
        ? await readLayoutTwins(support, deck, deadline)
        : new Map(),
    });
    if (!validated.ok) return reject(validated.issues);
    const { ops, warnings, editedSlides } = validated;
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
    const createdOn = new Set(
      ops.flatMap((op) =>
        op.op === "add_slide" ||
        op.op === "insert_slides" ||
        op.op === "replace_slide"
          ? opLayouts(op).map((layout) => layout.masterId)
          : [],
      ),
    );
    let footers = new Map<string, DeckFooters>();
    try {
      footers = await readDeckFooters(createdOn);
    } catch {
      // Created slides keep their footers as PowerPoint made them.
    }
    const before = deck.slides.map((slide) => slide.id);
    const undoSteps = predictedUndoSteps(ops, before);
    const positions = new Map(before.map((id, i) => [id, i + 1]));
    const modelWarnings: string[] = [];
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
      actions: powerpointChangeActions(changes),
      presentationName: presentationName(),
      mac: mac(),
      notes: cardNotes(ops, analyses, footers),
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
    });
    return {
      ok: true,
      result: {
        draft_id: context.toolCallId,
        status: "awaiting_user",
        changes: changes.length,
        undo_steps: undoSteps,
        warnings: modelWarnings,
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
