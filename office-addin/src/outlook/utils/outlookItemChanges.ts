import type { ItemRecipient, RecipientField } from "./outlookItemAccess";
import type { ClientToolValidationIssue } from "@erato/frontend/library";

/** Model-facing names: frozen once a configuration package references them. */
export const OUTLOOK_NAMESPACE = "outlook";
export const OUTLOOK_SUBMIT_ITEM_CHANGES_TOOL = "outlook_submit_item_changes";
export const OUTLOOK_APPLY_ITEM_CHANGES_TOOL = "outlook_apply_item_changes";

/**
 * The facet actions a checked change uses, as the receipt names them: a facet's
 * `client_actions_always_ask` that lists one makes every change that uses it ask.
 */
export const OUTLOOK_ITEM_CHANGE_ACTIONS = {
  recipients: "outlook.change_recipients",
  attachments: "outlook.add_attachments",
  categories: "outlook.change_categories",
} as const;

export type OutlookItemChangeAction =
  (typeof OUTLOOK_ITEM_CHANGE_ACTIONS)[keyof typeof OUTLOOK_ITEM_CHANGE_ACTIONS];

export type OutlookItemChange =
  | {
      op: "set_recipients" | "add_recipients";
      field: RecipientField;
      recipients: ItemRecipient[];
    }
  | { op: "remove_recipients"; field: RecipientField; emails: string[] }
  | { op: "add_attachments"; files: ChatFileRef[] }
  | { op: "add_categories" | "remove_categories"; categories: string[] };

/** A file of the chat, by the id the chat shows, and the name it gets in Outlook. */
export interface ChatFileRef {
  fileId: string;
  name: string | null;
}

export type ItemChangeIssue = ClientToolValidationIssue;

export const MAX_CHANGES = 20;
const MAX_RECIPIENTS = 100;
const MAX_EMAIL_CHARS = 320;
const MAX_NAME_CHARS = 255;
export const MAX_FILES = 10;
const MAX_FILE_ID_CHARS = 200;
const MAX_CATEGORIES = 20;
const EMAIL_PATTERN = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
const RECIPIENT_FIELDS: readonly RecipientField[] = [
  "to",
  "cc",
  "bcc",
  "required_attendees",
  "optional_attendees",
];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

class Reader {
  readonly issues: ItemChangeIssue[] = [];

  fail(path: string, code: string, message: string): null {
    this.issues.push({ path, code, message });
    return null;
  }

  object(
    value: unknown,
    path: string,
    required: readonly string[],
    optional: readonly string[] = [],
  ): Record<string, unknown> | null {
    if (!isObject(value)) return this.fail(path, "type", "Expected an object.");
    const known = new Set([...required, ...optional]);
    for (const key of Object.keys(value))
      if (!known.has(key))
        this.fail(`${path}/${key}`, "unknown_field", `Unknown field "${key}".`);
    for (const key of required)
      if (!(key in value))
        this.fail(`${path}/${key}`, "missing", `"${key}" is required.`);
    return value;
  }

  array(
    value: unknown,
    path: string,
    min: number,
    max: number,
  ): unknown[] | null {
    if (!Array.isArray(value))
      return this.fail(path, "type", "Expected an array.");
    if (value.length < min)
      return this.fail(path, "too_few", `At least ${min} expected.`);
    if (value.length > max)
      return this.fail(path, "too_many", `At most ${max} allowed.`);
    return value;
  }

  text(value: unknown, path: string, max: number): string | null {
    if (typeof value !== "string")
      return this.fail(path, "type", "Expected a string.");
    const trimmed = value.trim();
    if (!trimmed) return this.fail(path, "empty", "Must not be empty.");
    if (trimmed.length > max)
      return this.fail(path, "too_long", `At most ${max} characters.`);
    return trimmed;
  }

  oneOf<T extends string>(
    value: unknown,
    path: string,
    allowed: readonly T[],
  ): T | null {
    return typeof value === "string" && allowed.includes(value as T)
      ? (value as T)
      : this.fail(path, "invalid", `Expected one of: ${allowed.join(", ")}.`);
  }

  email(value: unknown, path: string): string | null {
    const email = this.text(value, path, MAX_EMAIL_CHARS);
    if (email === null) return null;
    return EMAIL_PATTERN.test(email)
      ? email
      : this.fail(path, "invalid_email", `"${email}" is not an email address.`);
  }

