import { formatFileSize } from "@erato/frontend/library";
import { t } from "@lingui/core/macro";

import {
  appointmentPhrase,
  appointmentRefusal,
  appointmentSteps,
} from "./outlookAppointmentChanges";
import {
  downloadAttachmentFile,
  fetchChatAttachments,
} from "./outlookChatAttachments";
import {
  APPOINTMENT_RECIPIENT_FIELDS,
  MESSAGE_RECIPIENT_FIELDS,
  isWebOutlook,
  liveOutlookItem,
  mailboxSupports,
  readItemCategories,
  readMasterCategories,
  readOrganizerAddress,
  readRecipients,
  recipientLabel,
  recipientsOf,
  sameAddress,
} from "./outlookItemAccess";
import {
  OUTLOOK_ITEM_CHANGE_ACTIONS,
  isAppointmentChange,
  parseOutlookItemChanges,
} from "./outlookItemChanges";
import { stageWithinBudget } from "../../core/clientActions/stagingBudget";

import type { AppointmentStep } from "./outlookAppointmentChanges";
import type {
  ItemRecipient,
  LiveOutlookItem,
  OutlookItemKind,
  RecipientField,
} from "./outlookItemAccess";
import type {
  ItemChangeIssue,
  OutlookItemChange,
  OutlookItemChangeAction,
} from "./outlookItemChanges";
import type { ChatFileDownloader } from "../../utils/chatFile";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
  ClientToolExecutor,
} from "@erato/frontend/library";

/** One write the apply makes, as the check resolved it against the open item. */
export type ItemChangeStep =
  | {
      kind: "recipients";
      field: RecipientField;
      add: ItemRecipient[];
      remove: ItemRecipient[];
    }
  | { kind: "attachment"; name: string; bytes: Uint8Array }
  | { kind: "categories"; add: string[]; remove: string[] }
  | AppointmentStep;

type RecipientChange = Extract<OutlookItemChange, { field: RecipientField }>;

const isRecipientChange = (
  change: OutlookItemChange,
): change is RecipientChange => "field" in change;

export interface StagedItemChange {
  callId: string;
  messageId: string;
  /** The host's item object the change was checked on (see `sameOutlookItem`). */
  item: object;
  kind: OutlookItemKind;
  steps: ItemChangeStep[];
}

export const OUTLOOK_NOTHING_CHANGED_YET =
  "Nothing is changed until the user decides.";
const MAX_STAGED = 16;
const MAX_SUMMARY_CHARS = 480;

const staged = new Map<string, StagedItemChange>();

export const stagedItemChange = (callId: string) => staged.get(callId);
export const forgetStagedItemChange = (callId: string) =>
  void staged.delete(callId);
export const resetStagedItemChangesForTests = () => staged.clear();

const stagedBytes = ({ steps }: StagedItemChange) =>
  steps.reduce(
    (sum, step) => sum + (step.kind === "attachment" ? step.bytes.length : 0),
    0,
  );

function stage(change: StagedItemChange): void {
  stageWithinBudget(staged, change.callId, change, MAX_STAGED, stagedBytes);
}

type Recovery = "repair_arguments" | "read_current_context" | "cannot_continue";

const reject = (
  issues: ItemChangeIssue[],
  recovery: Recovery = "repair_arguments",
): ClientToolExecutionResult => ({
  ok: false,
  error:
    recovery === "cannot_continue"
      ? "The change cannot be made here and nothing was changed."
      : "The change was rejected and nothing was changed: fix what the errors name and send the whole call again.",
  validationErrors: issues.slice(0, 16),
  submissionFeedback: {
    terminal: recovery === "cannot_continue",
    recovery,
  },
});

const issue = (path: string, code: string, message: string) => ({
  path,
  code,
  message,
});

const unreadable = issue(
  "",
  "item_unreadable",
  "Outlook did not answer while the change was checked. Nothing was changed; tell the user to try again.",
);

const KIND_NAMES: Record<OutlookItemKind, string> = {
  message_compose: "an email being written",
  message_read: "a received email",
  appointment_compose: "an appointment being edited",
};

function fieldsFor(kind: OutlookItemKind): readonly RecipientField[] {
  if (kind === "message_compose") return MESSAGE_RECIPIENT_FIELDS;
  if (kind === "appointment_compose") return APPOINTMENT_RECIPIENT_FIELDS;
  return [];
}

const NEEDS_COMPOSE =
  "only while the user writes an email or edits an appointment";

const notSupported = (path: string, what: string, version: string) =>
  issue(
    path,
    "not_supported",
    `This Outlook version cannot ${what} from the pane (it lacks Mailbox ${version}). Tell the user to do it in Outlook.`,
  );

