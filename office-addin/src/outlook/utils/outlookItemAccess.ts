import { callOfficeAsync } from "../../utils/officeAsync";
import {
  isAppointmentCompose,
  isMessageRead,
  resolveSupportedMailboxItem,
  type SupportedOutlookItem,
} from "../sessionPolicy";

/** A wedged host must fail the call instead of holding the turn (ERMAIN-431). */
export const ITEM_CALL_TIMEOUT_MS = 15_000;

export type OutlookItemKind =
  | "message_compose"
  | "message_read"
  | "appointment_compose";

export interface LiveOutlookItem {
  item: SupportedOutlookItem;
  kind: OutlookItemKind;
}

/** The open item the pane supports; appointments open as an attendee stay out. */
export function liveOutlookItem(): LiveOutlookItem | null {
  const item = resolveSupportedMailboxItem(
    globalThis.Office?.context?.mailbox?.item,
  );
  if (!item) return null;
  if (isMessageRead(item)) return { item, kind: "message_read" };
  if (isAppointmentCompose(item)) return { item, kind: "appointment_compose" };
  return { item, kind: "message_compose" };
}

const readItemId = (item: unknown): string | undefined =>
  typeof item === "object" &&
  item !== null &&
  typeof (item as { subject?: unknown }).subject === "string" &&
  typeof (item as { itemId?: unknown }).itemId === "string"
    ? (item as { itemId: string }).itemId
    : undefined;

/**
 * Whether two host item objects are the same item: a received email by its id, anything else by
 * the object, which Outlook replaces only on ItemChanged (an unsaved draft has no id).
 */
export function sameOutlookItem(a: unknown, b: unknown): boolean {
  if (a === b) return !!a;
  const id = readItemId(a);
  return !!id && id === readItemId(b);
}

export function mailboxSupports(version: string): boolean {
  return (
    globalThis.Office?.context?.requirements?.isSetSupported?.(
      "Mailbox",
      version,
    ) ?? false
  );
}

/** Outlook on the web and new Outlook on Windows, which run the web build of Office.js. */
export function isWebOutlook(): boolean {
  const hostName = globalThis.Office?.context?.mailbox?.diagnostics?.hostName;
  return hostName === "OutlookWebApp" || hostName === "newOutlookWindows";
}

/** Classic Outlook on Windows; Mac reports the same host name. */
export function isClassicWindowsOutlook(): boolean {
  return (
    globalThis.Office?.context?.mailbox?.diagnostics?.hostName === "Outlook" &&
    String(globalThis.Office?.context?.diagnostics?.platform) === "PC"
  );
}

export type RecipientField =
  | "to"
  | "cc"
  | "bcc"
  | "required_attendees"
  | "optional_attendees";

export const MESSAGE_RECIPIENT_FIELDS: readonly RecipientField[] = [
  "to",
  "cc",
  "bcc",
];
export const APPOINTMENT_RECIPIENT_FIELDS: readonly RecipientField[] = [
  "required_attendees",
  "optional_attendees",
];

export interface ItemRecipient {
  email: string;
  name: string | null;
}

/** The field's Recipients object, or null where this kind of item has no such field. */
export function recipientsOf(
  live: LiveOutlookItem,
  field: RecipientField,
): Office.Recipients | null {
  if (live.kind === "message_compose") {
    const item = live.item as Office.MessageCompose;
    if (field === "to") return item.to;
    if (field === "cc") return item.cc;
    if (field === "bcc") return item.bcc ?? null;
    return null;
  }
  if (live.kind === "appointment_compose") {
    const item = live.item as Office.AppointmentCompose;
    if (field === "required_attendees") return item.requiredAttendees;
    if (field === "optional_attendees") return item.optionalAttendees;
  }
  return null;
}

export async function readRecipients(
  recipients: Office.Recipients,
): Promise<ItemRecipient[]> {
  const details = await callOfficeAsync<Office.EmailAddressDetails[] | null>(
    (callback) => recipients.getAsync(callback),
    { timeoutMs: ITEM_CALL_TIMEOUT_MS },
  );
  return (details ?? []).map(({ emailAddress, displayName }) => ({
    email: emailAddress,
    name: displayName || null,
  }));
}

