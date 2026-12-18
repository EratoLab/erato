import { plural, t } from "@lingui/core/macro";

import {
  onceByCallId,
  wordApplyAnswer,
  WORD_APPLY_BUSY_WAIT_MS,
  wordReplayedApply,
} from "./wordApplyCall";
import {
  markWordApplyDone,
  markWordApplyWriting,
} from "./wordApplyCallMarkers";
import { revertWordDocumentPlan } from "./wordApplyDocumentPlan";
import { wordApplyPolicy } from "./wordApplyPolicy";
import { wordChangeTitle } from "./wordApprovalPreview";
import { markWordOwnImport } from "./wordChangeJournal";
import {
  restoreWordContentControlLocks,
  unlockWordContentControlsForImport,
} from "./wordContentControlWrite";
import {
  captureWordDocumentPackage,
  currentWordDocumentUrl,
  encodeWordDocumentBackup,
  insertWordDocumentFile,
  supportsWordDocumentPackage,
  syncWordDocumentImport,
  wordDocumentFileToOoxml,
  wordWrittenPackageFingerprint,
} from "./wordDocumentPackage";
import { readWordPackage } from "./wordDocumentPackageCodec";
import { wordDocumentReadSession } from "./wordDocumentReadTool";
import { captureWordAuthoringSnapshot } from "./wordDocumentXml";
import { finishWordEmptyDocumentImport } from "./wordEmptyDocumentImport";
import { wordImportPlaceholderIssue } from "./wordInPlaceRoute";
import { beginWithin } from "./wordPlanApply";
import {
  forgetWordTemplateSteps,
  noteWordTemplateStep,
  noteWordTemplateTableStyle,
} from "./wordTemplateGuard";
import {
  buildWordTemplateForBlankDocument,
  MAX_WORD_TEMPLATE_BYTES,
  readWordTemplate,
  WordTemplateRefusal,
  wordTemplateHash,
  verifyWordTemplateImport,
} from "./wordTemplatePackage";
import { wordWriteBridge } from "./wordWriteBridge";
import { wordWriteHost } from "./wordWriteHost";
import { chatFileDownloader, plainChatFileId } from "../../utils/chatFile";

import type { WordApplyCallResult } from "./wordApplyCall";
import type { WordApprovalPreview } from "./wordApprovalPreview";
import type { WordContentControlLocks } from "./wordContentControlWrite";
import type { WordDocumentReadSession } from "./wordDocumentReadTool";
import type {
  WordTemplateLeftOut,
  WordTemplateRoleStyles,
  WordTemplateSummary,
} from "./wordTemplatePackage";
import type { WordWriteBridge } from "./wordWriteBridge";
import type { ChatFileDownloader } from "../../utils/chatFile";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
  ClientToolExecutor,
} from "@erato/frontend/library";

export const WORD_SUBMIT_TEMPLATE_TOOL = "submit_template";
export const WORD_APPLY_TEMPLATE_TOOL = "apply_template";
/** The approval the server asks for every time before a template replaces the document's look. */
export const WORD_APPLY_TEMPLATE_ACTION = "word.apply_template";

export type WordTemplateCode =
  | WordTemplateRefusal["code"]
  | "template_not_found"
  | "import_off"
  | "tracking_on"
  | "host_unavailable"
  | "no_document";

/** A checked template, waiting for the user's decision. Pane memory only: a reload loses it, and
 * its apply answers unavailable. */
export interface WordTemplateDraft {
  draftId: string;
  identity: string;
  messageId: string;
  chatId: string | null;
  name: string;
  hash: string;
  documentUrl: string;
  /** The open document's package fingerprint when the draft was made. */
  fingerprint: string;
  bytes: Uint8Array;
  summary: WordTemplateSummary;
  roleStyles: WordTemplateRoleStyles;
  leftOut: WordTemplateLeftOut[];
}

/** The template step's own Revert backup, kept apart from the single slot later writes replace. */
export interface WordTemplateBackup {
  identity: string;
  hash: string;
  before: string;
  afterFingerprint: string;
  name: string;
}

const drafts = new Map<string, WordTemplateDraft>();
const backups = new Map<string, WordTemplateBackup>();
/** Templates applied (or possibly applied) per document, by hash: never imported twice. */
const applied = new Map<string, Set<string>>();

export function forgetWordTemplateState(): void {
  drafts.clear();
  backups.clear();
  applied.clear();
  forgetWordTemplateSteps();
}

export const wordTemplateDraft = (id: string) => drafts.get(id);
export const wordTemplateBackup = (id: string) => backups.get(id);