/** Why the open item cannot take this change, or null when it can. */
function refusal(
  change: OutlookItemChange,
  live: LiveOutlookItem,
  path: string,
): ItemChangeIssue | null {
  if (isAppointmentChange(change))
    return appointmentRefusal(change, live, path);
  if (change.op === "add_categories" || change.op === "remove_categories") {
    if (!mailboxSupports("1.8"))
      return notSupported(path, "change categories", "1.8");
    if (live.kind !== "message_read" && isWebOutlook())
      return issue(
        path,
        "not_supported_here",
        "Outlook on the web and new Outlook on Windows do not let add-ins change the categories of an item being written. Tell the user to set them in Outlook.",
      );
    return null;
  }
  if (change.op === "add_attachments") {
    if (live.kind === "message_read")
      return issue(
        path,
        "not_compose",
        `Files are attached ${NEEDS_COMPOSE}; the open item is ${KIND_NAMES[live.kind]}.`,
      );
    return mailboxSupports("1.8")
      ? null
      : notSupported(path, "attach files", "1.8");
  }
  if (!isRecipientChange(change)) return null;
  const fields = fieldsFor(live.kind);
  if (fields.length === 0)
    return issue(
      path,
      "not_compose",
      `Recipients change ${NEEDS_COMPOSE}; the open item is ${KIND_NAMES[live.kind]}.`,
    );
  if (!fields.includes(change.field))
    return issue(
      `${path}/field`,
      "wrong_field",
      `The open item is ${KIND_NAMES[live.kind]}; use one of: ${fields.join(", ")}.`,
    );
  return null;
}

const holds = (list: readonly ItemRecipient[], email: string) =>
  list.some((entry) => sameAddress(entry.email, email));

/**
 * The field after the changes in order, from what it holds now: one step per field, with only
 * what is added and what is removed, so a later edit by the user survives the apply.
 */
function recipientSteps(
  changes: readonly RecipientChange[],
  current: ReadonlyMap<RecipientField, ItemRecipient[]>,
  organizer: string | null,
): ItemChangeStep[] {
  const steps: ItemChangeStep[] = [];
  for (const [field, before] of current) {
    let after = [...before];
    for (const change of changes) {
      if (change.field !== field) continue;
      if (change.op === "remove_recipients")
        after = after.filter(
          (entry) =>
            !change.emails.some((email) => sameAddress(email, entry.email)),
        );
      else {
        if (change.op === "set_recipients")
          after = after.filter((entry) =>
            change.recipients.some((kept) =>
              sameAddress(kept.email, entry.email),
            ),
          );
        for (const entry of change.recipients)
          if (!holds(after, entry.email)) after.push(entry);
      }
    }
    const add = after.filter((entry) => !holds(before, entry.email));
    const remove = before.filter(
      (entry) =>
        !holds(after, entry.email) &&
        !(organizer && sameAddress(entry.email, organizer)),
    );
    if (add.length > 0 || remove.length > 0)
      steps.push({ kind: "recipients", field, add, remove });
  }
  return steps;
}

const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** Only names of the mailbox's category list go on an item, spelled as the list has them. */
function categoryStep(
  changes: readonly OutlookItemChange[],
  master: readonly string[],
  before: readonly string[],
): { step: ItemChangeStep | null; issues: ItemChangeIssue[] } {
  const issues: ItemChangeIssue[] = [];
  let after = [...before];
  changes.forEach((change, index) => {
    if (change.op === "remove_categories")
      after = after.filter(
        (name) => !change.categories.some((gone) => sameName(gone, name)),
      );
    if (change.op !== "add_categories") return;
    change.categories.forEach((wanted, at) => {
      const name = master.find((known) => sameName(known, wanted));
      if (!name) {
        const available = master.slice(0, 30).join(", ") || "none";
        issues.push(
          issue(
            `/changes/${index}/categories/${at}`,
            "unknown_category",
            `"${wanted}" is not in this mailbox's category list, and the pane does not add to that list. Available: ${available}.`,
          ),
        );
      } else if (!after.some((held) => sameName(held, name))) after.push(name);
    });
  });
  const add = after.filter((name) => !before.includes(name));
  const remove = before.filter((name) => !after.includes(name));
  return {
    step:
      add.length > 0 || remove.length > 0
        ? { kind: "categories", add, remove }
        : null,
    issues,
  };
}

function fieldLabel(field: RecipientField): string {
  switch (field) {
    case "to":
      return t({ id: "officeAddin.outlook.changes.field.to", message: "To" });
    case "cc":
      return t({ id: "officeAddin.outlook.changes.field.cc", message: "Cc" });
    case "bcc":
      return t({ id: "officeAddin.outlook.changes.field.bcc", message: "Bcc" });
    case "required_attendees":
      return t({
        id: "officeAddin.outlook.changes.field.required",
        message: "Required attendees",
      });
    case "optional_attendees":
      return t({
        id: "officeAddin.outlook.changes.field.optional",
        message: "Optional attendees",
      });
  }
}