const asEmailUser = ({ email, name }: ItemRecipient): Office.EmailUser => ({
  emailAddress: email,
  displayName: name ?? email,
});

/** Office.js takes at most 100 entries per addAsync or setAsync (NumberOfRecipientsExceeded). */
const RECIPIENTS_PER_CALL = 100;

export async function addRecipients(
  recipients: Office.Recipients,
  add: readonly ItemRecipient[],
): Promise<void> {
  for (let at = 0; at < add.length; at += RECIPIENTS_PER_CALL) {
    const chunk = add.slice(at, at + RECIPIENTS_PER_CALL).map(asEmailUser);
    await callOfficeAsync<void>(
      (callback) => recipients.addAsync(chunk, callback),
      { timeoutMs: ITEM_CALL_TIMEOUT_MS },
    );
  }
}

/** Replaces the field: the first 100 with setAsync, the rest added after them. */
export async function setRecipients(
  recipients: Office.Recipients,
  next: readonly ItemRecipient[],
): Promise<void> {
  const first = next.slice(0, RECIPIENTS_PER_CALL).map(asEmailUser);
  await callOfficeAsync<void>(
    (callback) => recipients.setAsync(first, callback),
    { timeoutMs: ITEM_CALL_TIMEOUT_MS },
  );
  await addRecipients(recipients, next.slice(RECIPIENTS_PER_CALL));
}

/**
 * The organizer of the appointment being edited, which getAsync of the attendees can include:
 * from Office.js (Mailbox 1.7), else the signed-in user, who edits as organizer.
 */
export async function readOrganizerAddress(
  live: LiveOutlookItem,
): Promise<string | null> {
  const organizer = (live.item as Office.AppointmentCompose).organizer;
  if (mailboxSupports("1.7") && typeof organizer?.getAsync === "function") {
    const details = await callOfficeAsync<Office.EmailAddressDetails | null>(
      (callback) => organizer.getAsync(callback),
      { timeoutMs: ITEM_CALL_TIMEOUT_MS },
    );
    if (details?.emailAddress) return details.emailAddress;
  }
  return globalThis.Office?.context?.mailbox?.userProfile?.emailAddress || null;
}

export const sameAddress = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** The address is always shown: a display name could pose as another address. */
export function recipientLabel({ email, name }: ItemRecipient): string {
  const trimmed = name?.trim();
  return trimmed && !sameAddress(trimmed, email)
    ? `${trimmed} <${email}>`
    : email;
}

type WithCategories = { categories: Office.Categories };

/** The names in the mailbox's category list (Mailbox 1.8); only these can go on an item. */
export async function readMasterCategories(): Promise<string[]> {
  const master = await callOfficeAsync<Office.CategoryDetails[] | null>(
    (callback) => Office.context.mailbox.masterCategories.getAsync(callback),
    { timeoutMs: ITEM_CALL_TIMEOUT_MS },
  );
  return (master ?? []).map(({ displayName }) => displayName);
}

export async function readItemCategories(
  live: LiveOutlookItem,
): Promise<string[]> {
  const categories = await callOfficeAsync<Office.CategoryDetails[] | null>(
    (callback) =>
      (live.item as unknown as WithCategories).categories.getAsync(callback),
    { timeoutMs: ITEM_CALL_TIMEOUT_MS },
  );
  return (categories ?? []).map(({ displayName }) => displayName);
}

export function changeItemCategories(
  live: LiveOutlookItem,
  change: "add" | "remove",
  names: readonly string[],
): Promise<void> {
  const categories = (live.item as unknown as WithCategories).categories;
  return callOfficeAsync<void>(
    (callback) =>
      change === "add"
        ? categories.addAsync([...names], callback)
        : categories.removeAsync([...names], callback),
    { timeoutMs: ITEM_CALL_TIMEOUT_MS },
  );
}