/** A file of this chat, read through the backend's same-origin proxy where it has one. */
const downloadTemplateFile = chatFileDownloader("word-apply-template");

const NOTHING_DONE =
  "Nothing is changed until the user decides on a card. Do not say the template was applied.";

const refusal = (
  code: WordTemplateCode,
  message: string,
): ClientToolExecutionResult => ({
  ok: false,
  error: message,
  validationErrors: [
    { path: code === "template_not_found" ? "/fileId" : "", code, message },
  ],
});

const LEFT_OUT_TEXT: Record<WordTemplateLeftOut, string> = {
  "body-text": "the template's own text and sample content",
  "building-blocks": "the template's building blocks",
  "embedded-fonts": "fonts embedded in the template",
  "linked-pictures": "pictures linked to outside files",
  "bound-fields":
    "header fields bound to document data (they show their last value)",
  "custom-xml": "the template's custom XML data",
  comments: "the template's comments",
};

function parseInput(input: unknown): string | null {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;
  const record = input as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 1 || keys[0] !== "fileId") return null;
  const fileId =
    typeof record.fileId === "string" ? plainChatFileId(record.fileId) : "";
  return fileId ? fileId : null;
}

async function trackingMode(): Promise<string | undefined> {
  const host = wordWriteHost();
  if (!host) return undefined;
  return host.run(async (context) => {
    context.document.load("changeTrackingMode");
    await context.sync();
    return String(context.document.changeTrackingMode);
  });
}

/**
 * The model's proposal: checks the template and the open document, builds the package, and stages
 * it for the user's decision. Nothing is written here.
 */
export function createWordSubmitTemplateExecutor({
  download = downloadTemplateFile,
  bridge = wordWriteBridge,
}: {
  download?: ChatFileDownloader;
  bridge?: () => WordWriteBridge | null;
} = {}): ClientToolExecutor {
  return async (input, context) => {
    if (!context)
      return refusal("host_unavailable", "This call needs the open Word pane.");
    const fileId = parseInput(input);
    if (!fileId)
      return refusal(
        "template_not_found",
        "Pass exactly {fileId}: the template file as the chat shows it.",
      );
    noteWordTemplateStep(context.chatId);
    const host = bridge();
    const identity = host?.documentIdentity();
    if (!host || !identity)
      return refusal("no_document", "No Word document is open in this pane.");
    if (wordApplyPolicy().wholeDocumentImport === "off")
      return refusal(
        "import_off",
        "Templates can't be applied in this Word (whole-document changes are turned off here). Apply it in Word for Windows or Mac, or open a new document from the template there.",
      );
    if (!supportsWordDocumentPackage() || !wordWriteHost())
      return refusal(
        "host_unavailable",
        "This Word can't apply a template from the pane. Open a new document from the template in Word instead.",
      );
    const downloaded = await download(
      fileId,
      MAX_WORD_TEMPLATE_BYTES,
      context.signal,
    );
    if (!downloaded.ok)
      return downloaded.tooLarge
        ? refusal(
            "template_too_large",
            "The template is larger than 10 MB. Save it without sample pictures, or open a new document from it in Word.",
          )
        : refusal(
            "template_not_found",
            `The template file could not be read (${downloaded.reason || "not found"}). Ask the user to attach it again.`,
          );
    try {
      const template = readWordTemplate(downloaded.file.bytes);
      const hash = wordTemplateHash(template);
      if (applied.get(identity)?.has(hash))
        return {
          ok: true,
          result: {
            status: "already_applied",
            template: { name: downloaded.file.name },
            note: "This template is already applied to the open document. Do not submit it again.",
          },
        };
      if ((await trackingMode()) !== "Off")
        return refusal(
          "tracking_on",
          "Track Changes is on, and a template can't be applied as tracked changes. Ask the user to turn Track Changes off first.",
        );
      const live = await captureWordDocumentPackage();
      const build = buildWordTemplateForBlankDocument(
        readWordPackage(live.bytes),
        template,
      );
      if (
        wordImportPlaceholderIssue(
          live.ooxml,
          wordDocumentFileToOoxml(build.bytes),
        )
      )
        return refusal(
          "template_unsafe",
          "The template's placeholders can't be checked after the import. Open a new document from the template in Word instead.",
        );
      const draft: WordTemplateDraft = {
        draftId: context.toolCallId,
        identity,
        messageId: context.messageId,
        chatId: context.chatId,
        name: downloaded.file.name,
        hash: build.hash,
        documentUrl: live.documentUrl,
        fingerprint: live.fingerprint,
        bytes: build.bytes,
        summary: build.summary,
        roleStyles: build.roleStyles,
        leftOut: build.leftOut,
      };
      drafts.set(draft.draftId, draft);
      const preview: WordApprovalPreview = {
        title: wordChangeTitle(),
        summary: wordTemplateCardSummary(draft),
        actions: [WORD_APPLY_TEMPLATE_ACTION],
        decide_on_screen: false,
      };
      return {
        ok: true,
        result: {
          status: "awaiting_user",
          draft_id: draft.draftId,
          template: { name: draft.name },
          summary: wordTemplateModelSummary(draft),
          left_out: draft.leftOut.map((item) => LEFT_OUT_TEXT[item]),
          note: NOTHING_DONE,
          approval_preview: preview,
        },
      };
    } catch (error) {
      if (error instanceof WordTemplateRefusal)
        return refusal(error.code, error.message);
      return refusal(
        "host_unavailable",
        "Word did not hand over the document. Ask the user to check for a Grant Access prompt in Word, then try again.",
      );
    }
  };
}