  files(value: unknown, path: string): ChatFileRef[] | null {
    const list = this.array(value, path, 1, MAX_FILES);
    const files = (list ?? []).map((entry, index) => {
      const file = this.object(entry, `${path}/${index}`, ["fileId"], ["name"]);
      if (!file) return null;
      const fileId = this.text(
        file.fileId,
        `${path}/${index}/fileId`,
        MAX_FILE_ID_CHARS,
      );
      const name =
        file.name === undefined || file.name === null
          ? null
          : this.text(file.name, `${path}/${index}/name`, MAX_NAME_CHARS);
      return fileId ? { fileId, name } : null;
    });
    return list && files.every((file) => file !== null) ? files : null;
  }

  recipient(value: unknown, path: string): ItemRecipient | null {
    const entry = this.object(value, path, ["email"], ["name"]);
    if (!entry) return null;
    const email = this.email(entry.email, `${path}/email`);
    const name =
      entry.name === undefined || entry.name === null
        ? null
        : this.text(entry.name, `${path}/name`, MAX_NAME_CHARS);
    return email ? { email, name } : null;
  }
}

function readChange(
  reader: Reader,
  value: unknown,
  path: string,
): OutlookItemChange | null {
  const op = isObject(value) ? value.op : undefined;
  switch (op) {
    case "set_recipients":
    case "add_recipients": {
      const change = reader.object(value, path, ["op", "field", "recipients"]);
      if (!change) return null;
      const field = reader.oneOf(
        change.field,
        `${path}/field`,
        RECIPIENT_FIELDS,
      );
      const list = reader.array(
        change.recipients,
        `${path}/recipients`,
        op === "add_recipients" ? 1 : 0,
        MAX_RECIPIENTS,
      );
      const recipients = (list ?? []).map((entry, index) =>
        reader.recipient(entry, `${path}/recipients/${index}`),
      );
      return field && list && recipients.every((entry) => entry !== null)
        ? { op, field, recipients }
        : null;
    }
    case "remove_recipients": {
      const change = reader.object(value, path, ["op", "field", "emails"]);
      if (!change) return null;
      const field = reader.oneOf(
        change.field,
        `${path}/field`,
        RECIPIENT_FIELDS,
      );
      const list = reader.array(
        change.emails,
        `${path}/emails`,
        1,
        MAX_RECIPIENTS,
      );
      const emails = (list ?? []).map((entry, index) =>
        reader.text(entry, `${path}/emails/${index}`, MAX_EMAIL_CHARS),
      );
      return field && list && emails.every((entry) => entry !== null)
        ? { op, field, emails }
        : null;
    }
    case "add_attachments": {
      const change = reader.object(value, path, ["op", "files"]);
      if (!change) return null;
      const files = reader.files(change.files, `${path}/files`);
      return files ? { op, files } : null;
    }
    case "add_categories":
    case "remove_categories": {
      const change = reader.object(value, path, ["op", "categories"]);
      if (!change) return null;
      const list = reader.array(
        change.categories,
        `${path}/categories`,
        1,
        MAX_CATEGORIES,
      );
      const categories = (list ?? []).map((entry, index) =>
        reader.text(entry, `${path}/categories/${index}`, MAX_NAME_CHARS),
      );
      return list && categories.every((entry) => entry !== null)
        ? { op, categories }
        : null;
    }
    default:
      return reader.fail(
        `${path}/op`,
        "unknown_op",
        "Unknown op. Use one of the ops the tool describes.",
      );
  }
}

export type ParsedItemChanges =
  | { ok: true; changes: OutlookItemChange[] }
  | { ok: false; issues: ItemChangeIssue[] };

export function parseOutlookItemChanges(input: unknown): ParsedItemChanges {
  const reader = new Reader();
  const root = reader.object(input, "", ["changes"]);
  const list = root
    ? reader.array(root.changes, "/changes", 1, MAX_CHANGES)
    : null;
  const changes = (list ?? []).map((value, index) =>
    readChange(reader, value, `/changes/${index}`),
  );
  return reader.issues.length === 0 && list
    ? { ok: true, changes: changes as OutlookItemChange[] }
    : { ok: false, issues: reader.issues.slice(0, 16) };
}

/** The input of outlook_attach_to_reply: the chat files the reply this answer opens takes along. */
export function parseReplyAttachments(
  input: unknown,
):
  | { ok: true; files: ChatFileRef[] }
  | { ok: false; issues: ItemChangeIssue[] } {
  const reader = new Reader();
  const root = reader.object(input, "", ["files"]);
  const files = root ? reader.files(root.files, "/files") : null;
  return files && reader.issues.length === 0
    ? { ok: true, files }
    : { ok: false, issues: reader.issues.slice(0, 16) };
}
