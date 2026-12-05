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
import {
  footerPlan,
  noDeckFooters,
  readDeckFooters,
} from "./powerpointDeckFooters";
import { planDeckEvenOut } from "./powerpointEvenOut";
import { currentPowerPointPresentationName } from "./powerpointFacet";
import { POWERPOINT_FILE_LIMITS, withPresentationFile } from "./powerpointFile";
import { notTheDecks } from "./powerpointFooterRule";
import { downloadChatFile, plainFileId } from "./powerpointGeneratedFile";
import { layoutAnalyses, layoutAnalysesForRequest } from "./powerpointLayouts";
import { powerpointEvenOut } from "./powerpointLimits";
import { layoutTwin, officeFileId, readPptxLayouts } from "./powerpointPackage";
import {
  GROW_TO_FIT,
  isShapeChange,
  readEditTargets,
} from "./powerpointShapeChanges";
import { jsonBytes } from "./powerpointShapeRead";
import { templateCopiesOf } from "./powerpointTemplateTool";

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
const MAX_QUOTED_FOOTER = 30;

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
      deckFile: keepsOwnLayouts
        ? await readDeckFileLayouts(support, deck, deadline)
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
    const before = deck.slides.map((slide) => slide.id);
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
    const positions = new Map(before.map((id, i) => [id, i + 1]));
    const modelWarnings: string[] = [];
    for (const text of [
      ...warnings.map((warning) =>
        powerpointModelWarning(warning, positions.get(warning.slideId) ?? 0),
      ),
      ...footerLines,
    ]) {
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