/** What the user reads on the card, in their language. */
export function wordTemplateCardSummary(draft: WordTemplateDraft): string {
  const { summary } = draft;
  const parts: string[] = [];
  const styles = summary.changedStyles.length + summary.addedStyles;
  if (styles)
    parts.push(
      t({
        id: "officeAddin.word.template.styles",
        message: plural(styles, { one: "# style", other: "# styles" }),
      }),
    );
  if (summary.theme)
    parts.push(
      t({ id: "officeAddin.word.template.theme", message: "the theme" }),
    );
  const headers =
    summary.headers.default || summary.headers.first || summary.headers.even;
  const footers =
    summary.footers.default || summary.footers.first || summary.footers.even;
  if (headers || footers)
    parts.push(
      t({
        id: "officeAddin.word.template.headersFooters",
        message: "headers and footers",
      }),
    );
  if (summary.page)
    parts.push(
      t({ id: "officeAddin.word.template.page", message: "the page setup" }),
    );
  const what = parts.join(", ");
  const name = draft.name;
  const lead = t({
    id: "officeAddin.word.template.cardSummary",
    message: `Use the template ${name}: ${what}. Your document stays blank; the template's own text is not added.`,
  });
  const more = draft.leftOut.filter((item) => item !== "body-text").length;
  return more
    ? `${lead} ${t({
        id: "officeAddin.word.template.cardLeftOut",
        message:
          "Some parts of the template are left out; Erato names them in its answer.",
      })}`
    : lead;
}

/** What the model reads: plain facts it can relay. */
function wordTemplateModelSummary(draft: WordTemplateDraft): string {
  const { summary } = draft;
  const kinds = (k: { default: boolean; first: boolean; even: boolean }) =>
    [k.default && "default", k.first && "first page", k.even && "even pages"]
      .filter(Boolean)
      .join(", ") || "none";
  const page = summary.page
    ? `${summary.page.widthCm} × ${summary.page.heightCm} cm${summary.page.landscape ? " landscape" : ""}`
    : "unchanged";
  return [
    `Styles: ${summary.changedStyles.join(", ") || "no role style"} change, ${summary.addedStyles} new.`,
    summary.theme
      ? `Theme ${summary.theme.name ?? ""} (headings ${summary.theme.headings ?? "?"}, body ${summary.theme.body ?? "?"}).`
      : "No theme.",
    `Headers: ${kinds(summary.headers)}. Footers: ${kinds(summary.footers)}.`,
    `Page: ${page}.`,
  ].join(" ");
}

export type WordTemplateApplyResult = WordApplyCallResult & {
  role_styles?: WordTemplateRoleStyles;
  /** What did not arrive as the template has it, by role (style, theme, header, page setup). */
  mismatched?: string[];
};

/** Word for Windows records the import and the empty-paragraph fix-up as two Undo steps (Phase 0
 * item 9). */
const WORD_TEMPLATE_UNDO_STEPS = 2;

/** The built-in styles the import must not flatten, by their names in English and German Word. */
const ROLE_STYLE_NAMES = new Set([
  "Normal",
  "Standard",
  "Title",
  "Titel",
  "Header",
  "Kopfzeile",
  "Footer",
  "Fußzeile",
  "Table Grid",
  "Tabellenraster",
  "List Bullet",
  "Aufzählungszeichen",
  "List Number",
  "Listennummer",
  "Heading 1",
  "Heading 2",
  "Heading 3",
  "Überschrift 1",
  "Überschrift 2",
  "Überschrift 3",
]);