const listed = (entries: readonly ItemRecipient[]) =>
  entries.map(recipientLabel).join(", ");

function addRemovePhrase(label: string, added: string, removed: string) {
  const parts: string[] = [];
  if (added)
    parts.push(
      t({ id: "officeAddin.outlook.changes.add", message: `add ${added}` }),
    );
  if (removed)
    parts.push(
      t({
        id: "officeAddin.outlook.changes.remove",
        message: `remove ${removed}`,
      }),
    );
  return `${label}: ${parts.join(", ")}`;
}

function recipientPhrase(
  step: Extract<ItemChangeStep, { kind: "recipients" }>,
): string {
  return addRemovePhrase(
    fieldLabel(step.field),
    listed(step.add),
    listed(step.remove),
  );
}

function attachmentPhrase(
  steps: readonly Extract<ItemChangeStep, { kind: "attachment" }>[],
): string {
  const files = steps
    .map(({ name, bytes }) => `${name} (${formatFileSize(bytes.length)})`)
    .join(", ");
  return t({
    id: "officeAddin.outlook.changes.attach",
    message: `Attach: ${files}`,
  });
}

/** One phrase per field, then the attached files together. */
function stepPhrases(steps: readonly ItemChangeStep[]): string[] {
  const phrases: string[] = [];
  const files: Extract<ItemChangeStep, { kind: "attachment" }>[] = [];
  for (const step of steps)
    if (step.kind === "recipients") phrases.push(recipientPhrase(step));
    else if (step.kind === "attachment") files.push(step);
    else if (step.kind === "categories")
      phrases.push(
        addRemovePhrase(
          t({
            id: "officeAddin.outlook.changes.categories",
            message: "Categories",
          }),
          step.add.join(", "),
          step.remove.join(", "),
        ),
      );
    else phrases.push(appointmentPhrase(step, addRemovePhrase));
  if (files.length > 0) phrases.push(attachmentPhrase(files));
  return phrases;
}

const STEP_ACTIONS: Record<ItemChangeStep["kind"], OutlookItemChangeAction> = {
  recipients: OUTLOOK_ITEM_CHANGE_ACTIONS.recipients,
  attachment: OUTLOOK_ITEM_CHANGE_ACTIONS.attachments,
  categories: OUTLOOK_ITEM_CHANGE_ACTIONS.categories,
  time: OUTLOOK_ITEM_CHANGE_ACTIONS.appointment,
  location: OUTLOOK_ITEM_CHANGE_ACTIONS.appointment,
  locations: OUTLOOK_ITEM_CHANGE_ACTIONS.appointment,
  recurrence: OUTLOOK_ITEM_CHANGE_ACTIONS.appointment,
  sensitivity: OUTLOOK_ITEM_CHANGE_ACTIONS.appointment,
};

export interface ItemChangePreview {
  title: string;
  summary: string;
  actions: OutlookItemChangeAction[];
}

/** The card's text, or null when it cannot show every address, file and value. */
export function itemChangePreview(
  kind: OutlookItemKind,
  steps: readonly ItemChangeStep[],
): ItemChangePreview | null {
  const title =
    kind === "appointment_compose"
      ? t({
          id: "officeAddin.outlook.changes.titleAppointment",
          message: "Change this appointment",
        })
      : t({
          id: "officeAddin.outlook.changes.titleEmail",
          message: "Change this email",
        });
  const summary = stepPhrases(steps).join("; ");
  if ([...summary].length > MAX_SUMMARY_CHARS) return null;
  return {
    title,
    summary,
    actions: [...new Set(steps.map((step) => STEP_ACTIONS[step.kind]))],
  };
}

export interface ItemChangeCheckDeps {
  live?: () => LiveOutlookItem | null;
  download?: ChatFileDownloader;
}

/**
 * The model's call that proposes a change to the open email or appointment: it checks the change
 * against the item as it is now and stages it. Nothing changes until the server's apply call, which
 * the user approves on the card.
 */