/**
 * Phase 0 recheck (Word for Windows 16.0.20625): in a document that lacks the numbered built-in
 * styles or holds them only latent, as a new blank document does, Word writes an indent of 0 into
 * Heading 1–3 and List Bullet/Number on import and loses their hanging indents, unless their
 * paragraph formats were read right before. Blank documents only: in a document whose text uses
 * these styles the same read strips heading numbers (item 6). The role check reports it if Word
 * flattens them anyway.
 */
async function readRoleStylesBeforeImport(
  context: Word.RequestContext,
): Promise<void> {
  if (
    !globalThis.Office?.context?.requirements?.isSetSupported("WordApi", "1.5")
  )
    return;
  const styles = context.document.getStyles();
  styles.load("items/nameLocal,items/type,items/builtIn");
  await context.sync();
  const roles = styles.items.filter((style) =>
    ROLE_STYLE_NAMES.has(style.nameLocal),
  );
  if (!roles.length) return;
  for (const style of roles)
    style.load(
      "nameLocal,paragraphFormat/leftIndent,paragraphFormat/firstLineIndent,paragraphFormat/spaceAfter",
    );
  await context.sync();
}

/**
 * Imports a staged template into the same, unchanged document, then checks that Word holds the
 * package it was given. The original file is kept for Revert before anything is written.
 */
export async function runWordTemplateDraft(
  draft: WordTemplateDraft,
  onWriting: () => void,
): Promise<{ result: WordTemplateApplyResult; backup?: WordTemplateBackup }> {
  const host = wordWriteHost();
  if (!host) return { result: { status: "unavailable", reason: "no_pane" } };
  let writing = false;
  let imported = false;
  let locks: WordContentControlLocks = [];
  let before: string | undefined;
  try {
    return await host.run(async (context) => {
      const live = await captureWordDocumentPackage();
      if (
        live.documentUrl !== draft.documentUrl ||
        live.fingerprint !== draft.fingerprint
      )
        return { result: { status: "stale", reason: "document_changed" } };
      context.document.load("changeTrackingMode");
      await context.sync();
      if (context.document.changeTrackingMode !== "Off")
        return { result: { status: "failed", reason: "tracking_on" } };
      before = encodeWordDocumentBackup(live);
      const expectedOoxml = wordDocumentFileToOoxml(draft.bytes);
      markWordOwnImport();
      await unlockWordContentControlsForImport(context, {
        onLocksCaptured: (value) => {
          locks = value;
        },
        onMutationStart: () => {
          if (currentWordDocumentUrl() !== live.documentUrl)
            throw new Error("The active document changed before unlocking");
          writing = true;
          onWriting();
        },
      });
      if (currentWordDocumentUrl() !== live.documentUrl)
        throw new Error("The active document changed before import");
      await readRoleStylesBeforeImport(context);
      writing = true;
      onWriting();
      insertWordDocumentFile(context, draft.bytes);
      await syncWordDocumentImport(context);
      imported = true;
      await finishWordEmptyDocumentImport(context, expectedOoxml);
      const after = await captureWordDocumentPackage();
      if (
        after.documentUrl !== live.documentUrl ||
        currentWordDocumentUrl() !== live.documentUrl
      )
        return {
          result: { status: "unconfirmed", reason: "document_switched" },
        };
      context.document.load("changeTrackingMode");
      await context.sync();
      const actual = captureWordAuthoringSnapshot(
        after.ooxml,
        "recovery",
        String(context.document.changeTrackingMode),
        true,
        "verify",
      );
      // By role, not by package: Word rewrites a template import throughout (Phase 0 item 14).
      const mismatched = verifyWordTemplateImport(
        readWordPackage(draft.bytes),
        readWordPackage(after.bytes),
      );
      const backup: WordTemplateBackup = {
        identity: draft.identity,
        hash: draft.hash,
        before,
        afterFingerprint: wordWrittenPackageFingerprint(
          after.ooxml,
          live.ooxml,
          actual.fingerprint,
        ).fingerprint,
        name: draft.name,
      };
      return {
        backup,
        result: !mismatched.length
          ? {
              status: "applied",
              verified: true,
              changed: [wordTemplateModelSummary(draft)],
              left_out: draft.leftOut.map((item) => LEFT_OUT_TEXT[item]),
              role_styles: draft.roleStyles,
              undo_steps: WORD_TEMPLATE_UNDO_STEPS,
            }
          : {
              status: "partial",
              verified: false,
              changed: [wordTemplateModelSummary(draft)],
              left_out: draft.leftOut.map((item) => LEFT_OUT_TEXT[item]),
              role_styles: draft.roleStyles,
              undo_steps: WORD_TEMPLATE_UNDO_STEPS,
              needs_follow_up: true,
              reason: "not_verified",
              mismatched: mismatched.slice(0, 8),
            },
      };
    });
  } catch {
    if (!imported && locks.length)
      await restoreWordContentControlLocks(host, locks, {
        canRestore: () => currentWordDocumentUrl() === draft.documentUrl,
      });
    return {
      result: writing
        ? { status: "unconfirmed", reason: "host_error" }
        : { status: "failed", reason: "host_error" },
    };
  }
}

/** The server's call after the user allowed the template: once per call id, on the same
 * document. */
export function createWordApplyTemplateExecutor({
  session = wordDocumentReadSession,
  readEnabled,
  bridge = wordWriteBridge,
}: {
  session?: WordDocumentReadSession;
  readEnabled: () => boolean;
  bridge?: () => WordWriteBridge | null;
}): ClientToolExecutor {
  return onceByCallId(
    async ({ submissionCallId }, context: ClientToolCallContext) => {
      const replay = wordReplayedApply(context.toolCallId);
      if ("done" in replay) return replay.done;
      const host = bridge();
      if (!host)
        return wordApplyAnswer({ status: "unavailable", reason: "no_pane" });
      const draft = drafts.get(submissionCallId);
      const identity = host.documentIdentity();
      if (!draft)
        return wordApplyAnswer({
          status: replay.writing ? "unconfirmed" : "unavailable",
          reason: replay.writing ? "reloaded_during_write" : "capture_lost",
        });
      if (!identity || draft.identity !== identity)
        return wordApplyAnswer({
          status: "unavailable",
          reason: "other_document",
        });
      if (context.signal?.aborted)
        return wordApplyAnswer({ status: "failed", reason: "stopped" });
      if (!(await beginWithin(host, WORD_APPLY_BUSY_WAIT_MS)))
        return wordApplyAnswer({ status: "failed", reason: "busy" });
      let outcome: Awaited<ReturnType<typeof runWordTemplateDraft>>;
      try {
        if (context.signal?.aborted)
          return wordApplyAnswer({ status: "failed", reason: "stopped" });
        outcome = await runWordTemplateDraft(draft, () =>
          markWordApplyWriting(context.toolCallId, identity),
        );
      } finally {
        host.endOperation();
      }
      const { result, backup } = outcome;
      if (["applied", "partial", "unconfirmed"].includes(result.status)) {
        drafts.delete(submissionCallId);
        const hashes = applied.get(identity) ?? new Set<string>();
        hashes.add(draft.hash);
        applied.set(identity, hashes);
        noteWordTemplateTableStyle(identity, draft.roleStyles.table);
      }
      if (backup) backups.set(submissionCallId, backup);
      if (
        result.status !== "stale" &&
        readEnabled() &&
        context.chatId &&
        session.holdsCopyFor({
          chatId: context.chatId,
          messageId: context.messageId,
        })
      )
        result.snapshot = session.reserveSuccessor({
          chatId: context.chatId,
          messageId: context.messageId,
          identity,
        });
      markWordApplyDone(context.toolCallId, identity, result);
      return wordApplyAnswer(result);
    },
  );
}

/**
 * Revert of a template step: restores the document as it was before the template, but only
 * while it is exactly as the template left it (a later write must be reverted first).
 */
export async function revertWordTemplate(
  submissionCallId: string,
  bridge: () => WordWriteBridge | null = wordWriteBridge,
): Promise<"reverted" | "stale" | "unavailable" | "busy" | "failed"> {
  const backup = backups.get(submissionCallId);
  const host = bridge();
  if (!backup || !host || host.documentIdentity() !== backup.identity)
    return "unavailable";
  if (!host.beginOperation()) return "busy";
  try {
    const result = await revertWordDocumentPlan(
      backup.before,
      backup.afterFingerprint,
    );
    if (result.status === "reverted") {
      backups.delete(submissionCallId);
      applied.get(backup.identity)?.delete(backup.hash);
      noteWordTemplateTableStyle(backup.identity, undefined);
      return "reverted";
    }
    return result.status === "stale" ? "stale" : "failed";
  } finally {
    host.endOperation();
  }
}