export function createOutlookItemChangeSubmission({
  live = liveOutlookItem,
  download = downloadAttachmentFile,
}: ItemChangeCheckDeps = {}): ClientToolExecutor {
  const answers = new Map<
    string,
    { input: string; answer: Promise<ClientToolExecutionResult> }
  >();
  const check = async (
    input: unknown,
    context: ClientToolCallContext,
  ): Promise<ClientToolExecutionResult> => {
    const parsed = parseOutlookItemChanges(input);
    if (!parsed.ok) return reject(parsed.issues);
    const open = live();
    if (!open)
      return reject(
        [
          issue(
            "",
            "no_item",
            "No email or appointment the pane can change is open. Tell the user to open the draft or appointment and ask again.",
          ),
        ],
        "cannot_continue",
      );
    const issues = parsed.changes.flatMap((change, index) => {
      const refused = refusal(change, open, `/changes/${index}`);
      return refused ? [refused] : [];
    });
    if (issues.length > 0) return reject(issues);

    const recipientChanges = parsed.changes.filter(isRecipientChange);
    const current = new Map<RecipientField, ItemRecipient[]>();
    let organizer: string | null = null;
    try {
      for (const change of recipientChanges)
        if (!current.has(change.field)) {
          const recipients = recipientsOf(open, change.field);
          if (!recipients) throw new Error(change.field);
          current.set(change.field, await readRecipients(recipients));
        }
      if (recipientChanges.length > 0 && open.kind === "appointment_compose")
        organizer = await readOrganizerAddress(open);
    } catch {
      return reject([unreadable], "cannot_continue");
    }
    const organizerRemovals = parsed.changes.flatMap((change, index) =>
      change.op === "remove_recipients" &&
      organizer &&
      change.emails.some((email) => sameAddress(email, organizer))
        ? [
            issue(
              `/changes/${index}/emails`,
              "organizer",
              "The organizer stays on their own meeting; leave their address out.",
            ),
          ]
        : [],
    );
    if (organizerRemovals.length > 0) return reject(organizerRemovals);
    const steps = recipientSteps(recipientChanges, current, organizer);
    if (
      parsed.changes.some(
        (change) =>
          change.op === "add_categories" || change.op === "remove_categories",
      )
    ) {
      let master: string[];
      let held: string[];
      try {
        [master, held] = await Promise.all([
          readMasterCategories(),
          readItemCategories(open),
        ]);
      } catch {
        return reject([unreadable], "cannot_continue");
      }
      const categories = categoryStep(parsed.changes, master, held);
      if (categories.issues.length > 0) return reject(categories.issues);
      if (categories.step) steps.push(categories.step);
    }
    if (parsed.changes.some(isAppointmentChange)) {
      let appointment: Awaited<ReturnType<typeof appointmentSteps>>;
      try {
        appointment = await appointmentSteps(parsed.changes, open);
      } catch {
        return reject([unreadable], "cannot_continue");
      }
      if (appointment.issues.length > 0) return reject(appointment.issues);
      steps.push(...appointment.steps);
    }
    const wantedFiles = parsed.changes.flatMap((change, index) =>
      change.op === "add_attachments"
        ? change.files.map((file, at) => ({
            file,
            path: `/changes/${index}/files/${at}`,
          }))
        : [],
    );
    if (wantedFiles.length > 0) {
      const fetched = await fetchChatAttachments(
        wantedFiles,
        download,
        context.signal,
      );
      if (!fetched.ok)
        return reject(
          fetched.issues,
          fetched.terminal ? "cannot_continue" : "repair_arguments",
        );
      const seen = new Set<string>();
      for (const file of fetched.files)
        if (!seen.has(`${file.fileId}|${file.name}`)) {
          seen.add(`${file.fileId}|${file.name}`);
          steps.push({
            kind: "attachment",
            name: file.name,
            bytes: file.bytes,
          });
        }
    }
    if (context.signal?.aborted) return { ok: false, error: "Stopped." };
    if (steps.length === 0)
      return reject(
        [
          issue(
            "/changes",
            "no_change",
            "The item already looks like this, so there is nothing to change. Tell the user.",
          ),
        ],
        "cannot_continue",
      );
    const preview = itemChangePreview(open.kind, steps);
    if (!preview)
      return reject([
        issue(
          "/changes",
          "card_too_long",
          `The approval card shows about ${MAX_SUMMARY_CHARS} characters and must name every change. Send fewer changes in this call and tell the user which ones are left.`,
        ),
      ]);
    stage({
      callId: context.toolCallId,
      messageId: context.messageId,
      item: open.item,
      kind: open.kind,
      steps,
    });
    return {
      ok: true,
      result: {
        draft_id: context.toolCallId,
        status: "awaiting_user",
        changes: steps.length,
        note: OUTLOOK_NOTHING_CHANGED_YET,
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
    const serialized = JSON.stringify(input ?? null);
    const earlier = answers.get(context.toolCallId);
    if (earlier && earlier.input === serialized) return earlier.answer;
    const answer = check(input, context).catch(() =>
      reject(
        [
          issue(
            "",
            "host_error",
            "Outlook failed while the change was checked. Nothing was changed; tell the user to try again.",
          ),
        ],
        "cannot_continue",
      ),
    );
    answers.set(context.toolCallId, { input: serialized, answer });
    while (answers.size > MAX_STAGED)
      answers.delete(answers.keys().next().value!);
    return answer;
  };
}
